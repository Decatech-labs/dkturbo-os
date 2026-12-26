import {
  radioFftSize,
  type RadioPreferences,
  type RadioSpectrumSettings,
} from '@dkturbo/contracts/radio';

const tau = 2 * Math.PI;
const symbolSamples = 32;

function noiseGenerator(seed: number) {
  let state = seed >>> 0;
  let spare: number | undefined;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    if (spare !== undefined) {
      const value = spare;
      spare = undefined;
      return value;
    }
    const magnitude = Math.sqrt(-2 * Math.log(1 - uniform()));
    const phase = tau * uniform();
    spare = magnitude * Math.sin(phase);
    return magnitude * Math.cos(phase);
  };
}

export function fftDbfs(re: Float64Array, im = new Float64Array(re.length)) {
  const size = re.length;
  if (size < 4 || (size & (size - 1)) !== 0 || im.length !== size) {
    throw new Error('La FFT requiere vectores de longitud igual y potencia de dos.');
  }
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  let windowSum = 0;
  for (let index = 0, reversed = 0; index < size; index++) {
    const window = 0.5 - 0.5 * Math.cos((tau * index) / size);
    windowSum += window;
    real[reversed] = re[index]! * window;
    imag[reversed] = im[index]! * window;
    let bit = size >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
  }

  for (let length = 2; length <= size; length *= 2) {
    const half = length / 2;
    for (let offset = 0; offset < half; offset++) {
      const cosine = Math.cos((-tau * offset) / length);
      const sine = Math.sin((-tau * offset) / length);
      for (let lower = offset; lower < size; lower += length) {
        const upper = lower + half;
        const x = real[upper]! * cosine - imag[upper]! * sine;
        const y = real[upper]! * sine + imag[upper]! * cosine;
        real[upper] = real[lower]! - x;
        imag[upper] = imag[lower]! - y;
        real[lower] = real[lower]! + x;
        imag[lower] = imag[lower]! + y;
      }
    }
  }

  return Float32Array.from(real, (_, index) => {
    const shifted = (index + size / 2) % size;
    const amplitude = Math.hypot(real[shifted]!, imag[shifted]!) / windowSum;
    return Math.max(-160, 20 * Math.log10(amplitude));
  });
}

export function demoSpectrum(settings: RadioSpectrumSettings, frame: number) {
  const noise = noiseGenerator(settings.seed ^ Math.imul(frame + 1, 0x9e3779b1));
  const real = new Float64Array(radioFftSize);
  const imag = new Float64Array(radioFftSize);
  const gain = 10 ** (settings.gainDb / 20);
  const channels = [
    { offset: -0.29, amplitude: 0.3 },
    { offset: 0.075, amplitude: 0.17 },
    { offset: 0.29, amplitude: 0.055 },
  ];
  for (let index = 0; index < radioFftSize; index++) {
    const sample = frame * radioFftSize + index;
    let i = noise() * 0.022;
    let q = noise() * 0.022;
    for (const [channel, { offset, amplitude }] of channels.entries()) {
      const envelope = amplitude * (0.78 + 0.22 * Math.sin(tau * (sample * 0.0004 + channel / 3)));
      const phase =
        tau * ((sample * offset) % 1) + (channel === 1 ? 1.8 * Math.sin(tau * 0.007 * sample) : 0);
      i += envelope * Math.cos(phase);
      q += envelope * Math.sin(phase);
    }
    real[index] = i * gain;
    imag[index] = q * gain;
  }
  return fftDbfs(real, imag);
}

export function crc8(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
  }
  return crc;
}

function addNoise(samples: Float64Array, snrDb: number, seed: number) {
  const power = samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length;
  const deviation = Math.sqrt(power * 10 ** (-snrDb / 10));
  const noise = noiseGenerator(seed);
  return samples.map((value) => value + deviation * noise());
}

function resultSnr(tx: Float64Array, rx: Float64Array) {
  const signal = tx.reduce((sum, value) => sum + value ** 2, 0);
  const noise = rx.reduce((sum, value, index) => sum + (value - tx[index]!) ** 2, 0);
  return 10 * Math.log10(signal / noise);
}

const cos = (sample: number, cycles = 4) => Math.cos((tau * cycles * sample) / symbolSamples);
const sin = (sample: number, cycles = 4) => Math.sin((tau * cycles * sample) / symbolSamples);
const levels = [-3, -1, 3, 1];
const normalization = Math.sqrt(10);
const symbolBits = { ASK: 1, FSK: 1, BPSK: 1, QPSK: 2, '16-QAM': 4, Chirp: 1 };

function chirp(sample: number, symbol: number) {
  const t = sample / symbolSamples;
  return Math.cos(tau * (symbol ? 2 * t + 3 * t * t : 8 * t - 3 * t * t));
}

function template(mode: keyof typeof symbolBits, symbol: number, sample: number) {
  switch (mode) {
    case 'ASK':
      return (symbol ? 1 : 0.25) * cos(sample);
    case 'FSK':
      return cos(sample, symbol ? 5 : 3);
    case 'BPSK':
      return (symbol ? 1 : -1) * cos(sample);
    case 'QPSK':
      return (
        ((symbol & 2 ? 1 : -1) * cos(sample) + (symbol & 1 ? 1 : -1) * sin(sample)) / Math.SQRT2
      );
    case '16-QAM':
      return (
        (levels[symbol >> 2]! * cos(sample) + levels[symbol & 3]! * sin(sample)) / normalization
      );
    case 'Chirp':
      return chirp(sample, symbol);
  }
}

export function digitalLink(
  settings: RadioPreferences['laboratory'] & { mode: keyof typeof symbolBits },
) {
  const source = new TextEncoder().encode(settings.message);
  const txBytes = settings.crc ? Uint8Array.of(...source, crc8(source)) : source;
  const bits = Array.from(txBytes).flatMap((byte) =>
    Array.from({ length: 8 }, (_, index) => (byte >> (7 - index)) & 1),
  );
  const width = symbolBits[settings.mode];
  const templates = Array.from({ length: 2 ** width }, (_, symbol) =>
    Float64Array.from({ length: symbolSamples }, (_, sample) =>
      template(settings.mode, symbol, sample),
    ),
  );
  const tx = new Float64Array((bits.length / width) * symbolSamples);

  for (let offset = 0; offset < bits.length; offset += width) {
    let symbol = 0;
    for (let index = 0; index < width; index++) symbol = (symbol << 1) | bits[offset + index]!;
    tx.set(templates[symbol]!, (offset / width) * symbolSamples);
  }
  const rx = addNoise(tx, settings.snrDb, settings.seed);
  const recovered: number[] = [];
  const constellation: { i: number; q: number }[] = [];
  for (let start = 0; start < rx.length; start += symbolSamples) {
    const received = rx.subarray(start, start + symbolSamples);
    let winner = 0;
    let minError = Infinity;
    for (const [symbol, waveform] of templates.entries()) {
      const error = received.reduce(
        (sum, value, index) => sum + (value - waveform[index]!) ** 2,
        0,
      );
      if (error < minError) {
        minError = error;
        winner = symbol;
      }
    }
    for (let bit = width - 1; bit >= 0; bit--) recovered.push((winner >> bit) & 1);
    if (['ASK', 'BPSK', 'QPSK', '16-QAM'].includes(settings.mode)) {
      constellation.push({
        i:
          (2 * received.reduce((sum, value, index) => sum + value * cos(index), 0)) / symbolSamples,
        q:
          (2 * received.reduce((sum, value, index) => sum + value * sin(index), 0)) / symbolSamples,
      });
    }
  }
  const rxBytes = Uint8Array.from(txBytes, (_, byte) =>
    recovered.slice(byte * 8, byte * 8 + 8).reduce((value, bit) => (value << 1) | bit, 0),
  );
  const payload = rxBytes.subarray(0, source.length);
  return {
    tx,
    rx,
    bits,
    recovered,
    constellation,
    errors: bits.filter((bit, index) => bit !== recovered[index]).length,
    message: new TextDecoder().decode(payload),
    crcOk: settings.crc ? crc8(payload) === rxBytes.at(-1) : null,
    snr: resultSnr(tx, rx),
  };
}

const analogSamples = 2048;
export const labSampleRate = 8192;
const carrierHz = 1024;
const deviationHz = 260;
const amDepth = 0.75;
const phaseStep = (tau * carrierHz) / labSampleRate;
const deviationStep = (tau * deviationHz) / labSampleRate;

function smooth(samples: Float64Array, radius: number) {
  const result = samples.map((_, index) => {
    const start = Math.max(0, index - radius);
    const end = Math.min(samples.length - 1, index + radius);
    let sum = 0;
    for (let i = start; i <= end; i++) sum += samples[i]!;
    return sum / (end - start + 1);
  });
  return result;
}

export function analogLink(
  settings: RadioPreferences['laboratory'] & { mode: 'AM' | 'FM' },
  toneHz: number,
) {
  const message = Float64Array.from({ length: analogSamples }, (_, index) =>
    Math.sin((tau * index * toneHz) / labSampleRate),
  );
  let phase = 0;
  const tx = message.map((value, index) => {
    if (settings.mode === 'AM') return (1 + amDepth * value) * Math.cos(phaseStep * index);
    const sample = Math.cos(phase);
    phase += phaseStep + deviationStep * value;
    return sample;
  });
  const rx = addNoise(tx, settings.snrDb, settings.seed);
  const i = smooth(
    rx.map((value, index) => 2 * value * Math.cos(phaseStep * index)),
    7,
  );
  const q = smooth(
    rx.map((value, index) => -2 * value * Math.sin(phaseStep * index)),
    7,
  );
  const demodulated =
    settings.mode === 'AM'
      ? i.map((value) => (value - 1) / amDepth)
      : smooth(
          i.map((value, index) => {
            const next = index + 1;
            if (next === i.length) return 0;
            const cross = value * q[next]! - q[index]! * i[next]!;
            const dot = value * i[next]! + q[index]! * q[next]!;
            return Math.atan2(cross, dot) / deviationStep;
          }),
          4,
        );
  const guard = 16;
  const mse =
    demodulated.reduce((sum, value, index) => {
      return index < guard || index >= analogSamples - guard
        ? sum
        : sum + (value - message[index]!) ** 2;
    }, 0) /
    (analogSamples - guard * 2);
  return { tx, rx, message, demodulated, snr: resultSnr(tx, rx), rmse: Math.sqrt(mse) };
}
