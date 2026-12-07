import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { CHORDS, isChordName } from './chords';
import { LESSONS, SONGS, songsForPlayer } from './songs';

function lessonTex(id: string): string {
  return readFileSync(fileURLToPath(new URL(`./lessons/${id}.atex`, import.meta.url)), 'utf8');
}

function parse(tex: string) {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return importer.readScore();
}

describe('songs you can play now', () => {
  it('every song is tagged with chords from the library', () => {
    for (const s of SONGS) {
      expect(s.chords.length).toBeGreaterThan(0);
      for (const c of s.chords) expect(isChordName(c), `${s.title}: ${c}`).toBe(true);
      // Song-only shapes are in the library (for the chord box) but not on the path.
      for (const c of s.newChords ?? []) {
        expect(CHORDS[c], `${s.title}: ${c}`).toBeDefined();
        expect(isChordName(c)).toBe(false);
      }
    }
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(SONGS.length);
  });

  it('stay locked until every chord is mastered, unlocked first', () => {
    const none = songsForPlayer(new Set());
    expect(none.every((s) => !s.unlocked)).toBe(true);
    const ade = songsForPlayer(new Set(['A', 'D', 'E']));
    const unlocked = ade.filter((s) => s.unlocked).map((s) => s.song.id);
    // Fewest chords first, then the earliest stage on the path.
    expect(unlocked).toEqual(['feelin-alright', 'three-little-birds', 'wild-thing', 'hound-dog']);
    expect(ade.slice(0, 4).every((s) => s.unlocked)).toBe(true);
    const louie = ade.find((s) => s.song.id === 'louie-louie')!;
    expect(louie.needs).toEqual(['Em']);
  });
});

describe('the first song for a new player', () => {
  it('is an A-D song, not a C-G one (validation round 1)', () => {
    const first = songsForPlayer(new Set())[0]!;
    expect(first.song.id).toBe('feelin-alright');
    const withAD = songsForPlayer(new Set(['A', 'D']))[0]!;
    expect(withAD).toMatchObject({ unlocked: true, song: { id: 'feelin-alright' } });
  });
});

describe('bundled lessons (alphaTex, parsed by alphaTab 1.9)', () => {
  it.each(LESSONS.map((l) => l.id))('%s parses, in standard tuning, with chord tags', (id) => {
    const score = parse(lessonTex(id));
    const lesson = LESSONS.find((l) => l.id === id)!;
    expect(score.title).toBe(lesson.title);
    expect(score.tracks).toHaveLength(1);
    const staff = score.tracks[0]!.staves[0]!;
    expect(staff.tuning).toEqual([64, 59, 55, 50, 45, 40]);
    // Every bar is full (4/4, 3/4 or 6/8) and the chord tags are exactly the song's chords
    // (plus its song-only shapes, such as the easy F).
    const tagged = new Set<string>();
    for (const bar of staff.bars) {
      const beats = bar.voices[0]!.beats;
      const quarters = beats.reduce((sum, b) => sum + (4 / b.duration) * (b.dots ? 1.5 : 1), 0);
      const { timeSignatureNumerator: num, timeSignatureDenominator: den } = bar.masterBar;
      expect(quarters, `bar ${bar.index}`).toBeCloseTo((num * 4) / den, 5);
      for (const b of beats) if (b.chord) tagged.add(b.chord.name);
    }
    expect([...tagged].sort()).toEqual([...lesson.chords, ...(lesson.newChords ?? [])].sort());
    // The strummed chords use the library's shapes.
    for (const bar of staff.bars) {
      for (const b of bar.voices[0]!.beats) {
        if (b.notes.length < 3 || !b.chord) continue;
        const name = b.chord.name as keyof typeof CHORDS;
        const expected = CHORDS[name].frets
          .map((f, s) => (f === null ? null : [40, 45, 50, 55, 59, 64][s]! + f))
          .filter((m): m is number => m !== null)
          .sort((a, c) => a - c);
        expect(b.notes.map((n) => n.realValue).sort((a, c) => a - c)).toEqual(expected);
      }
    }
  });
});
