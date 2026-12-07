// Chord detection regression harness: the M3 validation cases (round 1), on all three synth
// families: Karplus-Strong even and rough, and the additive one (round 2) (`npm run test:detect`).
// - Knocks, thumps and voices must never produce a result (they gave "Didn't hear …").
// - An unplayed string ringing must be reported as that extra string (C with the low E
//   ringing said "That sounded like C major 7").
// - Mains hum and room noise must not make false extra strings.
// - Slow strums with weak pick attacks, up and down, count once and come out clean.
// - Normal strums give exactly one result each.

import { describe, expect, it } from 'vitest';
import type { StrumResult } from './chord-tracker';
import {
  type TakeLabel,
  detectStrums,
  matchStrums,
  synthTake,
} from '../../../../test-utils/chord-harness';
import { type SynthVariant, rng } from '../../../../test-utils/guitar-synth';
import { CHORDS, CHORD_NAMES, type ChordName } from '../../music/chords';

const SR = 48000;
/** Three synth families: Karplus-Strong even and rough, and the additive one (round 2). */
const FAMILIES: (SynthVariant | 'additive')[] = ['even', 'rough', 'additive'];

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

/** The input's own background: 16-bit hiss on the amp, webcam-like hiss on the mic. */
function bed(kind: 'usb-amp' | 'mic', durationS: number, seed: number): Float32Array {
  const random = rng(seed);
  const x = new Float32Array(Math.round(durationS * SR));
  const a = kind === 'mic' ? 0.001 : 0.00004;
  for (let i = 0; i < x.length; i++) {
    let u = 0;
    for (let k = 0; k < 6; k++) u += random();
    x[i] = a * ((u - 3) / Math.SQRT1_2);
  }
  return x;
}

/** A knock or thump on the guitar or the desk: a decaying low sine, every `every` s. */
function addKnocks(x: Float32Array, hz: number, tauS: number, amp: number, every = 3, from = 0.5) {
  for (let at = from; at < x.length / SR - 0.2; at += every) {
    const start = Math.round(at * SR);
    for (let i = 0; i < 0.1 * SR && start + i < x.length; i++) {
      const t = i / SR;
      x[start + i] = x[start + i]! + amp * Math.exp(-t / tauS) * Math.sin(2 * Math.PI * hz * t);
    }
  }
}

/** A voice: 0.4 s vowels (a harmonic series), steady or gliding with vibrato, every 4.3 s. */
function addVoice(x: Float32Array, gliding: boolean) {
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const vo = t % 4.3;
    if (!(vo > 2 && vo < 2.4)) continue;
    const ph = gliding
      ? 2 * Math.PI * (120 * t + 20 * (vo - 2) ** 2) + 0.6 * Math.sin(2 * Math.PI * 5 * t)
      : 2 * Math.PI * 140 * t;
    let v = 0;
    for (let h = 1; h < 12; h++) v += (0.01 / h) * Math.sin(h * ph);
    x[i] = x[i]! + v * Math.min(1, (vo - 2) / 0.01);
  }
}

describe('knocks, thumps and voices never produce a result (validation round 1)', () => {
  const chords: ChordName[] = ['A', 'D', 'C', 'G', 'E'];
  it.each(['usb-amp', 'mic'] as const)(
    'knocks and thumps on the %s',
    (kind) => {
      const found: string[] = [];
      const knocks: [number, number, number][] = [
        [90, 0.006, 0.05],
        [90, 0.015, 0.01],
        [130, 0.015, 0.05],
        [180, 0.006, 0.05],
        [180, 0.015, 0.01],
        [250, 0.006, 0.01],
        [250, 0.015, 0.05],
      ];
      for (const [hz, tau, amp] of knocks) {
        {
          {
            const x = bed(kind, 10, 5);
            addKnocks(x, hz, tau, amp);
            for (const chord of chords) {
              const r = detectStrums(x, SR, chord, kind);
              if (r.length) found.push(`${hz} Hz ${tau * 1000} ms ×${amp} ${chord}: ${summary(r)}`);
            }
          }
        }
      }
      expect(found).toEqual([]);
    },
    90_000,
  );

  it.each([
    ['usb-amp', false],
    ['usb-amp', true],
    ['mic', false],
    ['mic', true],
  ] as const)('talking on the %s (gliding: %s)', (kind, gliding) => {
    const x = bed(kind, 14, 9);
    addVoice(x, gliding);
    for (const chord of [...chords, 'F5', 'Am'] as ChordName[]) {
      expect(summary(detectStrums(x, SR, chord, kind)), chord).toBe('{}');
    }
  });

  it.each(['amp', 'mic'] as const)(
    'knocks between real strums on the %s change nothing',
    (input) => {
      const kind = input === 'mic' ? 'mic' : 'usb-amp';
      const { x, times } = synthTake({ chord: 'A', fault: 'clean' }, input, { strums: 6, gapS: 2 });
      addKnocks(x, 180, 0.006, 0.05, 2, 1.6);
      const results = detectStrums(x, SR, 'A', kind);
      expect(summary(matchStrums(results, times, SR))).toBe('{"clean":6}');
      expect(results).toHaveLength(6);
    },
  );
});

describe('an unplayed string ringing is named as the extra string', () => {
  it.each(FAMILIES)('every chord and extra string (%s synth)', (variant) => {
    const wrong: string[] = [];
    for (const chord of CHORD_NAMES) {
      CHORDS[chord].frets.forEach((f, s) => {
        if (f !== null) return;
        const label: TakeLabel = { chord, fault: 'extra', string: s };
        for (const input of ['amp', 'mic'] as const) {
          const { x, times } = synthTake(label, input, { strums: 4, seed: 3, variant });
          const kind = input === 'mic' ? 'mic' : 'usb-amp';
          const m = matchStrums(detectStrums(x, SR, chord, kind), times, SR);
          // On the mic, C with the low E ringing and C major 7 are the same sound but for
          // the low E's fundamental (82 Hz), which a small mic barely hears: either is right
          // there (validation round 2: the low E is named only on its own fundamental or a
          // strong octave when C major 7 explains its other partials).
          const twin = input === 'mic' && chord === 'C' && s === 0;
          const ok = m.filter(
            (r) =>
              (r?.verdict === 'extra' && r.faultString === s) ||
              (twin && r?.verdict === 'sounds-like' && r.soundsLike === 'C major 7'),
          ).length;
          if (ok < 3) wrong.push(`${input} ${chord} + s${s}: ${summary(m)}`);
        }
      });
    }
    expect(wrong).toEqual([]);
  });

  it('C with the low E ringing: the extra string, never "C major 7"', () => {
    const results: (StrumResult | null)[] = [];
    for (const variant of FAMILIES) {
      for (const seed of [1, 2, 3]) {
        const take = synthTake({ chord: 'C', fault: 'extra', string: 0 }, 'amp', {
          strums: 4,
          seed,
          variant,
        });
        results.push(...matchStrums(detectStrums(take.x, SR, 'C', 'usb-amp'), take.times, SR));
      }
    }
    expect(summary(results)).toBe('{"extra s0":36}');
  });
});

describe('hum and room noise make no extra strings', () => {
  const chords: ChordName[] = ['A', 'C', 'Am', 'F5', 'D', 'G', 'E', 'Bb5', 'Dm'];
  it.each([
    { input: 'amp' as const, hum: 40, humHz: 50 as const },
    { input: 'amp' as const, hum: 35, humHz: 50 as const },
    { input: 'amp' as const, hum: 35, humHz: 60 as const },
    { input: 'mic' as const, hum: 35, humHz: 50 as const },
  ])('$input with $humHz Hz hum $hum dB below the peak', ({ input, hum, humHz }) => {
    const all: (StrumResult | null)[] = [];
    const bad: string[] = [];
    for (const chord of chords) {
      for (const variant of FAMILIES) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, input, {
          strums: 4,
          gapS: 2,
          variant,
          noise: { humBelowPeakDb: hum, humHz },
        });
        const m = matchStrums(
          detectStrums(x, SR, chord, input === 'mic' ? 'mic' : 'usb-amp'),
          times,
          SR,
        );
        all.push(...m);
        if (m.some((r) => r?.verdict !== 'clean')) bad.push(`${chord} ${variant}: ${summary(m)}`);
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
  });

  it('mic with room noise (pink, through the mic)', () => {
    const all: (StrumResult | null)[] = [];
    const bad: string[] = [];
    for (const chord of chords) {
      for (const variant of FAMILIES) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, 'mic', {
          strums: 4,
          gapS: 2,
          variant,
          noise: { pinkBelowPeakDb: 38 },
        });
        const m = matchStrums(detectStrums(x, SR, chord, 'mic'), times, SR);
        all.push(...m);
        if (m.some((r) => r?.verdict !== 'clean')) bad.push(`${chord} ${variant}: ${summary(m)}`);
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
  });

  it('strums 20 dB over a loud hum are still heard (M2 carry-forward)', () => {
    const all: (StrumResult | null)[] = [];
    for (const chord of ['A', 'G', 'C'] as ChordName[]) {
      const { x, times } = synthTake({ chord, fault: 'clean' }, 'amp', {
        strums: 4,
        gapS: 2,
        noise: { humBelowPeakDb: 20 },
      });
      all.push(...matchStrums(detectStrums(x, SR, chord, 'usb-amp'), times, SR));
    }
    expect(all.filter((r) => r !== null).length).toBeGreaterThanOrEqual(10);
    expect(all.filter((r) => r?.verdict === 'extra' || r?.verdict === 'not-heard')).toHaveLength(0);
  });
});

describe('slow strums with weak pick attacks, up and down (rough synth)', () => {
  it.each(['A', 'E', 'G', 'C', 'Am', 'Em', 'D', 'F5'] as ChordName[])(
    '%s at 40-80 ms per string',
    (chord) => {
      const all: (StrumResult | null)[] = [];
      let total = 0;
      for (const spread of [
        [40, 45],
        [60, 70],
        [70, 80],
      ] as [number, number][]) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, 'amp', {
          strums: 4,
          gapS: 2.2,
          spreadMs: spread,
          variant: 'rough',
          direction: (k) => (k % 2 ? 'up' : 'down'),
        });
        const results = detectStrums(x, SR, chord, 'usb-amp');
        total += results.length;
        all.push(...matchStrums(results, times, SR));
      }
      // One result per strum, and no "not heard" for a clean slow strum.
      expect(total, summary(all)).toBe(12);
      expect(
        all.filter((r) => r?.verdict === 'not-heard'),
        summary(all),
      ).toHaveLength(0);
      expect(all.filter((r) => r?.verdict === 'clean').length, summary(all)).toBeGreaterThanOrEqual(
        11,
      );
    },
  );
});

describe('one result per normal strum', () => {
  it.each(FAMILIES)('every chord, amp and mic (%s synth)', (variant) => {
    const extra: string[] = [];
    for (const chord of CHORD_NAMES) {
      for (const input of ['amp', 'mic'] as const) {
        const { x, times } = synthTake({ chord, fault: 'clean' }, input, {
          strums: 6,
          seed: 4,
          variant,
          spreadMs: [6, 25],
        });
        const results = detectStrums(x, SR, chord, input === 'mic' ? 'mic' : 'usb-amp');
        if (results.length !== times.length)
          extra.push(`${input} ${chord}: ${results.length} results for ${times.length} strums`);
      }
    }
    expect(extra).toEqual([]);
  });
});
