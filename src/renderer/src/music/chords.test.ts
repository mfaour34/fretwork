import { Chord, Note } from 'tonal';
import { describe, expect, it } from 'vitest';
import { checkableStrings } from '../audio/dsp/chord-analysis';
import {
  CHORDS,
  CHORD_NAMES,
  CHORD_PATH,
  baseFret,
  defaultMissText,
  playedStrings,
  shapeMidi,
} from './chords';
import { rootAndThird, targetFor } from './targets';

/** The pitch classes a shape sounds. */
function pcs(frets: readonly (number | null)[]): Set<number> {
  return new Set(shapeMidi(frets).flatMap((m) => (m === null ? [] : [m % 12])));
}

function chordPcs(symbol: string): Set<number> {
  const c = Chord.get(symbol);
  expect(c.empty, `tonal knows ${symbol}`).toBe(false);
  return new Set(c.notes.map((n) => Note.chroma(n)));
}

describe('chord library', () => {
  it('has the open chords, then the power-chord stage, in path order', () => {
    expect(CHORD_PATH).toEqual([
      'A',
      'D',
      'E',
      'Em',
      'Am',
      'Dm',
      'C',
      'G',
      'F5',
      'Bb5',
      'Ab5',
      'Db5',
    ]);
    expect(CHORD_NAMES).toHaveLength(12);
  });

  it.each([...CHORD_NAMES])('%s: every shape spells its chord (tonal)', (name) => {
    const c = CHORDS[name];
    expect(pcs(c.frets)).toEqual(chordPcs(c.symbol));
    // Root and third as tonal names them.
    expect(rootAndThird(c.symbol)).toEqual({ root: c.root, third: c.third });
    // The lowest note played is the root (no inversions in the library).
    const lowest = shapeMidi(c.frets).find((m) => m !== null)!;
    expect(lowest % 12).toBe(c.root);
  });

  it.each([...CHORD_NAMES])('%s: the "sounds like" neighbours spell their chords too', (name) => {
    for (const n of CHORDS[name].tips.soundsLike) {
      expect(pcs(n.frets)).toEqual(chordPcs(n.symbol));
      expect(n.frets[n.string]).not.toBe(CHORDS[name].frets[n.string] ?? 'same');
    }
  });

  it.each([...CHORD_NAMES])('%s: fingers match the frets', (name) => {
    const c = CHORDS[name];
    c.frets.forEach((f, s) => {
      if (f === null) expect(c.fingers[s]).toBeNull();
      else if (f === 0) expect(c.fingers[s]).toBe(0);
      else expect(c.fingers[s]).toBeGreaterThanOrEqual(1);
    });
    // One finger per fretted note (no barres in this library).
    const used = c.fingers.filter((f): f is number => !!f);
    expect(new Set(used).size).toBe(used.length);
  });

  it.each([...CHORD_NAMES])('%s: a tip for every played string and for extra strings', (name) => {
    const c = CHORDS[name];
    for (const s of playedStrings(c.frets))
      expect(c.tips.stringMissed[s].length).toBeGreaterThan(10);
    expect(c.tips.extraString.length).toBeGreaterThan(10);
    expect(c.frets[c.usualMiss]).not.toBeNull();
  });

  it('matches the design data and the plan', () => {
    expect(CHORDS.A.frets).toEqual([null, 0, 2, 2, 2, 0]);
    expect(CHORDS.Em.frets).toEqual([0, 2, 2, 0, 0, 0]);
    expect(CHORDS.Em.fingers).toEqual([0, 2, 3, 0, 0, 0]);
    expect(CHORDS.F5.frets).toEqual([1, 3, 3, null, null, null]);
    expect(CHORDS.Bb5.frets).toEqual([null, 1, 3, 3, null, null]);
    expect(CHORDS.Ab5.frets).toEqual([4, 6, 6, null, null, null]);
    expect(CHORDS.Db5.frets).toEqual([null, 4, 6, 6, null, null]);
    expect(CHORDS.F5.kind).toBe('power');
    expect(CHORDS.F5.third).toBeNull();
  });

  it('names strings by thickness in every tip', () => {
    for (const name of CHORD_NAMES) {
      const c = CHORDS[name];
      const texts = [
        ...Object.values(c.tips.stringMissed),
        c.tips.extraString,
        ...c.tips.soundsLike.map((s) => s.fix),
      ];
      for (const t of texts) {
        expect(t).not.toMatch(/\bwrong\b/i);
        if (/\b(high E|low E)\b/.test(t)) expect(t).toMatch(/thickest|thinnest/);
      }
    }
  });

  it('shapes above fret 4 start their box at the lowest fret', () => {
    expect(baseFret(CHORDS.A.frets)).toBe(1);
    expect(baseFret(CHORDS.F5.frets)).toBe(1);
    expect(baseFret(CHORDS.Ab5.frets)).toBe(4);
    expect(baseFret(CHORDS.Db5.frets)).toBe(4);
  });

  it('default tips: a fretted string needs pressing, an open one is touched', () => {
    expect(defaultMissText(CHORDS.C.frets, CHORDS.C.fingers, 1)).toMatch(/3rd finger.*fret 3/);
    expect(defaultMissText(CHORDS.C.frets, CHORDS.C.fingers, 3)).toMatch(
      /2nd finger may be touching/,
    );
    expect(defaultMissText(CHORDS.G.frets, CHORDS.G.fingers, 3)).toMatch(/strum reaches/);
  });

  it('octave strings have no partial of their own (unsure by design), others do', () => {
    // E major: the 3rd thickest (E3), 2nd thinnest (B3) and thinnest (E4) are octaves or
    // twelfths of the thicker strings.
    expect(checkableStrings(CHORDS.E.frets)).toEqual([true, true, false, true, false, false]);
    expect(checkableStrings(CHORDS.F5.frets)).toEqual([true, true, false, false, false, false]);
  });

  it('a drill target lists the neighbours and the set', () => {
    const t = targetFor('A', ['A', 'D', 'E']);
    expect(t.expected.name).toBe('A');
    expect(t.candidates.map((c) => c.name)).toEqual(['A minor', 'D', 'E']);
  });
});
