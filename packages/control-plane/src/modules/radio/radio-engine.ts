import type {
  RadioAdapterId,
  RadioDeviceStatus,
  RadioRecordInput,
  RadioSpectrumSettings,
} from '@dkturbo/contracts';

export type RadioDevice = Extract<RadioRecordInput, { kind: 'device' }> & { id: string };

export interface RadioSpectrumFrame {
  sequence: number;
  capturedAt: string;
  source: { kind: 'hardware'; deviceId: string };
  centerHz: number;
  sampleRateHz: number;
  unit: 'dBFS' | 'dBm';
  bins: Float32Array;
}

export interface RadioReceiverAdapter {
  id: Exclude<RadioAdapterId, 'manual'>;
  // Read an in-memory health snapshot for a device bound by the operator on the host.
  status(device: RadioDevice): Omit<RadioDeviceStatus, 'deviceId'> | undefined;
  receive?(
    device: RadioDevice,
    tuning: Pick<RadioSpectrumSettings, 'centerHz' | 'sampleRateHz' | 'gainDb'>,
    signal: AbortSignal,
  ): AsyncIterable<RadioSpectrumFrame>;
}

// Only composition code can register adapters. Inventory data is never executed as configuration.
export class RadioEngine {
  constructor(private readonly adapters: readonly RadioReceiverAdapter[] = []) {}

  get adapterIds() {
    return this.adapters.map((adapter) => adapter.id);
  }

  status(device: RadioDevice): RadioDeviceStatus {
    const snapshot = this.adapters.find((adapter) => adapter.id === device.adapter)?.status(device);
    const lastSeen = Date.parse(snapshot?.lastSeenAt ?? '');
    if (
      snapshot &&
      Number.isFinite(lastSeen) &&
      Date.now() - lastSeen <= 30_000 &&
      lastSeen <= Date.now()
    ) {
      return { deviceId: device.id, ...snapshot };
    }
    return {
      deviceId: device.id,
      state: 'configured',
      lastSeenAt: snapshot?.lastSeenAt ?? null,
      services: [],
    };
  }
}
