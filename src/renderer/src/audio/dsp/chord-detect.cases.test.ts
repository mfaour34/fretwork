// Chord detection regression harness, special cases and real recordings (plan 5.2 and 6).
// The synthetic chord-by-chord takes are in chord-detect.amp/mic.test.ts. Run all with
// `npm run test:detect`
// (or `vitest run detect`).
//
// Synthetic takes (Karplus-Strong strings, a strum spread, amp-like and mic-like inputs) for
// every chord: clean, each played string muted, each unplayed string ringing, and the
// neighbouring chord from the tips. Prints accuracy per chord and per fault, and fails below
// the plan's targets: at least 90% right on clean vs not clean, at least 80% naming the
// missing string, false "not heard" under 1 in 20 on clean strums.
//
// A missing string that shares every partial with another string of the chord (an octave)
// can't be heard by design (plan 5.2 step 2: "unsure", never a fault). Those strums are
// counted separately ("by design") and left out of the figures.
//
// With FRETWORK_FIXTURES_DIR set, the same figures are computed on real recordings made with
// the hidden "Record test takes" screen (Ctrl+Shift+R): every folder under it that has a
// manifest.json.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type StrumScore,
  type Tally,
  addScore,
  detectStrums,
  emptyTally,
  faultByDesign,
  matchStrums,
  synthTake,
} from '../../../../test-utils/chord-harness';
import { HEADER, SR, TARGET, row, tallyOf } from '../../../../test-utils/chord-suite';
import {
  type StrumSpec,
  type SynthVariant,
  asInput,
  renderStrums,
} from '../../../../test-utils/guitar-synth';
import { readWav } from '../../../../test-utils/wav';
import { CHORDS, type ChordName, isChordName } from '../../music/chords';

type Input = 'amp' | 'mic';
// ---------------------------------------------------------------- special cases

function strums(
  chord: ChordName,
  n: number,
  gap: number,
  opts: Partial<StrumSpec> = {},
  played: readonly (number | null)[] = CHORDS[chord].frets,
) {
  const specs: StrumSpec[] = [];
  const times: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = 0.6 + k * gap;
    specs.push({
      atS: t,
      frets: played,
      direction: k % 2 ? 'up' : 'down',
      spreadMs: 12,
      seed: k + 1,
      ...opts,
    });
    times.push(t);
  }
  return { specs, times, durationS: 0.6 + n * gap + 1 };
}

function run(
  chord: ChordName,
  input: Input | 'driven',
  take: ReturnType<typeof strums>,
  set: ChordName[] = [],
) {
  const x = asInput(renderStrums(take.durationS, SR, take.specs), SR, input, 5);
  const results = detectStrums(x, SR, chord, input === 'mic' ? 'mic' : 'usb-amp', set);
  return { results, matched: matchStrums(results, take.times, SR) };
}

describe('detection: slow strums count once (M2 carry-forward a)', () => {
  it.each([
    { spread: 50, chord: 'G' as ChordName, input: 'amp' as Input },
    { spread: 65, chord: 'G' as ChordName, input: 'amp' as Input },
    { spread: 80, chord: 'G' as ChordName, input: 'amp' as Input },
    { spread: 80, chord: 'A' as ChordName, input: 'mic' as Input },
  ])('$chord strummed at $spread ms per string on $input', ({ spread, chord, input }) => {
    const { results, matched } = run(
      chord,
      input,
      strums(chord, 6, 1.6, { spreadMs: spread, direction: 'down' }),
    );
    expect(results).toHaveLength(6);
    expect(matched.every((r) => r?.verdict === 'clean')).toBe(true);
  });

  it('strums every 250 ms are not merged', () => {
    const { results, matched } = run('C', 'amp', strums('C', 16, 0.25, { spreadMs: 6 }));
    expect(matched.filter(Boolean).length).toBeGreaterThanOrEqual(15);
    expect(results.filter((r) => r.merged)).toHaveLength(0);
  });
});

describe('detection: re-strums in hiss with no pick noise (M2 carry-forward d)', () => {
  it.each(['E', 'A'] as ChordName[])('%s every 0.7 s on the mic', (chord) => {
    const { results, matched } = run(chord, 'mic', strums(chord, 10, 0.7, { pick: false }));
    expect(matched.filter((r) => r?.verdict === 'clean').length).toBeGreaterThanOrEqual(9);
    expect(results.length).toBeLessThanOrEqual(10);
  });
});

describe('detection: high-gain presets (M2 carry-forward c)', () => {
  it.each(['F5', 'Bb5', 'Ab5', 'Db5'] as ChordName[])(
    '%s through a high-gain preset: found, never a string fault',
    (chord) => {
      const { results, matched } = run(chord, 'driven', strums(chord, 8, 1.2));
      expect(matched.filter(Boolean).length).toBeGreaterThanOrEqual(7);
      expect(results.length).toBeLessThanOrEqual(8);
      for (const r of results) {
        expect(r.driven).toBe(true);
        expect(['clean', 'unsure']).toContain(r.verdict);
      }
    },
  );

  it('a different power chord through drive: sounds like it, or unsure', () => {
    const { results } = run('Bb5', 'driven', strums('Bb5', 6, 1.5, {}, CHORDS.F5.frets), [
      'F5',
      'Bb5',
      'Ab5',
      'Db5',
    ]);
    expect(results.length).toBeGreaterThanOrEqual(5);
    for (const r of results) {
      expect(['sounds-like', 'unsure']).toContain(r.verdict);
      if (r.verdict === 'sounds-like') expect(r.soundsLike).toBe('F5');
    }
  });

  it('open chords through drive: clean or unsure, never a string fault', () => {
    const { results } = run('A', 'driven', strums('A', 6, 1.5));
    expect(results.length).toBeGreaterThanOrEqual(5);
    for (const r of results) expect(['clean', 'unsure']).toContain(r.verdict);
  });
});

describe('detection: pitch tolerance', () => {
  it.each([
    { chord: 'G' as ChordName, input: 'amp' as Input },
    { chord: 'D' as ChordName, input: 'mic' as Input },
  ])('$chord with strings ±20-25 cents out on $input is still clean', ({ chord, input }) => {
    const { matched } = run(
      chord,
      input,
      strums(chord, 8, 1.3, { detuneCents: [25, -25, 20, -20, 25, -25] }),
    );
    expect(matched.every((r) => r?.verdict === 'clean')).toBe(true);
  });

  it('a string 50 cents sharp is unsure (never "not heard") and its offset is measured', () => {
    const { matched } = run('A', 'amp', strums('A', 6, 1.3, { detuneCents: [0, 0, 0, 0, 50, 0] }));
    for (const r of matched) {
      expect(r).not.toBeNull();
      expect(r!.verdict).not.toBe('not-heard');
      expect(r!.strings[4]).toBe('unsure');
      expect(r!.unsureWhy[4]).toBe('pitch');
      expect(r!.cents[4]).toBeGreaterThan(40);
      expect(r!.cents[4]).toBeLessThan(70);
    }
  });
});

describe('detection: changes within a set', () => {
  it.each([
    { expected: 'A' as ChordName, played: 'D' as ChordName, set: ['A', 'D', 'E'] as ChordName[] },
    { expected: 'D' as ChordName, played: 'A' as ChordName, set: ['A', 'D', 'E'] as ChordName[] },
    {
      expected: 'G' as ChordName,
      played: 'C' as ChordName,
      set: ['G', 'D', 'Em', 'C'] as ChordName[],
    },
  ])('expecting $expected while $played still rings: never clean', ({ expected, played, set }) => {
    const { matched } = run(
      expected,
      'amp',
      strums(expected, 4, 1.3, {}, CHORDS[played].frets),
      set,
    );
    expect(matched.filter((r) => r?.verdict === 'clean')).toHaveLength(0);
    expect(matched.filter((r) => r?.soundsLike === played).length).toBeGreaterThanOrEqual(3);
  });
});

describe('detection: an unplayed string is named on its own evidence (validation round 2)', () => {
  const families: (SynthVariant | 'additive')[] = ['even', 'rough', 'additive'];
  const label = (
    r: { verdict: string; faultString: number | null; soundsLike: string | null } | null,
  ) =>
    !r
      ? 'none'
      : r.verdict === 'sounds-like'
        ? `like ${r.soundsLike}`
        : `${r.verdict} s${r.faultString}`;

  it.each(families)(
    'C major 7 played while C is expected: never "extra string" (%s)',
    (variant) => {
      const out: string[] = [];
      for (const input of ['amp', 'mic'] as Input[]) {
        for (const seed of [1, 2]) {
          const { x, times } = synthTake(
            { chord: 'C', fault: 'wrong', playedName: 'C major 7' },
            input,
            { strums: 4, seed, variant },
          );
          const m = matchStrums(
            detectStrums(x, SR, 'C', input === 'mic' ? 'mic' : 'usb-amp'),
            times,
            SR,
          );
          out.push(...m.map((r) => `${input} ${label(r)}`));
        }
      }
      expect(
        out.filter((o) => o.includes('extra')),
        out.join(', '),
      ).toEqual([]);
      // Nor "not heard"; on the amp, where the low E's missing fundamental shows, it is often
      // named (the rest is clean or unsure: the two chords differ on one string).
      expect(
        out.filter((o) => o.includes('not-heard')),
        out.join(', '),
      ).toEqual([]);
      const amp = out.filter((o) => o.startsWith('amp'));
      expect(
        amp.filter((o) => o.endsWith('like C major 7')).length,
        out.join(', '),
      ).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(families)(
    'Bb5 and Db5 with the open B ringing: the B string, never the low E (%s)',
    (variant) => {
      const out: string[] = [];
      let right = 0;
      let total = 0;
      for (const chord of ['Bb5', 'Db5'] as ChordName[]) {
        for (const input of ['amp', 'mic'] as Input[]) {
          const { x, times } = synthTake({ chord, fault: 'extra', string: 4 }, input, {
            strums: 4,
            seed: 3,
            variant,
          });
          const m = matchStrums(
            detectStrums(x, SR, chord, input === 'mic' ? 'mic' : 'usb-amp'),
            times,
            SR,
          );
          right += m.filter((r) => r?.verdict === 'extra' && r.faultString === 4).length;
          total += m.length;
          out.push(...m.map((r) => `${chord} ${input} ${label(r)}`));
        }
      }
      expect(
        out.filter((o) => o.endsWith('extra s0')),
        out.join(', '),
      ).toEqual([]);
      expect(right / total, out.join(', ')).toBeGreaterThanOrEqual(0.75);
    },
  );
});

// ---------------------------------------------------------------- real recordings

interface ManifestTake {
  file: string;
  chord: string;
  fault: 'clean' | 'missing' | 'extra';
  string?: number | null;
}
interface Manifest {
  input?: { kind?: 'usb-amp' | 'mic'; preset?: string | null };
  takes: ManifestTake[];
}

function manifests(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    if (existsSync(join(d, 'manifest.json'))) out.push(d);
    if (depth > 2) return;
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p, depth + 1);
    }
  };
  walk(dir, 0);
  return out;
}

const FIXTURES = process.env.FRETWORK_FIXTURES_DIR;

describe.skipIf(!FIXTURES)('detection on real recordings (FRETWORK_FIXTURES_DIR)', () => {
  it('meets the plan targets on every recorded folder', () => {
    const folders = manifests(FIXTURES!);
    expect(folders.length, `no manifest.json under ${FIXTURES}`).toBeGreaterThan(0);
    const lines = ['', `Chord detection on real recordings in ${FIXTURES}`, HEADER];
    const totals = new Map<string, Tally>();
    for (const folder of folders) {
      const m = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Manifest;
      const kind = m.input?.kind === 'mic' ? 'mic' : 'usb-amp';
      const preset = m.input?.preset ?? 'unknown preset';
      const key = `${kind} ${preset}`;
      const folderTally = emptyTally();
      for (const take of m.takes) {
        if (!isChordName(take.chord)) continue;
        const wav = readWav(join(folder, take.file));
        const label = {
          chord: take.chord,
          fault: take.fault,
          ...(typeof take.string === 'number' ? { string: take.string } : {}),
        } as const;
        // No strike times in a real take: every reported strum is scored.
        for (const result of detectStrums(wav.samples, wav.sampleRate, take.chord, kind)) {
          const s: StrumScore = {
            label,
            input: 'real',
            result,
            byDesign: faultByDesign(label, kind),
          };
          addScore(folderTally, s);
          addScore(tallyOf(totals, key), s);
        }
      }
      lines.push(row(basename(folder), folderTally));
    }
    for (const [key, t] of totals) lines.push(row(key, t));
    console.log(lines.join('\n'));
    for (const [key, t] of totals) {
      // Drive presets are judged on false "not heard" only: their strums may stay unsure.
      if (!key.includes('drive')) {
        expect(t.cleanRight / Math.max(1, t.cleanTotal), key).toBeGreaterThanOrEqual(TARGET.clean);
        if (t.namedTotal)
          expect(t.namedRight / t.namedTotal, key).toBeGreaterThanOrEqual(TARGET.named);
      }
      if (t.cleanStrums)
        expect(t.falseNotHeard / t.cleanStrums, key).toBeLessThan(TARGET.falseNotHeard);
    }
  }, 600_000);
});
