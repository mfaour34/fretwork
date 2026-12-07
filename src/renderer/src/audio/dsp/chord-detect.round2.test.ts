// Chord detection regression harness: the M3 validation round 2 cases (`npm run test:detect`),
// on all three synth families (Karplus-Strong even and rough, and the additive one).
// - The room's background is learned only from the room: not from a strum right as the
//   drill opens, not from strings already ringing when it opens, and not with a hum and
//   strumming from the first moment. It belongs to the input, so it survives target changes.
// - Voices give no chord verdict: speech, humming and whistling alone, and talking between
//   strums, make at most about one stray result per 30 s.

import { describe, expect, it } from 'vitest';
import type { StrumResult } from './chord-tracker';
import { Detector } from './detector';
import {
  type SequenceStrum,
  type TakeLabel,
  detectStrums,
  matchStrums,
  synthSequence,
  synthTake,
} from '../../../../test-utils/chord-harness';
import { type InputKind, type SynthVariant, rng } from '../../../../test-utils/guitar-synth';
import { addHum, addSpeech, addWhistle } from '../../../../test-utils/voice-synth';
import { faultDetectable } from './chord-analysis';
import { CHORDS, type ChordName } from '../../music/chords';
import { targetFor } from '../../music/targets';

const SR = 48000;
const FAMILIES: (SynthVariant | 'additive')[] = ['even', 'rough', 'additive'];
const INPUTS: InputKind[] = ['amp', 'mic'];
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
          : r.single
            ? 'single'
            : r.verdict;
    c[k] = (c[k] ?? 0) + 1;
  }
  return JSON.stringify(c);
}

/** Chords with one played string muted: a string that can be heard missing on both inputs. */
const MUTED: [ChordName, number][] = [
  ['D', 5],
  ['A', 4],
  ['E', 3],
  ['C', 3],
  ['Am', 4],
  ['G', 1],
];

/** Five strums with `string` muted, from `fromS`, every 1.6 s. */
function mutedStrums(chord: ChordName, string: number, fromS: number): SequenceStrum[] {
  return [0, 1, 2, 3, 4].map((k) => ({
    atS: fromS + k * 1.6,
    label: { chord, fault: 'missing', string } satisfies TakeLabel,
  }));
}

/** Share of the muted strums named right, over every chord, input and family. */
function namedShare(
  build: (chord: ChordName, string: number) => { strums: SequenceStrum[]; cutS?: number },
  targetAtS: number,
  noise = {},
): { share: number; bad: string[] } {
  let right = 0;
  let total = 0;
  const bad: string[] = [];
  for (const variant of FAMILIES) {
    for (const input of INPUTS) {
      for (const [chord, string] of MUTED) {
        if (!faultDetectable(CHORDS[chord].frets, string, kindOf(input))) continue;
        const { strums, cutS = 0 } = build(chord, string);
        const full = synthSequence(strums, input, { variant, seed: 4, noise });
        const x = full.subarray(Math.round(cutS * SR));
        const times = strums.filter((s) => s.label.fault === 'missing').map((s) => s.atS - cutS);
        const m = matchStrums(
          detectStrums(x, SR, chord, kindOf(input), [], { targetAtS }),
          times,
          SR,
        );
        const ok = m.filter((r) => r?.verdict === 'not-heard' && r.faultString === string).length;
        right += ok;
        total += m.length;
        if (ok < m.length - 1) bad.push(`${variant} ${input} ${chord} s${string}: ${summary(m)}`);
      }
    }
  }
  return { share: right / total, bad };
}

/** The same muted strums with nothing played before them: what a clean background allows. */
const reference = (fromS: number, cutS = 0) =>
  namedShare((chord, string) => ({ strums: mutedStrums(chord, string, fromS), cutS }), 0).share;

describe('the background is learned only from the room (validation round 2)', () => {
  it('a strum 0.2 s after the drill opens is not learned: later muted strings are named', () => {
    const { share, bad } = namedShare(
      (chord, string) => ({
        strums: [{ atS: 0.2, label: { chord, fault: 'clean' } }, ...mutedStrums(chord, string, 3)],
      }),
      0,
    );
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(0.8);
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(reference(3) - 0.05);
  }, 300_000);

  it('the drill opens while a chord rings (strum at 0.3 s, target at 0.8 s)', () => {
    const { share, bad } = namedShare(
      (chord, string) => ({
        strums: [{ atS: 0.3, label: { chord, fault: 'clean' } }, ...mutedStrums(chord, string, 2)],
      }),
      0.8,
    );
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(0.8);
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(reference(2) - 0.05);
  }, 300_000);

  it('the input opens on strings already ringing', () => {
    const { share, bad } = namedShare(
      (chord, string) => ({
        strums: [{ atS: 0.3, label: { chord, fault: 'clean' } }, ...mutedStrums(chord, string, 2)],
        cutS: 0.6,
      }),
      0,
    );
    // The input's noise floor itself (M2) starts from the ringing strings here, so a little
    // less may be named than after silence.
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(0.75);
    expect(share, bad.join('\n')).toBeGreaterThanOrEqual(reference(2, 0.6) - 0.1);
  }, 300_000);

  it('hum, and strumming from the first moment: clean strums, no extra strings', () => {
    const all: (StrumResult | null)[] = [];
    const bad: string[] = [];
    for (const variant of FAMILIES) {
      for (const input of INPUTS) {
        for (const chord of ['A', 'C', 'Am', 'D', 'E', 'G'] as ChordName[]) {
          const strums: SequenceStrum[] = [0, 1, 2, 3, 4, 5].map((k) => ({
            atS: 0.2 + k * 1.5,
            label: { chord, fault: 'clean' },
          }));
          const x = synthSequence(strums, input, {
            variant,
            seed: 5,
            noise: { humBelowPeakDb: 35, humHz: 50 },
          });
          const m = matchStrums(
            detectStrums(x, SR, chord, kindOf(input)),
            strums.map((s) => s.atS),
            SR,
          );
          all.push(...m);
          if (m.some((r) => r?.verdict !== 'clean'))
            bad.push(`${variant} ${input} ${chord}: ${summary(m)}`);
        }
      }
    }
    expect(
      all.filter((r) => r?.verdict === 'extra'),
      bad.join('\n'),
    ).toHaveLength(0);
    expect(
      all.filter((r) => r?.verdict === 'clean').length / all.length,
      bad.join('\n'),
    ).toBeGreaterThanOrEqual(0.9);
  }, 300_000);

  it('belongs to the input: kept across target changes', () => {
    const detector = new Detector({ sampleRate: SR, levelEveryHops: 8 });
    const random = rng(3);
    const hiss = new Float32Array(128);
    detector.setChordTarget({ ...targetFor('A', []), kind: 'usb-amp' });
    let frame = 0;
    const run = (seconds: number) => {
      for (const end = frame + seconds * SR; frame < end; frame += 128) {
        for (let i = 0; i < 128; i++) hiss[i] = 1e-4 * (random() * 2 - 1);
        detector.push(hiss, frame);
      }
    };
    run(3);
    const learned = detector.backgroundFrames;
    expect(learned).toBeGreaterThan(0);
    detector.setChordTarget({ ...targetFor('D', []), kind: 'usb-amp' });
    detector.setChordTarget(null);
    detector.setChordTarget({ ...targetFor('E', []), kind: 'usb-amp' });
    expect(detector.backgroundFrames).toBe(learned);
    run(1);
    expect(detector.backgroundFrames).toBeGreaterThan(learned);
  });
});

/** The input's own background: 16-bit hiss on the amp, webcam-like hiss on the mic. */
function bed(input: InputKind, durationS: number, seed: number): Float32Array {
  const random = rng(seed);
  const x = new Float32Array(Math.round(durationS * SR));
  const a = input === 'mic' ? 0.001 : 0.00004;
  for (let i = 0; i < x.length; i++) {
    let u = 0;
    for (let k = 0; k < 6; k++) u += random();
    x[i] = a * ((u - 3) / Math.SQRT1_2);
  }
  return x;
}

const VOICE_CHORDS: ChordName[] = ['A', 'D', 'E', 'G', 'C', 'Am', 'Dm', 'Em', 'F5'];

/** Results other than single plucks (those only feed the string check). */
const verdicts = (rs: readonly StrumResult[]) => rs.filter((r) => !r.single);

describe('voices give no chord verdict (validation round 2)', () => {
  const sounds: [string, (x: Float32Array, t: number, k: number) => void][] = [
    ['speech', (x, t, k) => addSpeech(x, SR, t, 0.06, 100 + k)],
    ['loud speech', (x, t, k) => addSpeech(x, SR, t, 0.2, 200 + k)],
    ['humming D3', (x, t, k) => addHum(x, SR, t, 0.08, 300 + k, 147)],
    ['humming A2', (x, t, k) => addHum(x, SR, t, 0.08, 400 + k, 110)],
    ['humming G3', (x, t, k) => addHum(x, SR, t, 0.08, 500 + k, 196)],
    ['whistling', (x, t) => addWhistle(x, SR, t, 0.05)],
  ];
  it.each(sounds)(
    '%s alone, on the mic: at most about one result per 30 s',
    (_, add) => {
      const x = bed('mic', 30, 7);
      for (let k = 0, t = 0.5; t < 28; k++, t += 2.1) add(x, t, k);
      const per: string[] = [];
      let total = 0;
      for (const chord of VOICE_CHORDS) {
        const rs = verdicts(detectStrums(x, SR, chord, 'mic'));
        total += rs.length;
        if (rs.length) per.push(`${chord}: ${summary(rs)}`);
      }
      // At most one per 30 s on average over the chords.
      expect(total / VOICE_CHORDS.length, per.join('\n')).toBeLessThanOrEqual(1);
    },
    120_000,
  );

  it('talking between strums: no stray results, the strums as without it', () => {
    let strays = 0;
    let seconds = 0;
    let cleanWith = 0;
    let cleanWithout = 0;
    const bad: string[] = [];
    for (const variant of FAMILIES) {
      for (const chord of ['A', 'D', 'G', 'C', 'Em'] as ChordName[]) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, 'mic', {
          strums: 6,
          gapS: 3.6,
          variant,
        });
        cleanWithout += matchStrums(detectStrums(x, SR, chord, 'mic'), times, SR).filter(
          (r) => r?.verdict === 'clean',
        ).length;
        // A phrase of about 1.6 s, a second after each strum (it ends before the next one).
        times.forEach((t, k) => addSpeech(x, SR, t + 1, 0.06, 600 + k));
        const rs = detectStrums(x, SR, chord, 'mic');
        const m = matchStrums(rs, times, SR);
        cleanWith += m.filter((r) => r?.verdict === 'clean').length;
        const stray = verdicts(rs.filter((r) => !m.includes(r)));
        strays += stray.length;
        seconds += x.length / SR;
        if (stray.length)
          bad.push(`${variant} ${chord}: strums ${summary(m)}, stray ${summary(stray)}`);
      }
    }
    expect((strays / seconds) * 30, bad.join('\n')).toBeLessThanOrEqual(1);
    expect(cleanWith, bad.join('\n')).toBeGreaterThanOrEqual(cleanWithout - 1);
  }, 300_000);
});
