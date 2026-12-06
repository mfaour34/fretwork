// Onset regression tests from the M2 validation probes: strums over ringing strings,
// a held note with vibrato and tremolo, a self-mixed recording, digital silence.

import { describe, expect, it } from 'vitest';
import { addNote, addNoiseDb, quantise16 } from '../../../../test-utils/synth';
import { readRecording } from '../../../../test-utils/wav';
import { analyseRecording } from './analyse';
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
