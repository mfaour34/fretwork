import { describe, expect, it } from 'vitest';
import { processingStillOn, guitarConstraints } from './constraints';
import { type SetupSignal, dropFaint, findProblems, lowEWeak, meterPercent } from './problems';
import { INITIAL_STATUS, type InputStatus, alertText, pillView } from './status';

const ok: SetupSignal = {
  kind: 'usb-amp',
  recentStrumPeaksDb: [-30, -28, -31],
  settledFloorDb: -90,
  recentlyClipped: false,
  reverb: 'ok',
  processingOn: [],
};

const ids = (s: SetupSignal) => findProblems(s).map((p) => p.id);

describe('Setup step 2 problems', () => {
  it('shows nothing when all is well', () => {
    expect(findProblems(ok)).toEqual([]);
    expect(findProblems({ ...ok, reverb: 'unknown', recentStrumPeaksDb: [] })).toEqual([]);
  });

  it('asks for more USB GAIN below -40 dB peak', () => {
    const p = findProblems({ ...ok, recentStrumPeaksDb: [-45, -43, -44] });
    expect(p.map((x) => x.id)).toEqual(['quiet']);
    expect(p[0]!.text).toContain('USB GAIN');
    expect(p[0]!.text).toContain('green zone');
    // -38 dB (spike 1's clean preset) is quiet but fine.
    expect(ids({ ...ok, recentStrumPeaksDb: [-39, -38, -40] })).toEqual([]);
  });

  it('waits for three strums and ignores faint touches (M2 validation)', () => {
    expect(ids({ ...ok, recentStrumPeaksDb: [-45, -44] })).toEqual([]);
    // The reverb take: two touches at -59 and -71 dB before the first note at -27 dB.
    expect(ids({ ...ok, recentStrumPeaksDb: [-59, -71] })).toEqual([]);
    expect(ids({ ...ok, recentStrumPeaksDb: [-59, -71, -27] })).toEqual([]);
    expect(ids({ ...ok, recentStrumPeaksDb: [-59, -71, -27, -24, -26] })).toEqual([]);
    expect(dropFaint([-59, -71, -27, -24], (p) => p)).toEqual([-27, -24]);
  });

  it('checks the level again when it jumps (only recent strums count)', () => {
    expect(ids({ ...ok, recentStrumPeaksDb: [-25, -24, -45, -44, -46, -45] })).toEqual(['quiet']);
    expect(ids({ ...ok, recentStrumPeaksDb: [-45, -44, -46, -45, -24] })).toEqual([]);
  });

  it('asks the mic player to move closer instead', () => {
    const p = findProblems({
      ...ok,
      kind: 'mic',
      recentStrumPeaksDb: [-50, -48, -49],
      settledFloorDb: -60,
    });
    expect(p.map((x) => x.id)).toEqual(['quiet']);
    expect(p[0]!.text).not.toContain('USB');
  });

  it('flags clipping, room noise, reverb and speech processing', () => {
    expect(ids({ ...ok, recentlyClipped: true })).toEqual(['clipping']);
    expect(ids({ ...ok, settledFloorDb: -50 })).toEqual(['noise']);
    expect(ids({ ...ok, kind: 'mic', settledFloorDb: -50 })).toEqual([]);
    expect(ids({ ...ok, kind: 'mic', settledFloorDb: -40 })).toEqual(['noise']);
    const reverb = findProblems({ ...ok, reverb: 'heavy' });
    expect(reverb[0]).toMatchObject({ id: 'reverb', title: 'Your amp preset has reverb' });
    const proc = findProblems({ ...ok, processingOn: ['echo cancellation'] });
    expect(proc[0]!.text).toMatch(/^Echo cancellation is still on/);
  });

  it('maps levels onto the bar so the green zone is -40 to -6 dB', () => {
    expect(meterPercent(-Infinity)).toBe(0);
    expect(meterPercent(-80)).toBe(0);
    expect(meterPercent(-40)).toBeCloseTo(55);
    expect(meterPercent(-6)).toBeCloseTo(80);
    expect(meterPercent(0)).toBeCloseTo(100);
    expect(meterPercent(-38)).toBeGreaterThan(55);
  });
});

describe('speech processing', () => {
  it('asks for everything off, mono', () => {
    expect(guitarConstraints('lt25')).toEqual({
      deviceId: { exact: 'lt25' },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      voiceIsolation: false,
      channelCount: { ideal: 1 },
    });
  });

  it('reads back what is still on', () => {
    expect(
      processingStillOn({
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      }),
    ).toEqual([]);
    expect(processingStillOn({ echoCancellation: 'remote-only', autoGainControl: true })).toEqual([
      'echo cancellation',
      'automatic gain',
    ]);
    expect(processingStillOn({ voiceIsolation: true })).toEqual(['voice isolation']);
  });
});

describe('Ready pill', () => {
  const ready: InputStatus = { ...INITIAL_STATUS, phase: 'ready', kind: 'usb-amp' };

  it('says Ready with the input when all is well (no tuning state)', () => {
    expect(pillView(ready)).toEqual({ tone: 'ready', label: 'Ready · Amp' });
    expect(pillView({ ...ready, kind: 'mic' })).toEqual({ tone: 'ready', label: 'Ready · Mic' });
  });

  it('turns into a warning when something is wrong', () => {
    expect(pillView({ ...ready, phase: 'not-set-up' })).toEqual({
      tone: 'attention',
      label: 'Set up your input',
    });
    expect(pillView({ ...ready, phase: 'missing' }).label).toBe('Amp not found');
    expect(pillView({ ...ready, phase: 'unplugged' }).label).toBe('Amp unplugged');
    expect(pillView({ ...ready, tooQuiet: true }).label).toBe('Amp too quiet');
    expect(pillView({ ...ready, processingOn: ['noise suppression'] }).tone).toBe('attention');
    expect(pillView({ ...ready, phase: 'blocked' }).tone).toBe('attention');
    expect(pillView(INITIAL_STATUS).tone).toBe('checking');
  });

  it('offers the microphone when the amp is unplugged', () => {
    expect(alertText({ ...ready, phase: 'unplugged' })).toContain('use the microphone');
    expect(alertText(ready)).toBeNull();
  });
});

describe('the weak low E check (M3)', () => {
  const fine = {
    strings: ['heard', 'heard', 'heard', 'unsure', 'unsure', 'unsure'] as const,
    levels: [-12, -8, -10, null, null, null],
  };
  const quiet = {
    strings: ['heard', 'heard', 'heard', 'unsure', 'unsure', 'unsure'] as const,
    levels: [-34, -8, -10, null, null, null],
  };
  const missing = {
    strings: ['not-heard', 'heard', 'heard', 'unsure', 'unsure', 'unsure'] as const,
    levels: [-70, -8, -10, null, null, null],
  };
  it('needs three of the last four strums to sound weak', () => {
    expect(lowEWeak([quiet, quiet])).toBe(false);
    expect(lowEWeak([quiet, fine, missing, quiet])).toBe(true);
    expect(lowEWeak([quiet, fine, fine, quiet])).toBe(false);
    expect(lowEWeak([fine, fine, fine, fine, fine])).toBe(false);
  });

  it('shows one problem box, naming the string by thickness', () => {
    const p = findProblems({ ...ok, weakLowE: true });
    expect(p.map((x) => x.id)).toEqual(['weak-low-e']);
    expect(p[0]!.title).toBe('Your thickest string sounds weak');
    expect(p[0]!.text).toMatch(/nearest your face/);
  });
});
