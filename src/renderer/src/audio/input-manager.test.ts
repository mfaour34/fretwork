// The input manager with the engine and the browser mocked: level-bar hold and fall,
// devices lost while opening, and settings read again when devices change.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InputProfile } from '../../../shared/model';
import type { DevicesDoc } from '../../../shared/store-types';
import type { InputPipeline } from './engine';

vi.mock('./engine', () => ({ openInput: vi.fn() }));

const { openInput } = await import('./engine');
const { FALL_DB_PER_S, HOLD_MS, InputManager, holdPeak } = await import('./input-manager');

const AMP: InputProfile = {
  deviceId: 'lt25',
  label: 'Internal AUX Jack (Mustang LT 25)',
  kind: 'usb-amp',
  sampleRate: 48000,
  channels: 1,
  latencyMs: 30,
  jitterMs: 4,
  noiseFloorDb: -90,
  clarityGate: 0.9,
  timingWindowMs: 80,
  output: 'headphones',
};
const DOC: DevicesDoc = { schemaVersion: 1, selectedDeviceId: 'lt25', inputs: [AMP] };
const LT25_DEVICE = { deviceId: 'lt25', label: AMP.label, kind: 'audioinput', groupId: '' };

let devices: (typeof LT25_DEVICE)[] = [];
let deviceChange: (() => void) | null = null;

function fakePipeline(processing: string[][] = [[]]): InputPipeline {
  let reads = 0;
  return {
    deviceId: 'lt25',
    label: AMP.label,
    sampleRate: 48000,
    channels: 1,
    processingOn: processing[0]!,
    recheckProcessing: () => processing[Math.min(++reads, processing.length - 1)]!,
    listen: () => () => undefined,
    onEnded: () => undefined,
    setChordTarget: vi.fn(),
    setNoteTargets: vi.fn(),
    startRecording: vi.fn(),
    stopRecording: () =>
      Promise.resolve({ samples: new Float32Array(0), sampleRate: 48000, startFrame: 0 }),
    close: vi.fn(),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  devices = [LT25_DEVICE];
  deviceChange = null;
  vi.stubGlobal('window', {
    fretwork: {
      store: { readGlobal: vi.fn(async () => DOC) },
      devices: { saveInput: vi.fn(), select: vi.fn(async () => DOC) },
    },
  });
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: vi.fn(async () => devices),
      addEventListener: (_: string, fn: () => void) => (deviceChange = fn),
      getUserMedia: vi.fn(),
    },
  });
  vi.mocked(openInput).mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('level bar hold and fall', () => {
  it('holds a peak, then falls at the set rate from that peak', () => {
    let h = holdPeak({ db: -Infinity, at: 0 }, -20, 1000);
    expect(h.shownDb).toBe(-20);
    // Level events about every 43 ms, all quiet: the fall depends only on time since the peak.
    let shown = h.shownDb;
    for (let t = 1043; t <= 3000; t += 43) {
      h = holdPeak(h.held, -80, t);
      shown = h.shownDb;
      const expected =
        t - 1000 <= HOLD_MS ? -20 : -20 - (FALL_DB_PER_S * (t - 1000 - HOLD_MS)) / 1000;
      expect(shown).toBeCloseTo(expected, 6);
    }
    // 2 s after the peak: 1.5 s of falling at 15 dB/s = 22.5 dB down, not ~10x that.
    expect(shown).toBeGreaterThan(-20 - 23);
  });

  it('a louder peak replaces the held one; a quieter one waits for the fall', () => {
    const h = holdPeak({ db: -30, at: 0 }, -10, 100);
    expect(h).toEqual({ held: { db: -10, at: 100 }, shownDb: -10 });
    const later = holdPeak(h.held, -25, 2100); // shown has fallen to -10 - 22.5 = -32.5
    expect(later.shownDb).toBe(-25);
  });
});

describe('devices coming and going', () => {
  it('a device lost while opening is "unplugged", and reopens when it is back', async () => {
    const lost = Object.assign(new Error('gone'), { name: 'NotReadableError' });
    vi.mocked(openInput).mockImplementationOnce(async () => {
      devices = []; // unplugged during getUserMedia
      throw lost;
    });
    const m = new InputManager();
    m.start();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('unplugged'));

    vi.mocked(openInput).mockResolvedValueOnce(fakePipeline());
    devices = [LT25_DEVICE];
    deviceChange!();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('ready'));
  });

  it('an open error with the device still there recovers on the next device change', async () => {
    vi.mocked(openInput).mockRejectedValueOnce(
      Object.assign(new Error('busy'), { name: 'NotReadableError' }),
    );
    const m = new InputManager();
    m.start();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('error'));

    vi.mocked(openInput).mockResolvedValueOnce(fakePipeline());
    deviceChange!();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('ready'));
  });

  it('reads the speech-processing settings again when devices change, and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(openInput).mockResolvedValueOnce(fakePipeline([[], ['echo cancellation']]));
    const m = new InputManager();
    m.start();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('ready'));
    expect(m.getStatus().processingOn).toEqual([]);

    deviceChange!();
    await vi.waitFor(() => expect(m.getStatus().processingOn).toEqual(['echo cancellation']));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('an unplugged amp pauses: the input is closed', async () => {
    const pipeline = fakePipeline();
    vi.mocked(openInput).mockResolvedValueOnce(pipeline);
    const m = new InputManager();
    m.start();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('ready'));
    devices = [];
    deviceChange!();
    await vi.waitFor(() => expect(m.getStatus().phase).toBe('unplugged'));
    expect(pipeline.close).toHaveBeenCalled();
    await flush();
  });
});
