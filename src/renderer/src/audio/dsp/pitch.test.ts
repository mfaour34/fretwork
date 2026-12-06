import { describe, expect, it } from 'vitest';
import { addNoise, tone } from '../../../../test-utils/synth';
import { Detector, HOP } from './detector';
import { FRAME_SIZE, PitchTracker, octaveCheck } from './pitch';
import { hzToNote, midiToHz } from './stats';

const SR = 48000;
const E2 = midiToHz(40);
const A2 = midiToHz(45);
const E3 = midiToHz(52);

describe('pitch', () => {
  it('names a clear low E within a few cents', () => {
    const tracker = new PitchTracker(SR);
    const frame = tone(FRAME_SIZE, SR, E2, [-9, -6, 0, -5, -16]);
    const r = tracker.read(frame, -20, -90);
    expect(r).not.toBeNull();
    expect(r!.midi).toBe(40);
    expect(Math.abs(r!.cents)).toBeLessThan(3);
  });

  it('octave check: a low note read an octave high is moved down', () => {
    // Real E2 with a strong 3rd harmonic (as on the amp): at 2×E2 the detector would see
    // energy at E2 itself and at 3×E2, which a real E3 doesn't have.
    const frame = tone(FRAME_SIZE, SR, E2, [-9, 0, -2, -4, -16]);
    expect(octaveCheck(frame, SR, 2 * E2)).toBeCloseTo(E2, 6);
    const a2 = tone(FRAME_SIZE, SR, A2, [-12, 0, -3, -6]);
    expect(octaveCheck(a2, SR, 2 * A2)).toBeCloseTo(A2, 6);
  });

  it('octave check: a real E3 stays E3', () => {
    const frame = tone(FRAME_SIZE, SR, E3, [0, -6, -10, -14]);
    expect(octaveCheck(frame, SR, E3)).toBe(E3);
  });

  it('octave check only looks at the two thickest strings', () => {
    const frame = tone(FRAME_SIZE, SR, 330, [0, -3]);
    expect(octaveCheck(frame, SR, 330)).toBe(330);
  });

  it('stays unsure (null) on noise, on quiet frames and off the guitar range', () => {
    const tracker = new PitchTracker(SR);
    let s = 7;
    const noise = Float32Array.from({ length: FRAME_SIZE }, () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s / 2 ** 32 - 0.5) * 0.2;
    });
    expect(tracker.read(noise, -20, -90)).toBeNull();
    const quiet = tone(FRAME_SIZE, SR, E2, [0, -6]);
    expect(tracker.read(quiet, -60, -55)).toBeNull(); // only 5 dB above the floor
    expect(tracker.read(tone(FRAME_SIZE, SR, 40, [0]), -20, -90)).toBeNull();
  });

  it('the detector reports pitches in its level events', () => {
    const d = new Detector({ sampleRate: SR, levelEveryHops: 1 });
    // Half a second of quiet (so there is a noise floor), then 1 s of low E.
    const x = new Float32Array(SR * 1.5);
    addNoise(x, 1e-4);
    x.set(tone(SR, SR, E2, [-9, -6, 0, -5]), SR / 2);
    const pitches = d.push(x, 0).flatMap((e) => (e.type === 'level' && e.pitch ? [e.pitch] : []));
    expect(pitches.length).toBeGreaterThan(SR / HOP / 2);
    for (const p of pitches) expect(hzToNote(p.hz).midi).toBe(40);
  });
});
