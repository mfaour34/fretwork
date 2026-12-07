import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertScore, loadScore, loadTex } from './convert';
import { SIMPLIFIED_MIN_GAP_MS, applyDifficulty, beatTicks } from './transforms';
import type { ConvertedSong, Difficulty } from './types';

function tex(body: string, difficulty: Difficulty, head = ''): ConvertedSong {
  return convertScore(
    loadTex(
      `\\title "T"\n\\tempo 120\n.\n\\track "Guitar"\n\\tuning (E4 B3 G3 D3 A2 E2)\n${head}${body}`,
    ),
    { difficulty },
  );
}

const C = '(0.1 1.2 0.3 2.4 3.5)';
const G = '(3.1 0.2 0.3 0.4 2.5 3.6)';

describe('chords only: one strum per chord', () => {
  it('one chord event per bar, with our library shape', () => {
    const song = tex(
      `:8 ${C} {ch "C"} ${C} ${C} ${C} ${C} ${C} ${C} ${C} | ${G} {ch "G"} r ${G} r r r r r |`,
      'chords',
    );
    expect(song.difficulty).toBe('chords');
    expect(song.events.map((e) => [e.timeMs, e.chordName, e.kind, e.attack])).toEqual([
      [0, 'C', 'chord', true],
      [2000, 'G', 'chord', true],
    ]);
    expect(song.events[0]!.shape).toEqual([null, 3, 2, 0, 1, 0]);
    expect(song.events[1]!.notes.map((n) => n.midi)).toEqual([43, 47, 50, 55, 59, 67]);
    expect(song.events[0]!.durationMs).toBe(2000);
    expect(song.fullEvents).toHaveLength(10); // the full part is kept
  });

  it('a mid-bar change gives two strums; an arpeggio without a known shape uses its own notes', () => {
    const song = tex(':8 0.5 {ch "C"} 2.4 0.3 1.2 2.6 {ch "F#m"} 4.5 4.4 2.3 |', 'chords');
    expect(song.events.map((e) => [e.timeMs, e.chordName])).toEqual([
      [0, 'C'],
      [1000, 'F#m'],
    ]);
    expect(song.events[0]!.shape).toBeDefined();
    expect(song.events[1]!.shape).toBeUndefined();
    expect(song.events[1]!.notes.map((n) => [n.string, n.fret])).toEqual([
      [0, 2],
      [1, 4],
      [2, 4],
      [3, 2],
    ]);
  });

  it('song-only shapes (Fmaj7) get a chord box too', () => {
    const song = tex(':1 (0.1 1.2 2.3 3.4) {ch "Fmaj7"} |', 'chords');
    expect(song.events[0]!.shape).toEqual([null, null, 3, 2, 1, 0]);
  });

  it('bars where the part rests get no strum; bars with no chord keep their first note', () => {
    const song = tex(`:1 ${C} {ch "C"} | r | :4 0.1 1.1 3.1 1.1 |`, 'chords', '');
    // Bar 3 carries "C" from the file, so it strums C; bar 2 rests.
    expect(song.events.map((e) => e.bar)).toEqual([0, 2]);
    const melody = tex(':4 0.1 1.1 3.1 1.1 |', 'chords');
    expect(melody.events).toHaveLength(1);
    expect(melody.events[0]!.notes[0]!.midi).toBe(64);
  });

  it('with Drop D the shape comes from the part, not the standard-tuning library', () => {
    const song = convertScore(
      loadTex(
        '\\title "D"\n.\n\\track "Guitar"\n\\tuning (E4 B3 G3 D3 A2 D2)\n:1 (0.4 0.5 0.6) {ch "D5"} |',
      ),
      { difficulty: 'chords' },
    );
    expect(song.events[0]!.shape).toBeUndefined();
    expect(song.events[0]!.notes.map((n) => n.midi)).toEqual([38, 45, 50]);
  });
});

describe('simplified: the main notes', () => {
  it('keeps on-beat notes, drops off-beat eighths, grace notes and hammer-ons', () => {
    const song = tex(':8 0.1 2.1 3.2 {gr} 3.1 5.1 5.3 {h} 7.3 0.1 0.2 |', 'simplified');
    // Beats at 0, 500, 1000, 1500 ms (120 bpm, quarter notes).
    expect(song.events.map((e) => e.timeMs)).toEqual([0, 500, 1000, 1500]);
    expect(song.events.every((e) => e.attack && !e.grace)).toBe(true);
  });

  it('keeps long notes even off the beat', () => {
    const song = tex(':8 0.1 :4 2.1 3.1 :8 1.1 :4 0.1 |', 'simplified');
    // 0.1 (beat 1), 2.1 (quarter starting on the "and" of 1: long, kept), 3.1 (quarter, off), …
    expect(song.events.map((e) => e.timeMs)).toEqual([0, 250, 750, 1500]);
  });

  it('thins notes closer than the minimum gap at fast tempos', () => {
    const song = convertScore(
      loadTex(
        '\\title "Fast"\n\\tempo 400\n.\n\\track "Guitar"\n\\tuning (E4 B3 G3 D3 A2 E2)\n:4 0.1 1.1 3.1 5.1 | 0.1 1.1 3.1 5.1 |',
      ),
      { difficulty: 'simplified' },
    );
    const t = song.events.map((e) => e.timeMs);
    for (let i = 1; i < t.length; i++)
      expect(t[i]! - t[i - 1]!).toBeGreaterThanOrEqual(SIMPLIFIED_MIN_GAP_MS);
    expect(new Set(song.events.map((e) => e.seq))).toEqual(new Set([0, 1])); // every bar keeps a note
  });

  it('6/8 counts dotted-quarter beats', () => {
    expect(beatTicks({ num: 6, den: 8 })).toBe(1440);
    expect(beatTicks({ num: 4, den: 4 })).toBe(960);
    expect(beatTicks({ num: 2, den: 2 })).toBe(1920);
    expect(beatTicks({ num: 7, den: 8 })).toBe(480);
    const song = tex(':8 0.1 1.1 3.1 0.1 1.1 3.1 |', 'simplified', '\\ts 6 8\n');
    expect(song.events.map((e) => e.timeMs)).toEqual([0, 750]);
  });

  it('is never more than the full part, on a real file', () => {
    const bytes = new Uint8Array(
      readFileSync(
        fileURLToPath(
          new URL('../../../../fixtures/gp/alphatab-test-data/full-song.gp5', import.meta.url),
        ),
      ),
    );
    const full = convertScore(loadScore(bytes), { trackIndex: 3 });
    const simple = applyDifficulty(full, 'simplified');
    const chords = applyDifficulty(simple, 'chords');
    expect(simple.events.length).toBeLessThan(full.events.length);
    expect(simple.events.every((e) => full.fullEvents.includes(e))).toBe(true);
    expect(chords.events.length).toBeLessThanOrEqual(full.bars.length * 2);
    expect(applyDifficulty(chords, 'full').events).toBe(full.fullEvents);
  });
});
