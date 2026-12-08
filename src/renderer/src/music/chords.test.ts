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

/**
 * Frets and fingers checked against beginner sources in December 2026 (low E → high E;
 * null = not played, 0 = open; fingers 1 = index … 4 = little). Where teachers differ, this
 * is JustinGuitar's Beginner Course version (the course the players follow):
 * - A 2-1-3: justinguitar.com/guitar-lessons/exploring-the-a-shape-bg-2102 (1-2-3 is the
 *   other common fingering: guitarworld.com/lessons/how-to-play-the-a-chord).
 * - D, E, G, C, Am: guitarworld.com lessons and the JustinGuitar lessons agree.
 * - Em 2-3 (JustinGuitar's regular fingering, Fender); 1-2 is the alternative.
 * - Dm 2-3-1 (JustinGuitar BC-123); 2-4-1 is the alternative.
 * - Fmaj7 3-2-1 (Fender).
 * - Power chords 1-3-4: index on the root, 3rd and 4th fingers on the fifth and octave
 *   (Guitar World, JustinGuitar BG-1201); the 3rd finger flat across two strings is the
 *   alternative.
 */
const VERIFIED_FINGERINGS: Record<
  string,
  { frets: (number | null)[]; fingers: (number | null)[] }
> = {
  A: { frets: [null, 0, 2, 2, 2, 0], fingers: [null, 0, 2, 1, 3, 0] },
  D: { frets: [null, null, 0, 2, 3, 2], fingers: [null, null, 0, 1, 3, 2] },
  E: { frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0] },
  Em: { frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0] },
  Am: { frets: [null, 0, 2, 2, 1, 0], fingers: [null, 0, 2, 3, 1, 0] },
  Dm: { frets: [null, null, 0, 2, 3, 1], fingers: [null, null, 0, 2, 3, 1] },
  C: { frets: [null, 3, 2, 0, 1, 0], fingers: [null, 3, 2, 0, 1, 0] },
  G: { frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3] },
  F5: { frets: [1, 3, 3, null, null, null], fingers: [1, 3, 4, null, null, null] },
  Bb5: { frets: [null, 1, 3, 3, null, null], fingers: [null, 1, 3, 4, null, null] },
  Ab5: { frets: [4, 6, 6, null, null, null], fingers: [1, 3, 4, null, null, null] },
  Db5: { frets: [null, 4, 6, 6, null, null], fingers: [null, 1, 3, 4, null, null] },
  Fmaj7: { frets: [null, null, 3, 2, 1, 0], fingers: [null, null, 3, 2, 1, 0] },
};

describe('verified fingerings', () => {
  it('covers every shape in the library', () => {
    expect(Object.keys(VERIFIED_FINGERINGS).sort()).toEqual(Object.keys(CHORDS).sort());
  });

  it.each(Object.keys(VERIFIED_FINGERINGS))('%s: frets and fingers match the table', (name) => {
    const c = CHORDS[name as keyof typeof CHORDS];
    expect({ frets: c.frets, fingers: c.fingers }).toEqual(VERIFIED_FINGERINGS[name]);
  });

  it('A tips name the finger on each string (2-1-3)', () => {
    expect(CHORDS.A.tips.stringMissed[2]).toMatch(/^Your 2nd finger may not press/);
    expect(CHORDS.A.tips.stringMissed[3]).toMatch(/^Your 1st finger may not press/);
    expect(CHORDS.A.tips.stringMissed[4]).toMatch(/^Your 3rd finger may not press/);
    expect(CHORDS.A.tips.stringMissed[1]).toMatch(/^Your 2nd finger may be touching/);
  });

  it('every tip that names a finger and a fretted string has that finger there', () => {
    for (const c of Object.values(CHORDS)) {
      for (const s of playedStrings(c.frets)) {
        const m = /^Your (\d)\w+ finger may not press hard enough on/.exec(c.tips.stringMissed[s]);
        if (m) expect(c.fingers[s]).toBe(Number(m[1]));
      }
    }
  });
});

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
