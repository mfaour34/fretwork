// Test helper: the synthetic part of the chord detection harness, one input per test file
// (so the two run in parallel). See chord-detect.*.test.ts.

import { afterAll, describe, expect, it } from 'vitest';
import { CHORD_NAMES } from '../renderer/src/music/chords';
import {
  type Fault,
  type StrumScore,
  type Tally,
  addScore,
  describe as describeScore,
  detectStrums,
  emptyTally,
  faultByDesign,
  labelsFor,
  matchStrums,
  pct,
  synthTake,
} from './chord-harness';

export const SR = 48000;
/** The plan's targets (M0 spike 4, M3 exit). */
export const TARGET = { clean: 0.9, named: 0.8, falseNotHeard: 1 / 20 };
const SEEDS = [1, 2];

export function tallyOf(map: Map<string, Tally>, key: string): Tally {
  let t = map.get(key);
  if (!t) {
    t = emptyTally();
    map.set(key, t);
  }
  return t;
}

function right(s: StrumScore): boolean {
  const r = s.result;
  if (!r) return false;
  if ((r.verdict === 'clean') !== (s.label.fault === 'clean')) return false;
  if (s.label.fault === 'missing')
    return r.verdict === 'not-heard' && r.faultString === s.label.string;
  // An extra string must be named (validation round 1: "C major 7" for C with the low E
  // ringing counted as right before); another chord must be named too.
  if (s.label.fault === 'extra') return r.verdict === 'extra' && r.faultString === s.label.string;
  if (s.label.fault === 'wrong')
    return r.verdict === 'sounds-like' && r.soundsLike === s.label.playedName;
  return true;
}

export function row(name: string, t: Tally): string {
  return `| ${name.padEnd(12)} | ${pct(t.cleanRight, t.cleanTotal)} (${t.cleanTotal}) | ${pct(t.namedRight, t.namedTotal)} (${t.namedTotal}) | ${t.falseNotHeard}/${t.cleanStrums} | ${t.byDesign} | ${t.unsure} | ${t.missed} |`;
}

export const HEADER =
  '| takes | clean vs not clean | named the missing string | false "not heard" | missing, by design | unsure | no result |\n|---|---|---|---|---|---|---|';

/** Every chord × (clean, each string missing, each extra string, the neighbour) on one input. */
export function syntheticSuite(input: 'amp' | 'mic'): void {
  const all = emptyTally();
  const byChord = new Map<string, Tally>();
  const byFault = new Map<string, Tally>();
  const failures: string[] = [];
  const kind = input === 'mic' ? 'mic' : 'usb-amp';

  describe(`chord detection on synthetic ${input} takes`, () => {
    it.each([...CHORD_NAMES])(
      '%s: clean, each string missing, extra strings, neighbour',
      (chord) => {
        for (const label of labelsFor(chord)) {
          for (const seed of SEEDS) {
            const { x, times } = synthTake(label, input, { strums: 3, seed });
            const results = detectStrums(x, SR, chord, kind);
            for (const result of matchStrums(results, times, SR)) {
              const s: StrumScore = { label, input, result, byDesign: faultByDesign(label, kind) };
              addScore(all, s);
              addScore(tallyOf(byChord, chord), s);
              addScore(tallyOf(byFault, label.fault), s);
              if (!s.byDesign && !right(s)) failures.push(describeScore(s));
            }
          }
        }
      },
    );

    it("meets the plan's targets", () => {
      expect(all.cleanRight / all.cleanTotal).toBeGreaterThanOrEqual(TARGET.clean);
      expect(all.namedRight / all.namedTotal).toBeGreaterThanOrEqual(TARGET.named);
      expect(all.falseNotHeard / all.cleanStrums).toBeLessThan(TARGET.falseNotHeard);
      expect(all.missed / all.total).toBeLessThan(0.05);
    });
  });

  afterAll(() => {
    const lines = ['', `Chord detection, synthetic ${input} takes`, HEADER, row('all', all)];
    for (const f of ['clean', 'missing', 'extra', 'wrong'] as Fault[]) {
      const t = byFault.get(f);
      if (t) lines.push(row(f, t));
    }
    for (const c of CHORD_NAMES) {
      const t = byChord.get(c);
      if (t) lines.push(row(c, t));
    }
    if (failures.length) lines.push('', 'Wrong calls:', ...failures.slice(0, 40));
    console.log(lines.join('\n'));
  });
}
