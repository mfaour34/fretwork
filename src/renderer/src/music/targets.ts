// What the detection worker listens for: the expected chord's voicing, and the chords it
// may sound like instead (its neighbours from the tips, and the other chords of the set).

import { Chord, Note } from 'tonal';
import type { ChordTarget } from '../audio/dsp/chord-tracker';
import type { ShapeSpec } from '../audio/dsp/chord-analysis';
import { CHORDS, type ChordDef, type ChordName, type Frets, OPEN_STRINGS } from './chords';

/** Root and third pitch classes of a chord symbol, from tonal. */
export function rootAndThird(symbol: string): { root: number; third: number | null } {
  const c = Chord.get(symbol);
  if (c.empty || !c.tonic) throw new Error(`Unknown chord symbol ${symbol}`);
  const root = Note.chroma(c.tonic);
  const i = c.intervals.findIndex((iv) => iv === '3M' || iv === '3m');
  const third = i >= 0 ? Note.chroma(Note.transpose(c.tonic, c.intervals[i]!)) : null;
  if (!Number.isInteger(root)) throw new Error(`No root for ${symbol}`);
  return { root, third };
}

export function specOf(name: string, symbol: string, frets: Frets): ShapeSpec {
  return { name, frets: [...frets], ...rootAndThird(symbol) };
}

export function chordSpec(chord: ChordDef): ShapeSpec {
  return { name: chord.name, frets: [...chord.frets], root: chord.root, third: chord.third };
}

/** The target for one chord of a drill set. */
export function targetFor(name: ChordName, set: readonly ChordName[] = []): ChordTarget {
  const chord = CHORDS[name];
  const candidates: ShapeSpec[] = chord.tips.soundsLike.map((s) =>
    specOf(s.name, s.symbol, s.frets),
  );
  for (const other of set) {
    if (other !== name) candidates.push(chordSpec(CHORDS[other]));
  }
  return { expected: chordSpec(chord), candidates };
}

/** Setup's open-string strum (the weak low E check): E minor 11 voicing, no candidates. */
export const OPEN_STRINGS_TARGET: ChordTarget = {
  expected: { name: 'open strings', frets: [...OPEN_STRINGS], root: 4, third: 7 },
  candidates: [],
};
