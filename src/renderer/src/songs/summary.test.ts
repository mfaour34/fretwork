import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertScore, loadScore, loadTex } from './convert';
import { backingSentence, listJoin, songFacts } from './summary';

const fixture = (path: string): string =>
  fileURLToPath(new URL(`../../../../fixtures/gp/${path}`, import.meta.url));

describe('song summary lines', () => {
  it('joins lists in plain English', () => {
    expect(listJoin([])).toBe('');
    expect(listJoin(['Am'])).toBe('Am');
    expect(listJoin(['Am', 'C', 'D', 'F', 'E'])).toBe('Am, C, D, F and E');
  });

  it('standard tuning: a calm check line with the chords', () => {
    const lesson = readFileSync(
      fileURLToPath(new URL('../music/lessons/ode-to-joy.atex', import.meta.url)),
      'utf8',
    );
    const facts = songFacts(convertScore(loadTex(lesson)));
    expect(facts).toEqual({
      title: 'Standard tuning, no capo',
      text: '4/4 time, 80 beats a minute. Chords: C and G.',
      attention: false,
    });
  });

  it('capo and Drop D: the player is told what to change', () => {
    const facts = songFacts(
      convertScore(loadTex(readFileSync(fixture('own/capo-dropd.atex'), 'utf8'))),
    );
    expect(facts.attention).toBe(true);
    expect(facts.title).toBe('Different tuning, capo on fret 2');
    expect(facts.text).toContain('This song needs the thickest string (low E) tuned down to D.');
    expect(facts.text).toContain('Put a capo on fret 2.');
  });

  it('names the backing parts', () => {
    const song = convertScore(
      loadScore(new Uint8Array(readFileSync(fixture('alphatab-test-data/full-song.gp5')))),
    );
    expect(backingSentence(song.tracks, song.trackIndex)).toBe(
      'The other parts play along as your backing band.',
    );
    const two = [
      { index: 0, name: 'Guitar', isGuitar: true, hasNotes: true, strings: 6 },
      { index: 1, name: 'bass', isGuitar: false, hasNotes: true, strings: 4 },
      { index: 2, name: 'drums', isGuitar: false, hasNotes: true, strings: 0 },
    ];
    expect(backingSentence(two, 0)).toBe('Bass and drums play along as your backing band.');
    expect(backingSentence(two.slice(0, 2), 0)).toBe('Bass plays along as your backing band.');
    expect(backingSentence(two.slice(0, 1), 0)).toBeUndefined();
  });
});
