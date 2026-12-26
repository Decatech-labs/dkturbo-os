import type {
  RadioBank,
  RadioDocument,
  RadioReferenceFrequency,
  RadioRepeater,
} from '@dkturbo/contracts';

const consulted = '2026-12-26';
const doc = (title: string, url: string): RadioDocument => ({ title, url, consulted });
const cnaf = doc(
  'BOE · CNAF, Orden TDF/732/2026',
  'https://www.boe.es/buscar/act.php?id=BOE-A-2026-15661',
);
const region1 = doc(
  'IARU Región 1 · Plan VHF/UHF, Handbook 10.02',
  'https://www.iaru-r1.org/wp-content/uploads/2024/11/VHF_Handbook_V10_02.pdf',
);
const hf = doc(
  'IARU Región 1 · Plan HF',
  'https://www.iaru-r1.org/wp-content/uploads/2021/06/hf_r1_bandplan.pdf',
);
const pmr = doc('CEPT · ECC/DEC/(15)05', 'https://docdb.cept.org/document/448');
const personal = doc('Anotaciones aportadas por el propietario', '');
const spain = 'España';
const europe = 'IARU Región 1 · Europa';
const fixed = (
  id: string,
  name: string,
  hz: number,
  mode: string,
  classification: RadioReferenceFrequency['classification'],
  source: RadioDocument,
  scope: string,
  conditions: string,
): RadioReferenceFrequency => ({ id, name, hz, mode, classification, source, scope, conditions });
const band = (
  id: string,
  name: string,
  range: [number, number],
  mode: string,
  classification: RadioReferenceFrequency['classification'],
  source: RadioDocument,
  scope: string,
  conditions: string,
): RadioReferenceFrequency => ({
  id,
  name,
  range,
  mode,
  classification,
  source,
  scope,
  conditions,
});
const pmrChannels = Array.from({ length: 16 }, (_, i) => {
  const channel = String(i + 1).padStart(2, '0');
  return fixed(
    'pmr-' + channel,
    'PMR' + channel,
    446_006_250 + i * 12_500,
    'FM estrecha',
    'channel',
    pmr,
    'CEPT · Europa',
    'Canalización analógica. En el UV‑5R, memoria documentada solo para recepción.',
  );
});
const mode = (
  id: string,
  name: string,
  source: RadioDocument,
  conditions: string,
): RadioReferenceFrequency => ({
  id,
  name,
  mode: name,
  source,
  scope: 'Referencia técnica',
  classification: 'protocol',
  conditions,
});

export const referenceCatalog: RadioReferenceFrequency[] = [
  fixed(
    'call-2m',
    'Llamada FM · 2 m',
    145_500_000,
    'FM',
    'calling',
    region1,
    europe,
    'Llamada simplex según plan operativo.',
  ),
  fixed(
    'call-70cm',
    'Llamada FM · 70 cm',
    433_500_000,
    'FM',
    'calling',
    region1,
    europe,
    'Llamada simplex según plan operativo.',
  ),
  fixed(
    'aprs-eu',
    'APRS terrestre',
    144_800_000,
    'APRS',
    'data',
    region1,
    europe,
    'Canal de datos en el plan de Región 1.',
  ),
  fixed(
    'sstv-uhf',
    'SSTV en FM · 70 cm',
    433_400_000,
    'SSTV',
    'data',
    region1,
    europe,
    'Centro de actividad del plan UHF.',
  ),
  fixed(
    'rtty-vhf',
    'Centro de actividad de datos · 2 m',
    144_600_000,
    'RTTY / MGM',
    'data',
    region1,
    europe,
    'Centro de actividad de datos. El plan incluye RTTY.',
  ),
  fixed(
    'dv-2m',
    'Llamada de voz digital · 2 m',
    145_375_000,
    'Voz digital',
    'calling',
    region1,
    europe,
    'Referencia de voz digital del plan. La compatibilidad depende del protocolo y la estación.',
  ),
  fixed(
    'ft8-20m',
    'FT8 · 20 m',
    14_074_000,
    'FT8 USB',
    'convention',
    doc('WSJT-X · guía y frecuencias de trabajo', 'https://wsjt.sourceforge.io/wsjtx-main_en.html'),
    'Convención operativa',
    'Frecuencia de dial. La tabla de trabajo es editable y puede cambiar.',
  ),
  band(
    'hf-cw-20m',
    'CW · segmento inferior de 20 m',
    [14_000_000, 14_060_000],
    'CW',
    'band-plan',
    hf,
    europe,
    'Segmento de uso preferente CW.',
  ),
  band(
    'hf-narrow-20m',
    'Modos digitales de banda estrecha · 20 m',
    [14_070_000, 14_099_000],
    'PSK31 / modos estrechos',
    'band-plan',
    hf,
    europe,
    'Tramo de referencia. Consulta subdivisiones, ancho de banda y usos concretos del plan.',
  ),
  band(
    'hf-10m-beacons',
    'Balizas exclusivas · 10 m',
    [28_190_000, 28_225_000],
    'Balizas',
    'band-plan',
    hf,
    europe,
    'Segmento de balizas del plan HF.',
  ),
  band(
    'vhf-amateur',
    'Radioafición · 2 m',
    [144_000_000, 146_000_000],
    'Varios',
    'allocation',
    cnaf,
    spain,
    'Consulta atribuciones, notas y autorización aplicable.',
  ),
  band(
    'uhf-amateur',
    'Radioafición · 70 cm',
    [430_000_000, 440_000_000],
    'Varios',
    'allocation',
    cnaf,
    spain,
    'Banda con otros usos y condiciones. Consulta el cuadro y sus notas.',
  ),
  band(
    'hf-amateur-20m',
    'Radioafición · 20 m',
    [14_000_000, 14_350_000],
    'Varios',
    'allocation',
    cnaf,
    spain,
    'Consulta el cuadro y el plan operativo por separado.',
  ),
  band(
    'pmr-band',
    'Banda armonizada PMR446',
    [446_000_000, 446_200_000],
    'FM / digital',
    'allocation',
    pmr,
    'CEPT · Europa',
    'El uso de equipos PMR446 está sujeto a las características de la decisión y a su aplicación nacional.',
  ),
  band(
    'cb-27',
    'Banda ciudadana CB‑27',
    [26_960_000, 27_410_000],
    'AM / FM / SSB',
    'allocation',
    doc('CEPT · ECC/DEC/(11)03', 'https://docdb.cept.org/download/1540'),
    'CEPT · Europa',
    'El rango no es una lista de canales. Consulta los centros excluidos y el CNAF.',
  ),
  band(
    'fm-broadcast',
    'Radiodifusión sonora FM',
    [87_500_000, 108_000_000],
    'FM',
    'allocation',
    doc('BOE · Plan técnico nacional de FM', 'https://www.boe.es/eli/es/rd/2006/09/01/964/con'),
    spain,
    'Banda del servicio. El plan excluye ambos extremos.',
  ),
  band(
    'am-broadcast',
    'Radiodifusión de onda media',
    [526_500, 1_606_500],
    'AM',
    'allocation',
    cnaf,
    'Región UIT 1 · España',
    'Rango de referencia regional. No es un directorio de emisoras activas.',
  ),
  band(
    'dab-band',
    'Radiodifusión digital · plan español',
    [195_000_000, 223_000_000],
    'DAB / DAB+',
    'allocation',
    doc(
      'BOE · Plan técnico nacional de radiodifusión sonora digital terrestre',
      'https://www.boe.es/buscar/act.php?id=BOE-A-1999-16218',
    ),
    spain,
    'Bloques 8A a 11D del plan. La implantación de DAB+ se regula además por el Real Decreto 958/2026.',
  ),
  fixed(
    'adsb-1090',
    'ADS‑B · 1090 ES',
    1_090_000_000,
    'ADS‑B',
    'data',
    doc(
      'OACI · Mode S DAPs Implementation and Operations Guidance',
      'https://www.icao.int/APAC/Documents/edocs/cns/Mode%20S%20DAPs%20Implementation%20and%20Operations%20Guidance%20Document%20Edition%204.0.pdf',
    ),
    'Internacional',
    'Emisiones de vigilancia. AIR requiere un receptor ADS‑B propio.',
  ),
  fixed(
    'ais-1',
    'AIS 1',
    161_975_000,
    'AIS',
    'data',
    cnaf,
    'Internacional · España',
    'Identificación automática marítima (SIA).',
  ),
  fixed(
    'ais-2',
    'AIS 2',
    162_025_000,
    'AIS',
    'data',
    cnaf,
    'Internacional · España',
    'Identificación automática marítima (SIA).',
  ),
  fixed(
    'iss-voice',
    'ISS · bajada de voz ARISS',
    145_800_000,
    'FM',
    'downlink',
    doc('ARISS · Contact the ISS', 'https://www.ariss.org/contact-the-iss.html'),
    'Enlace espacial',
    'Referencia de bajada de contactos de voz. Comprueba el modo activo antes de la escucha.',
  ),
  mode(
    'mode-dmr',
    'DMR',
    doc('ETSI · TS 102 361', 'https://www.etsi.org/deliver/etsi_ts/102300_102399/10236101/'),
    'Voz y datos digitales. Parámetros de color y ranura dependen de la estación.',
  ),
  mode(
    'mode-dstar',
    'D-STAR',
    doc('JARL · D-STAR', 'https://www.jarl.org/English/7_dstar/STD7_0_E.pdf'),
    'Tecnología de voz y datos digitales.',
  ),
  mode(
    'mode-c4fm',
    'C4FM',
    doc('Yaesu · System Fusion', 'https://www.yaesu.com/pdf/system_fusion_text.pdf'),
    'Modulación de cuatro niveles utilizada por System Fusion.',
  ),
  mode(
    'mode-m17',
    'M17',
    doc('M17 Project · especificación', 'https://spec.m17project.org/'),
    'Protocolo abierto de voz y datos para radioafición.',
  ),
  ...pmrChannels,
];

const vhf = [
  145600000, 145625000, 145650000, 145675000, 145700000, 145725000, 145750000, 145775000, 145612500,
  145637500, 145662500, 145687500, 145712500, 145737500, 145762500, 145787500,
];
const vhfLabels = [
  'RV48 / R0',
  'RV50 / R1',
  'RV52 / R2',
  'RV54 / R3',
  'RV56 / R4',
  'RV58 / R5',
  'RV60 / R6',
  'RV62 / R7',
  'RV49',
  'RV51',
  'RV53',
  'RV55',
  'RV57',
  'RV59',
  'RV61',
  'RV63',
];
const uhf = Array.from({ length: 16 }, (_, index) => 438_600_000 + index * 25_000);
const bankVhf = vhf.map((hz, i) =>
  fixed(
    'bank-vhf-' + i,
    vhfLabels[i]!,
    hz,
    'Banco VHF',
    'personal',
    personal,
    spain,
    'Salida anotada. El desplazamiento del banco no confirma el de una instalación individual.',
  ),
);
const bankUhf = uhf.map((hz, i) =>
  fixed(
    'bank-uhf-' + i,
    `UHF ${String(40 + i).padStart(3, '0')}`,
    hz,
    'Banco UHF',
    'personal',
    personal,
    spain,
    'Salida anotada. No hay confirmación individual del desplazamiento ni del modo.',
  ),
);
export const personalChannels = [...bankVhf, ...bankUhf];

export const personalBank: RadioBank = {
  sections: [
    { start: 0, end: 0, name: 'Vacío' },
    { start: 1, end: 16, name: 'PMR446 · solo recepción' },
    { start: 17, end: 19, name: 'Radioafición general' },
    {
      start: 20,
      end: 35,
      name: 'Repetidores VHF',
      offsetNote: 'Desplazamiento habitual anotado del banco: −600 kHz.',
    },
    { start: 36, end: 39, name: 'Reserva VHF' },
    {
      start: 40,
      end: 55,
      name: 'Repetidores UHF',
      offsetNote: 'Desplazamiento habitual anotado del banco: −7,600 MHz.',
    },
    { start: 56, end: 59, name: 'Reserva UHF' },
    { start: 60, end: 69, name: 'Satélites y espacio' },
    { start: 70, end: 79, name: 'Radioafición especial' },
    { start: 80, end: 89, name: 'Datos y balizas' },
    { start: 90, end: 99, name: 'Escuchas locales autorizadas' },
    { start: 100, end: 119, name: 'Viajes y otros' },
    { start: 120, end: 127, name: 'Pruebas y reserva' },
  ],
  slots: [
    ...pmrChannels.map((record, i) => ({
      index: i + 1,
      frequencyId: record.id,
      label: record.name,
      receiveOnly: true as const,
    })),
    ...['call-2m', 'call-70cm', 'aprs-eu'].map((frequencyId, i) => ({
      index: i + 17,
      frequencyId,
      label: ['CALL 2M', 'CALL 70CM', 'APRS'][i]!,
    })),
    ...bankVhf.map((record, i) => ({ index: 20 + i, frequencyId: record.id, label: record.name })),
    ...bankUhf.map((record, i) => ({
      index: 40 + i,
      frequencyId: record.id,
      label: record.name,
      ...(i < 2 ? { note: 'Multimodo en las anotaciones. Pendiente de confirmar.' } : {}),
    })),
  ],
  menu: [
    ['00', 'SQL', '3'],
    ['01', 'STEP', '12.5K'],
    ['02', 'TXP', 'LOW'],
    ['03', 'SAVE', '1'],
    ['04', 'VOX', 'OFF'],
    ['05', 'WN', 'NARR'],
    ['07', 'TDR', 'OFF'],
    ['08', 'BEEP', 'OFF'],
    ['14', 'VOICE', 'ENG'],
    ['18', 'SC-REV', 'CO'],
    ['21', 'MDF-A', 'CH'],
    ['22', 'MDF-B', 'FREQ'],
    ['35', 'STE', 'ON'],
    ['27', 'MEM-CH', 'Guardar memoria'],
    ['28', 'DEL-CH', 'Borrar memoria'],
  ],
};

const directorySource = doc(
  'EA2BUR · listado de repetidores del distrito 2',
  'https://ea2bur.ure.es/distrito-02.html',
);
const urz = doc('URZ · repetidores del operador', 'https://urez.org/repetidores/');
const quijotes = doc(
  'EA3RCQ · directorio VHF, distrito 5',
  'https://radioclubquijotes.org/repetidores-analogicos-vhf/',
);
type Published = Pick<
  RadioRepeater,
  'name' | 'grid' | 'municipality' | 'offsetHz' | 'inputHz' | 'mode' | 'toneHz' | 'source'
>;
function repeater(
  call: string,
  province: string,
  outputHz: number,
  personalNote: string,
  published?: Published,
): RadioRepeater {
  return {
    id: `es-${province.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}-${call.toLowerCase()}-${outputHz}`,
    name: province,
    call,
    province,
    region: province === 'Castellón' ? 'Comunidad Valenciana' : 'Aragón',
    outputHz,
    band: outputHz < 200e6 ? 'VHF' : 'UHF',
    evidence: published ? 'corroborated' : 'personal',
    operational: 'unknown',
    personalNote,
    ...published,
  };
}
function zaragoza(
  name: string,
  grid: string,
  municipality: string,
  outputHz: number,
  mode?: string,
  toneHz?: number,
) {
  const offsetHz = outputHz < 200e6 ? -600_000 : -7_600_000;
  return {
    name,
    grid,
    municipality,
    offsetHz,
    inputHz: outputHz + offsetHz,
    source: urz,
    ...(mode ? { mode } : {}),
    ...(toneHz ? { toneHz } : {}),
  };
}

export const personalRepeaters = [
  repeater('ED2YAL', 'Teruel', 145_600_000, 'Teruel / Javalambre / IN90LC', {
    name: 'Monte Javalambre',
    grid: 'IN90LC',
    municipality: 'La Puebla de Valverde',
    source: directorySource,
  }),
  repeater(
    'ED2YAI',
    'Zaragoza',
    145_625_000,
    'Zaragoza',
    zaragoza('Monte del Frasno', 'IN91GI', 'Inogés', 145_625_000),
  ),
  repeater(
    'ED2YAJ',
    'Zaragoza',
    145_650_000,
    'Zaragoza',
    zaragoza('Hospital Miguel Servet', 'IN91NP', 'Zaragoza', 145_650_000, undefined, 123),
  ),
  repeater(
    'ED2YAH',
    'Zaragoza',
    145_700_000,
    'Zaragoza',
    zaragoza('Monte Oscuro', 'IN91RR', 'Perdiguera', 145_700_000, undefined, 123),
  ),
  repeater('ED5YAH', 'Castellón', 145_700_000, 'Castellón', {
    name: 'RV56 · Castellón',
    grid: 'JN00AC',
    source: quijotes,
    inputHz: 145_100_000,
    offsetHz: -600_000,
    mode: 'FM',
    toneHz: 79.7,
  }),
  repeater('ED2YAK', 'Huesca', 145_725_000, 'Huesca', {
    name: 'Cerro la Collada',
    grid: 'IN92QI',
    municipality: 'Loarre',
    source: directorySource,
  }),
  repeater(
    'ED2YAJ',
    'Zaragoza',
    438_650_000,
    'Zaragoza',
    zaragoza('Hospital Miguel Servet', 'IN91NP', 'Zaragoza', 438_650_000, undefined, 123),
  ),
  repeater(
    'ED2YAH',
    'Zaragoza',
    438_700_000,
    'Zaragoza',
    zaragoza('Monte Oscuro', 'IN91RR', 'Perdiguera', 438_700_000, undefined, 123),
  ),
  repeater(
    'ED2YAI',
    'Zaragoza',
    438_775_000,
    'Zaragoza',
    zaragoza('Monte del Frasno', 'IN91GI', 'Inogés', 438_775_000),
  ),
  repeater(
    'ED2ZAA',
    'Zaragoza',
    438_350_000,
    '',
    zaragoza('Hospital Miguel Servet', 'IN91NP', 'Zaragoza', 438_350_000, 'D-STAR'),
  ),
  repeater(
    'ED2ZAA',
    'Zaragoza',
    438_200_000,
    '',
    zaragoza('Hospital Miguel Servet', 'IN91NP', 'Zaragoza', 438_200_000, 'DMR'),
  ),
];
