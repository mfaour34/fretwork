// Onset regression tests from the M2 validation probes: strums over ringing strings,
// a held note with vibrato and tremolo, a self-mixed recording, digital silence.

import { describe, expect, it } from 'vitest';
import { addNote, addNoiseDb, quantise16 } from '../../../../test-utils/synth';
import { readRecording } from '../../../../test-utils/wav';
import { analyseRecording } from './analyse';
import { Detector } from './detector';
import { findProblems } from '../problems';
import { midiToHz } from './stats';

const SR = 48000;
const E_MAJOR = [40, 47, 52, 56, 59, 64]; // thickest string first

function onsetTimes(x: Float32Array, sr = SR): number[] {
  return analyseRecording(x, sr).onsets.map((o) => o.timeS);
}

/** Found: an onset from 10 ms before to 50 ms after each expected time. Extra: the rest. */
function score(found: number[], expected: number[]) {
  const used = new Set<number>();
  let hit = 0;
  for (const e of expected) {
    const k = found.findIndex((t, i) => !used.has(i) && t >= e - 0.01 && t <= e + 0.05);
    if (k >= 0) {
      used.add(k);
      hit++;
    }
  }
  return { hit, extra: found.length - used.size };
}

describe('onsets: strums while the strings still ring', () => {
  const cases = [
    { period: 0.5, tau: 1.5, stagger: 0.008, damped: false },
    { period: 0.5, tau: 1.5, stagger: 0.008, damped: true },
    { period: 0.5, tau: 4, stagger: 0.01, damped: false },
    { period: 0.25, tau: 1.5, stagger: 0.006, damped: false },
    { period: 0.25, tau: 4, stagger: 0.006, damped: true },
    { period: 1, tau: 2, stagger: 0.015, damped: false },
  ];
  it.each(cases)(
    'E major every $period s (decay $tau s, damped at the next strum: $damped)',
    ({ period, tau, stagger, damped }) => {
      const x = new Float32Array(SR * 6);
      addNoiseDb(x, -88);
      const expected: number[] = [];
      let k = 0;
      for (let t = 0.5; t < 5.5; t += period, k++) {
        expected.push(t);
        const up = period < 0.4 && k % 2 === 1; // fast strumming goes down and up
        const order = up ? [...E_MAJOR].reverse() : E_MAJOR;
        order.forEach((m, j) =>
          addNote(x, SR, t + j * stagger, midiToHz(m), 0.03, {
            tau,
            ...(damped ? { stopS: period - j * stagger, stopDropDb: 40, residualTau: 0.05 } : {}),
          }),
        );
      }
      quantise16(x);
      const { hit, extra } = score(onsetTimes(x), expected);
      expect(hit / expected.length).toBeGreaterThanOrEqual(0.9);
      expect(extra).toBe(0);
    },
  );
});

describe('onsets: one held note gives one onset', () => {
  it.each([
    { name: 'E2', midi: 40, vibCents: 30, tremDb: 0 },
    { name: 'E2', midi: 40, vibCents: 80, tremDb: 6 },
    { name: 'A2', midi: 45, vibCents: 80, tremDb: 6 },
    { name: 'G3', midi: 55, vibCents: 50, tremDb: 3 },
  ])(
    '$name with ±$vibCents cents vibrato and ±$tremDb dB tremolo',
    ({ midi, vibCents, tremDb }) => {
      for (const [noiseDb, amp] of [
        [-90, 0.05], // amp over USB
        [-66, 0.1], // webcam mic
      ] as const) {
        const x = new Float32Array(SR * 7);
        addNoiseDb(x, noiseDb);
        addNote(x, SR, 0.5, midiToHz(midi), amp, { tau: 3, vibCents, tremDb });
        const found = onsetTimes(x);
        expect(found).toHaveLength(1);
        expect(Math.abs(found[0]! - 0.5)).toBeLessThan(0.01);
      }
    },
  );

  it('a single note repeated over itself is heard each time', () => {
    const x = new Float32Array(SR * 12);
    addNoiseDb(x, -95);
    const expected = Array.from({ length: 10 }, (_, k) => 0.5 + k);
    for (const t of expected) addNote(x, SR, t, midiToHz(40), 0.05, { tau: 1.5 });
    const { hit, extra } = score(onsetTimes(x), expected);
    expect(hit).toBe(10);
    expect(extra).toBe(0);
  });
});

describe('onsets: silence and faint sounds', () => {
  it('digital silence with 1-LSB blips gives nothing', () => {
    const x = new Float32Array(SR * 5);
    for (const t of [1, 2, 3, 4]) x[Math.round(t * SR)] = 1 / 32767;
    for (const t of [1.5, 2.5]) {
      for (let i = 0; i < 200; i++) x[Math.round(t * SR) + i] = (i % 2 ? 1 : -1) / 32767;
    }
    expect(onsetTimes(x)).toEqual([]);
  });

  it('a very quiet pluck on digital silence is still heard', () => {
    const x = new Float32Array(SR * 5);
    addNote(x, SR, 1, midiToHz(40), 10 ** (-62 / 20), { tau: 1 });
    quantise16(x);
    expect(onsetTimes(x).map((t) => Math.round(t * 100) / 100)).toEqual([1]);
  });

  it('a palm stop is not an attack', () => {
    const x = new Float32Array(SR * 10);
    addNoiseDb(x, -88);
    for (const t of [0.5, 3.5, 6.5]) {
      addNote(x, SR, t, midiToHz(40), 0.03, {
        tau: 3,
        stopS: 1.5,
        stopDropDb: 11,
        residualTau: 0.3,
      });
    }
    quantise16(x);
    expect(onsetTimes(x).map((t) => Math.round(t * 10) / 10)).toEqual([0.5, 3.5, 6.5]);
  });
});

describe('onsets: the clean amp take mixed with itself', () => {
  // The same note again, delayed, on top of itself while it still rings. This take's
  // attack is softer than its own sustain and has no pick click, so a copy at the same
  // level changes the sound little: some of these stay unheard (see M2.md).
  it.each([
    { delay: 1, gain: 1, minHit: 5 },
    { delay: 0.6, gain: 0.7, minHit: 4 },
    { delay: 0.4, gain: 1, minHit: 4 },
  ])(
    'delayed $delay s at gain $gain: at least $minHit of 8, no extras',
    ({ delay, gain, minHit }) => {
      const w = readRecording('amp-clean--amp.wav');
      const base = onsetTimes(w.samples, w.sampleRate);
      const n = Math.round(delay * w.sampleRate);
      const x = new Float32Array(w.samples.length);
      for (let i = 0; i < x.length; i++)
        x[i] = w.samples[i]! + (i >= n ? gain * w.samples[i - n]! : 0);
      const expected = [...base, ...base.map((t) => t + delay)].filter(
        (t) => t < x.length / SR - 0.2,
      );
      const found = onsetTimes(x, w.sampleRate);
      const hit = expected.filter((e) => found.some((t) => Math.abs(t - e) < 0.03)).length;
      expect(hit).toBeGreaterThanOrEqual(minHit);
      expect(found.length - hit).toBeLessThanOrEqual(0);
    },
  );
});

// M2 re-validation: the noise floor learned chords that were left to ring, and then the
// detector went deaf (4 of 20 found). Opening the input while strings rang found nothing.
describe('onsets: chords left to ring (the chord drill)', () => {
  const CHORDS = [E_MAJOR, [45, 52, 57, 61, 64], [50, 57, 62, 66]]; // E, A, D
  it.each([
    { period: 2, tau: 2 },
    { period: 3, tau: 3 },
    { period: 4, tau: 4 },
    { period: 2.5, tau: 6 },
  ])('a chord every $period s, ringing (decay $tau s), for 30 s', ({ period, tau }) => {
    const x = new Float32Array(SR * 31);
    addNoiseDb(x, -90);
    const expected: number[] = [];
    for (let t = 1, k = 0; t < 30; t += period, k++) {
      expected.push(t);
      CHORDS[k % 3]!.forEach((m, j) => addNote(x, SR, t + j * 0.01, midiToHz(m), 0.03, { tau }));
    }
    quantise16(x);
    const a = analyseRecording(x, SR);
    const { hit, extra } = score(
      a.onsets.map((o) => o.timeS),
      expected,
    );
    expect(hit / expected.length).toBeGreaterThanOrEqual(0.9);
    expect(extra).toBe(0);
    // The level floor stays at the floor: no false "hum or hiss", pitch and reverb checks work.
    expect(a.floorDb).toBeLessThan(-85);
    expect(
      findProblems({
        kind: 'usb-amp',
        recentStrumPeaksDb: a.onsets.map((o) => o.peakDb),
        settledFloorDb: a.floorDb,
        recentlyClipped: false,
        reverb: 'unknown',
        processingOn: [],
      }).map((p) => p.id),
    ).not.toContain('noise');
  });

  it.each([
    { name: 'amp', noiseDb: -90 },
    { name: 'webcam mic', noiseDb: -66 },
  ])('opened while a chord rings ($name), strummed every 0.5 s', ({ noiseDb }) => {
    const x = new Float32Array(SR * 12);
    addNoiseDb(x, noiseDb);
    // Strummed just before the input opened, still ringing at the start.
    E_MAJOR.forEach((m, j) => addNote(x, SR, j * 0.008, midiToHz(m), 0.03, { tau: 1.5 }));
    const head = Math.round(0.2 * SR); // the input opens 200 ms into the strum
    const expected: number[] = [];
    for (let t = 0.5; t < 11.5; t += 0.5) {
      expected.push(t - 0.2);
      E_MAJOR.forEach((m, j) =>
        addNote(x, SR, t + j * 0.008, midiToHz(m), 0.03, { tau: 1.5, pickMs: 4 }),
      );
    }
    const y = x.subarray(head);
    quantise16(y);
    const { hit } = score(onsetTimes(y), expected);
    expect(hit / expected.length).toBeGreaterThanOrEqual(0.9);
  });
});

describe('onsets: profiles', () => {
  it.each([10, 30])('chords: a slow strum at %i ms per string counts once', (ms) => {
    for (const ringing of [false, true]) {
      const x = new Float32Array(SR * 10);
      addNoiseDb(x, -88);
      const expected = [0.5, 3, 5.5, 8];
      for (const t of expected) {
        E_MAJOR.forEach((m, j) =>
          addNote(x, SR, t + (j * ms) / 1000, midiToHz(m), 0.03, {
            tau: 3,
            ...(ringing ? {} : { stopS: 2.3 - (j * ms) / 1000, stopDropDb: 40, residualTau: 0.05 }),
          }),
        );
      }
      quantise16(x);
      const { hit, extra } = score(onsetTimes(x), expected);
      expect(hit).toBe(4);
      expect(extra).toBe(0);
    }
  });

  it.each([8, 10])('notes: %i notes a second are all heard', (rate) => {
    const x = new Float32Array(SR * 4);
    addNoiseDb(x, -88);
    const melody = [45, 47, 48, 50, 52, 53, 55, 57];
    const expected: number[] = [];
    for (let k = 0, t = 0.3; t < 3.5; t += 1 / rate, k++) {
      expected.push(t);
      addNote(x, SR, t, midiToHz(melody[k % 8]!), 0.04, { tau: 0.5 });
    }
    quantise16(x);
    const found = analyseRecording(x, SR, { onsetProfile: 'notes' }).onsets.map((o) => o.timeS);
    const { hit, extra } = score(found, expected);
    expect(hit).toBe(expected.length);
    expect(extra).toBe(0);
  });
});

// M2 round-2: a mains hum present from the start was taken for ringing strings, so the
// floor stayed at -98 dB and "Some hum or hiss on the amp" could never show.
describe('noise floor: hum and fans', () => {
  function background(kind: 'hum50' | 'hum60' | 'fan', seconds: number): Float32Array {
    const x = new Float32Array(SR * seconds);
    addNoiseDb(x, kind === 'fan' ? -50 : -90);
    if (kind !== 'fan') {
      const f = kind === 'hum50' ? 50 : 60;
      const a = 10 ** (-60 / 20) * Math.SQRT2;
      for (let i = 0; i < x.length; i++) {
        const t = i / SR;
        x[i] =
          x[i]! + a * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * 3 * f * t));
      }
    }
    return x;
  }

  /** The floor reported by the detector at `atS` seconds. */
  function floorAt(x: Float32Array, atS: number): number {
    const d = new Detector({ sampleRate: SR });
    let floor = NaN;
    for (let s = 0; s < x.length; s += 128) {
      for (const e of d.push(x.subarray(s, s + 128), s)) {
        if (e.type === 'level' && e.frame / SR <= atS) floor = e.floorDb;
      }
    }
    return floor;
  }

  it.each(['hum50', 'hum60', 'fan'] as const)(
    '%s from the start is learned within 4 s and shows the warning',
    (kind) => {
      for (const strums of [false, true]) {
        const x = background(kind, 20);
        if (strums) {
          for (let t = 2; t < 19; t += 3) {
            E_MAJOR.forEach((m, j) =>
              addNote(x, SR, t + j * 0.01, midiToHz(m), 0.03, { tau: 1.5 }),
            );
          }
        }
        const expectDb = kind === 'fan' ? -50 : -59;
        for (const at of [4, 19]) {
          const floor = floorAt(x, at);
          expect(floor).toBeGreaterThan(expectDb - 4);
          expect(floor).toBeLessThan(expectDb + 3);
          const problems = findProblems({
            kind: 'usb-amp',
            recentStrumPeaksDb: [],
            settledFloorDb: floor,
            recentlyClipped: false,
            reverb: 'unknown',
            processingOn: [],
          }).map((p) => p.id);
          expect(problems).toContain('noise');
        }
      }
    },
  );

  it('a hum that comes on later, with nobody playing, is learned within about 3 s', () => {
    const x = background('hum50', 12);
    const quiet = Math.round(4 * SR);
    // Silence (amp dither only) for 4 s, then the hum.
    const y = new Float32Array(x.length);
    addNoiseDb(y, -90);
    y.set(x.subarray(quiet), quiet);
    expect(floorAt(y, 3.5)).toBeLessThan(-85);
    expect(floorAt(y, 7.5)).toBeGreaterThan(-63);
  });
});
