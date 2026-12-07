// Chord detection regression harness: the M3 validation round 3 carry-overs, fixed in M4
// (`npm run test:detect`), on all three synth families (Karplus-Strong even and rough, and
// the additive one).
// a. Capture may run at 44.1 kHz (a device that forces it): voices alone on the mic give at
//    most about one result per 30 s there too, including talking in syllable trains.
// b. Under mains hum, a muted string whose only evidence sits on a hum harmonic is never
//    "clean" (it is "unsure", or named when another partial of its own shows it missing);
//    clean strums under the same hum stay clean.
// c. Chord changes: the open string of the previous chord, still ringing, is not an extra
//    string of the next chord; struck again, it is.
// d. Talking through strums on the mic makes few wrong results.

import { describe, expect, it } from 'vitest';
import type { StrumResult } from './chord-tracker';
import {
  type SequenceStrum,
  type TakeLabel,
  detectStrums,
  matchStrums,
  synthSequence,
  synthTake,
} from '../../../../test-utils/chord-harness';
import { type InputKind, type SynthVariant, rng } from '../../../../test-utils/guitar-synth';
import { addHum, addSpeech, addTalking, addWhistle } from '../../../../test-utils/voice-synth';
import type { ChordName } from '../../music/chords';

const FAMILIES: (SynthVariant | 'additive')[] = ['even', 'rough', 'additive'];
const kindOf = (input: InputKind) => (input === 'mic' ? 'mic' : 'usb-amp');

function summary(results: readonly (StrumResult | null)[]): string {
  const c: Record<string, number> = {};
  for (const r of results) {
    const k = !r
      ? 'none'
      : r.verdict === 'not-heard' || r.verdict === 'extra'
        ? `${r.verdict} s${r.faultString}`
        : r.verdict === 'sounds-like'
          ? `like ${r.soundsLike}`
          : r.verdict;
    c[k] = (c[k] ?? 0) + 1;
  }
  return JSON.stringify(c);
}

/** A webcam-like mic's own hiss, `durationS` long at `sr`. */
function micBed(sr: number, durationS: number, seed: number): Float32Array {
  const random = rng(seed);
  const x = new Float32Array(Math.round(durationS * sr));
  for (let i = 0; i < x.length; i++) {
    let u = 0;
    for (let k = 0; k < 6; k++) u += random();
    x[i] = 0.001 * ((u - 3) / Math.SQRT1_2);
  }
  return x;
}

/** Results other than single plucks (those only feed the string check). */
const verdicts = (rs: readonly StrumResult[]) => rs.filter((r) => !r.single);

describe('voices at 44.1 kHz as well as 48 kHz (M3 carry-over a)', () => {
  const VOICE_CHORDS: ChordName[] = ['A', 'D', 'E', 'G', 'C', 'Am', 'Dm', 'Em', 'F5'];
  it.each([
    [
      'speech',
      (x: Float32Array, sr: number, t: number, k: number) => addSpeech(x, sr, t, 0.06, 100 + k),
    ],
    [
      'loud speech',
      (x: Float32Array, sr: number, t: number, k: number) => addSpeech(x, sr, t, 0.2, 200 + k),
    ],
    [
      'humming D3',
      (x: Float32Array, sr: number, t: number, k: number) => addHum(x, sr, t, 0.08, 300 + k, 147),
    ],
    [
      'humming A2',
      (x: Float32Array, sr: number, t: number, k: number) => addHum(x, sr, t, 0.08, 400 + k, 110),
    ],
    ['whistling', (x: Float32Array, sr: number, t: number) => addWhistle(x, sr, t, 0.05)],
  ] as const)(
    '%s alone on the mic at 44.1 kHz: at most about one result per 30 s',
    (_, add) => {
      const sr = 44100;
      const x = micBed(sr, 30, 7);
      for (let k = 0, t = 0.5; t < 28; k++, t += 2.1) add(x, sr, t, k);
      let total = 0;
      const per: string[] = [];
      for (const chord of VOICE_CHORDS) {
        const rs = verdicts(detectStrums(x, sr, chord, 'mic'));
        total += rs.length;
        if (rs.length) per.push(`${chord}: ${summary(rs)}`);
      }
      expect(total / VOICE_CHORDS.length, per.join('\n')).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  // Talking in syllable trains (round 3's speech model): the validator measured up to about
  // 5 results per 30 s at 44.1 kHz and 1.4 at 48 kHz.
  it.each([48000, 44100])(
    'talking alone on the mic at %i Hz: at most one result per 30 s',
    (sr) => {
      const SETS: [ChordName, ChordName[]][] = [
        ['A', ['A', 'D', 'E']],
        ['D', ['A', 'D', 'E']],
        ['C', ['Am', 'C', 'G']],
        ['G', ['G', 'D', 'Em', 'C']],
      ];
      let total = 0;
      let takes = 0;
      const per: string[] = [];
      for (const f0 of [120, 210]) {
        for (const [chord, set] of SETS) {
          const x = micBed(sr, 30, 11);
          addTalking(x, sr, 0.5, 29.5, { f0, peak: 0.1, seed: f0 * 7 + chord.length });
          const rs = verdicts(detectStrums(x, sr, chord, 'mic', set));
          total += rs.length;
          takes++;
          if (rs.length) per.push(`${f0} Hz voice, ${chord}: ${summary(rs)}`);
        }
      }
      expect(total / takes, per.join('\n')).toBeLessThanOrEqual(1);
    },
    300_000,
  );
});

describe('a muted string on a mains-hum harmonic is never "clean" (M3 carry-over b)', () => {
  // The muted string's only partial of its own sits a few Hz from a hum line: D3 (146.8 Hz)
  // and G2 (98 Hz) by 50 Hz hum's 150 and 100 Hz lines, B2 (123.5 Hz) by 60 Hz hum's 120 Hz.
  const CASES: [ChordName, number, 50 | 60][] = [
    ['D', 2, 50],
    ['Dm', 2, 50],
    ['G', 0, 50],
    ['G', 2, 50],
    ['E', 1, 60],
    ['Em', 1, 60],
    ['G', 1, 60],
  ];
  it('on the amp, hum 40-45 dB under the strums (about -60 dBFS)', () => {
    const muted: (StrumResult | null)[] = [];
    const clean: (StrumResult | null)[] = [];
    const bad: string[] = [];
    const unsure: string[] = [];
    const isFault = (r: StrumResult | null) => r?.verdict === 'not-heard' || r?.verdict === 'extra';
    // Faults the hum adds to clean strums (some synthetic strums lack a fundamental anyway).
    let addedFaults = 0;
    for (const variant of FAMILIES) {
      for (const [chord, string, humHz] of CASES) {
        const quiet = synthTake({ chord, fault: 'clean' }, 'amp', {
          strums: 3,
          gapS: 1.9,
          seed: 9,
          variant,
        });
        const quietFaults = matchStrums(
          detectStrums(quiet.x, 48000, chord, 'usb-amp'),
          quiet.times,
          48000,
        ).filter(isFault).length;
        for (const hum of [40, 45]) {
          const noise = { humBelowPeakDb: hum, humHz };
          const label: TakeLabel = { chord, fault: 'missing', string };
          const take = synthTake(label, 'amp', { strums: 3, gapS: 1.9, seed: 7, variant, noise });
          const m = matchStrums(detectStrums(take.x, 48000, chord, 'usb-amp'), take.times, 48000);
          muted.push(...m);
          if (m.some((r) => r?.verdict === 'clean'))
            bad.push(`${variant} ${chord} s${string} muted, ${humHz} Hz -${hum} dB: ${summary(m)}`);
          const ok = synthTake({ chord, fault: 'clean' }, 'amp', {
            strums: 3,
            gapS: 1.9,
            seed: 9,
            variant,
            noise,
          });
          const c = matchStrums(detectStrums(ok.x, 48000, chord, 'usb-amp'), ok.times, 48000);
          clean.push(...c);
          addedFaults += Math.max(0, c.filter(isFault).length - quietFaults);
          if (c.some((r) => r?.verdict !== 'clean'))
            unsure.push(`${variant} ${chord} clean, ${humHz} Hz -${hum} dB: ${summary(c)}`);
        }
      }
    }
    // Never "clean" with the string muted: "unsure", or named where it can be.
    expect(
      muted.filter((r) => r?.verdict === 'clean'),
      bad.join('\n'),
    ).toHaveLength(0);
    // Clean strums under the same hum: clean, or "unsure", never a new fault. These chords are the
    // hard ones: G2 is 2 Hz from 50 Hz hum's 100 Hz line, and a weak G2 (or D3, 3 Hz from
    // the 150 Hz line) can't be told from the line in a 0.3 s stretch, so a few clean G and D
    // strums are "unsure" (88% clean here; the nine-chord hum tests in
    // chord-detect.robust.test.ts still ask 90%).
    expect(
      clean.filter((r) => r?.verdict === 'clean').length / clean.length,
      unsure.join('\n'),
    ).toBeGreaterThanOrEqual(0.85);
    expect(addedFaults, summary(clean)).toBe(0);
  }, 300_000);
});

/**
 * One-minute changes between `from` and `to`, 16 strums 0.6-2 s apart, every string left
 * ringing (nothing damped). `to` may have the previous chord's open string struck again.
 * The target moves to the next chord 0.95 s after each strum (after its result, before the
 * next one's), as the one-minute screen does. Returns the results for the `to` strums.
 */
function changes(
  from: ChordName,
  to: ChordName,
  input: InputKind,
  variant: SynthVariant | 'additive',
  struckAgain: number | null,
): (StrumResult | null)[] {
  const random = rng(11 + (struckAgain ?? 0));
  const strums: SequenceStrum[] = [];
  let t = 0.6;
  for (let k = 0; k < 16; k++) {
    const label: TakeLabel =
      k % 2 === 0
        ? { chord: from, fault: 'clean' }
        : struckAgain === null
          ? { chord: to, fault: 'clean' }
          : { chord: to, fault: 'extra', string: struckAgain };
    strums.push({ atS: t, label });
    t += 0.6 + 1.4 * random();
  }
  const x = synthSequence(strums, input, { variant, seed: 3 });
  const results = detectStrums(x, 48000, from, kindOf(input), [from, to], {
    changes: strums.slice(1).map((s, k) => ({ atS: strums[k]!.atS + 0.95, chord: s.label.chord })),
  });
  const m = matchStrums(
    results,
    strums.map((s) => s.atS),
    48000,
  );
  return m.filter((_, k) => k % 2 === 1);
}

describe('chord changes: the previous chord still ringing (M3 carry-over c)', () => {
  it.each([
    ['A', 'D', 1],
    ['E', 'A', 0],
  ] as const)(
    '%s → %s: the open string left ringing is not an extra string',
    (from, to, s) => {
      const all: (StrumResult | null)[] = [];
      const bad: string[] = [];
      for (const input of ['amp', 'mic'] as InputKind[]) {
        for (const variant of FAMILIES) {
          const m = changes(from, to, input, variant, null);
          all.push(...m);
          if (m.some((r) => r?.verdict === 'extra')) bad.push(`${input} ${variant}: ${summary(m)}`);
        }
      }
      // The validator's one-minute A↔D: 8 of 16 D strums said "Extra string rang".
      expect(
        all.filter((r) => r?.verdict === 'extra' && r.faultString === s).length / all.length,
        bad.join('\n'),
      ).toBeLessThanOrEqual(1 / 16);
    },
    300_000,
  );

  it('A → D with the open A string struck again: still the extra string', () => {
    const named = { amp: 0, mic: 0 };
    const total = { amp: 0, mic: 0 };
    const per: string[] = [];
    for (const input of ['amp', 'mic'] as const) {
      for (const variant of FAMILIES) {
        const m = changes('A', 'D', input, variant, 1);
        named[input] += m.filter((r) => r?.verdict === 'extra' && r.faultString === 1).length;
        total[input] += m.length;
        per.push(`${input} ${variant}: ${summary(m)}`);
      }
    }
    expect(named.amp / total.amp, per.join('\n')).toBeGreaterThanOrEqual(0.8);
    // A small mic hears little of the open A (110 Hz) after a chord change: about two thirds
    // were named before this fix too.
    expect(named.mic / total.mic, per.join('\n')).toBeGreaterThanOrEqual(0.5);
  }, 300_000);
});

describe('talking through strums on the mic (M3 carry-over d)', () => {
  it('few wrong results; the strums found are as without it', () => {
    let wrong = 0;
    let found = 0;
    let total = 0;
    const bad: string[] = [];
    for (const variant of FAMILIES) {
      for (const chord of ['A', 'D', 'G', 'C', 'Em'] as ChordName[]) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, 'mic', {
          strums: 8,
          gapS: 2,
          variant,
          seed: 5,
        });
        // A low voice talking all the way through, its peaks louder than the strums'.
        addTalking(x, 48000, 0.3, x.length / 48000 - 0.3, {
          f0: 110,
          peak: 0.15,
          seed: 77 + chord.length,
        });
        const m = matchStrums(detectStrums(x, 48000, chord, 'mic'), times, 48000);
        total += m.length;
        found += m.filter((r) => r !== null).length;
        const w = m.filter((r) => r && r.verdict !== 'clean' && r.verdict !== 'unsure');
        wrong += w.length;
        if (w.length) bad.push(`${variant} ${chord}: ${summary(m)}`);
      }
    }
    // The validator measured 4-8% wrong (mostly a false "extra low E"); this take gave 8 of
    // 120 before M4 (extra A and low E strings). Talking over a strum may hide it (no result).
    expect(wrong / total, bad.join('\n')).toBeLessThanOrEqual(0.02);
    expect(found / total, bad.join('\n')).toBeGreaterThanOrEqual(0.6);
  }, 300_000);
});
