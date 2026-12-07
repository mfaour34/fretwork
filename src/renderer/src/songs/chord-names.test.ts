import { describe, expect, it } from 'vitest';
import {
  chordNameFor,
  inferChord,
  libraryChord,
  normaliseChordName,
  parseChordName,
} from './chord-names';

/** Weights for the given MIDI notes (1 each); the lowest is the bass. */
function profile(...midi: number[]): { weights: number[]; bass: number } {
  const weights = new Array<number>(12).fill(0);
  for (const m of midi) weights[m % 12] = (weights[m % 12] ?? 0) + 1;
  return { weights, bass: Math.min(...midi) % 12 };
}

describe('chord names from files', () => {
  it('reads the usual spellings', () => {
    expect(parseChordName('Am')).toEqual({ root: 9, suffix: 'm', bass: null });
    expect(parseChordName('A min')).toEqual({ root: 9, suffix: 'm', bass: null });
    expect(parseChordName('C/G')).toEqual({ root: 0, suffix: '', bass: 7 });
    expect(parseChordName('Bbmaj7')).toEqual({ root: 10, suffix: 'maj7', bass: null });
    expect(parseChordName('F#m7')).toEqual({ root: 6, suffix: 'm7', bass: null });
    expect(parseChordName('Dsus4')).toEqual({ root: 2, suffix: 'sus4', bass: null });
    expect(parseChordName('N.C.')).toBeNull();
    expect(parseChordName('')).toBeNull();
  });

  it('one spelling per chord', () => {
    expect(normaliseChordName('A#')).toBe('Bb');
    expect(normaliseChordName('Dbm')).toBe('C#m');
    expect(normaliseChordName('G#5')).toBe('Ab5');
    expect(normaliseChordName('C/G')).toBe('C/G');
    expect(chordNameFor(6, '')).toBe('F#');
  });

  it('finds our library shapes, whatever the spelling', () => {
    expect(libraryChord('Am')?.frets).toEqual([null, 0, 2, 2, 1, 0]);
    expect(libraryChord('A min')?.name).toBe('Am');
    expect(libraryChord('C/G')?.name).toBe('C');
    expect(libraryChord('G#5')?.name).toBe('Ab5');
    expect(libraryChord('A#5')?.name).toBe('Bb5');
    expect(libraryChord('F#m')).toBeUndefined();
    expect(libraryChord(undefined)).toBeUndefined();
  });

  it('includes song-only shapes such as Fmaj7 (Greensleeves, House of the Rising Sun)', () => {
    expect(libraryChord('Fmaj7')?.frets).toEqual([null, null, 3, 2, 1, 0]);
    expect(libraryChord('FM7')?.name).toBe('Fmaj7');
  });
});

describe('guessing a chord from the notes', () => {
  it('names full chords', () => {
    expect(inferChord(profile(45, 52, 57, 60, 64))).toBe('Am'); // open Am
    expect(inferChord(profile(48, 52, 55, 60, 64))).toBe('C');
    expect(inferChord(profile(43, 47, 50, 55, 59, 67))).toBe('G');
    expect(inferChord(profile(40, 47, 52, 56, 59, 62))).toBe('E7');
  });

  it('names power chords (root and fifth only)', () => {
    expect(inferChord(profile(41, 48, 53))).toBe('F5');
    expect(inferChord(profile(46, 53, 58))).toBe('Bb5');
  });

  it('gives no name when the notes do not spell a chord', () => {
    expect(inferChord(profile(64, 64, 65, 67))).toBeUndefined(); // E E F G melody
    expect(inferChord(profile(60, 64))).toBeUndefined(); // a third, no fifth
    expect(inferChord({ weights: new Array<number>(12).fill(0), bass: null })).toBeUndefined();
  });
});
