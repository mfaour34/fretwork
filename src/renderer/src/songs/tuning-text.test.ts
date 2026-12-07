import { describe, expect, it } from 'vitest';
import { capoSentence, tuningHeadline, tuningSentence, uniformShift } from './tuning-text';

describe('tuning sentences (the app has no tuner, so say which strings to change)', () => {
  it('says nothing for standard tuning', () => {
    expect(tuningSentence([40, 45, 50, 55, 59, 64])).toBeUndefined();
    expect(tuningHeadline([40, 45, 50, 55, 59, 64], 0)).toBe('Standard tuning, no capo');
  });

  it('Drop D names the thickest string', () => {
    expect(tuningSentence([38, 45, 50, 55, 59, 64])).toBe(
      'This song needs the thickest string (low E) tuned down to D.',
    );
  });

  it('every string down a half or whole step', () => {
    expect(tuningSentence([39, 44, 49, 54, 58, 63])).toBe(
      'This song needs every string tuned down a half step (one fret).',
    );
    expect(tuningSentence([38, 43, 48, 53, 57, 62])).toBe(
      'This song needs every string tuned down a whole step (two frets).',
    );
  });

  it('Drop C: everything down a whole step and the thickest string further', () => {
    expect(tuningSentence([36, 43, 48, 53, 57, 62])).toBe(
      'This song needs every string tuned down a whole step (two frets), and the thickest string (low E) down to C.',
    );
  });

  it('open tunings list the notes from thickest to thinnest', () => {
    expect(tuningSentence([38, 43, 50, 55, 59, 62])).toBe(
      'This song uses its own tuning. From the thickest string to the thinnest: D G D G B D.',
    );
  });

  it('capo', () => {
    expect(capoSentence(0)).toBeUndefined();
    expect(capoSentence(3)).toBe('Put a capo on fret 3.');
    expect(tuningHeadline([38, 45, 50, 55, 59, 64], 2)).toBe('Different tuning, capo on fret 2');
  });

  it('uniform shift', () => {
    expect(uniformShift([40, 45, 50, 55, 59, 64])).toBe(0);
    expect(uniformShift([39, 44, 49, 54, 58, 63])).toBe(-1);
    expect(uniformShift([38, 45, 50, 55, 59, 64])).toBeNull();
    expect(uniformShift([28, 33, 38, 43])).toBeNull();
  });
});
