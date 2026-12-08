import { describe, expect, it } from 'vitest';
import { CHORD_PATH } from '../music/chords';
import {
  STAGES,
  chordLine,
  pathSummary,
  pathView,
  stageOf,
  unlockPair,
  unlockWords,
  withChord,
} from './path';
import { emptyProgress, recordOneMinute, recordSession } from './progress';

const NOW = new Date('2026-12-08T10:00:00Z');

describe('the stages', () => {
  it('cover the chord path once, in order', () => {
    expect(STAGES.flatMap((s) => s.chords)).toEqual([...CHORD_PATH]);
    expect(STAGES.map((s) => s.title)).toEqual([
      'A · D · E',
      'Em · Am · Dm',
      'C · G',
      'Power chords',
    ]);
    expect(stageOf('E')).toBe(0);
    expect(stageOf('Dm')).toBe(1);
    expect(stageOf('G')).toBe(2);
    expect(stageOf('Db5')).toBe(3);
  });

  it('say in plain words what opens each chord', () => {
    expect(unlockPair('A')).toBeNull();
    expect(unlockPair('D')).toBeNull();
    expect(unlockPair('E')).toEqual(['A', 'D']);
    expect(unlockPair('Em')).toEqual(['D', 'E']);
    expect(unlockPair('F5')).toEqual(['C', 'G']);
    expect(unlockPair('Bb5')).toEqual(['C', 'G']);
    expect(unlockPair('Ab5')).toEqual(['F5', 'Bb5']);
    expect(unlockWords('Em')).toBe('30 clean changes a minute between D and E');
  });
});

describe('where the player is', () => {
  it('a new player: Stage 1, here; E opens next from A to D', () => {
    const view = pathView(emptyProgress());
    expect(view.current).toBe(0);
    expect(view.stages.map((s) => s.state)).toEqual(['current', 'locked', 'locked', 'locked']);
    expect(view.stages[1]!.unlock).toBe('30 clean changes a minute between D and E');
    expect(view.next).toEqual({ chord: 'E', pair: ['A', 'D'], best: 0 });
    expect(pathSummary(view)).toBe('Stage 1 of 4 · 0 of 3 chords mastered');
  });

  it('moves on when the path opens the next stage, and counts what is mastered', () => {
    let doc = recordOneMinute(emptyProgress(), 'A', 'D', 60, NOW);
    let view = pathView(doc);
    expect(view.current).toBe(0);
    expect(pathSummary(view)).toBe('Stage 1 of 4 · 2 of 3 chords mastered');
    expect(view.next).toEqual({ chord: 'Em', pair: ['D', 'E'], best: 0 });
    doc = recordOneMinute(doc, 'D', 'E', 34, NOW);
    view = pathView(doc);
    expect(view.current).toBe(1);
    expect(view.stages.map((s) => s.state)).toEqual(['open', 'current', 'locked', 'locked']);
    expect(view.next!.chord).toBe('Am');
    doc = recordOneMinute(doc, 'D', 'E', 60, NOW);
    expect(pathView(doc).stages[0]!.state).toBe('done');
  });

  it('a chord practised from a set does not move "You are here"', () => {
    const doc = recordSession(
      emptyProgress(),
      { counts: { G: { strums: 10, clean: 8 } }, changes: {} },
      NOW,
    );
    const view = pathView(doc);
    expect(view.current).toBe(0);
    expect(view.stages[2]!.state).toBe('open');
  });

  it('puts each song in the stage of its last new chord, ready ones first', () => {
    const doc = recordOneMinute(emptyProgress(), 'A', 'D', 60, NOW);
    const view = pathView(doc);
    const stage1 = view.stages[0]!.songs;
    expect(stage1[0]!.song.title).toBe("Feelin' Alright");
    expect(stage1[0]!.unlocked).toBe(true);
    expect(stage1.map((s) => s.song.id)).toContain('three-little-birds');
    expect(view.stages[1]!.songs.map((s) => s.song.id)).toEqual(
      expect.arrayContaining(['louie-louie', 'sing']),
    );
    expect(view.stages[3]!.songs.map((s) => s.song.id)).toEqual(['smells-like-teen-spirit']);
  });

  it('every chord open: nothing next', () => {
    let doc = emptyProgress();
    const path = [...CHORD_PATH];
    for (let i = 1; i < path.length; i++)
      doc = recordOneMinute(doc, path[i - 1]!, path[i]!, 60, NOW);
    const view = pathView(doc);
    expect(view.next).toBeNull();
    expect(view.current).toBe(3);
    expect(view.stages.every((s) => s.state === 'done')).toBe(true);
  });
});

describe('words and pickers', () => {
  it('one sentence for a tapped chord', () => {
    expect(chordLine({ name: 'A', state: 'mastered', best: 64 })).toBe(
      'Mastered: your best is 64 clean changes a minute.',
    );
    expect(chordLine({ name: 'Em', state: 'locked', best: 0 })).toBe(
      'Locked: it opens at 30 clean changes a minute between D and E.',
    );
    for (const state of ['learning', 'new'] as const)
      expect(chordLine({ name: 'E', state, best: 0 })).not.toMatch(/wrong/i);
  });

  it('a pair always has two different chords: choosing the other one swaps them', () => {
    expect(withChord(['A', 'D'], 0, 'E')).toEqual(['E', 'D']);
    expect(withChord(['A', 'D'], 1, 'E')).toEqual(['A', 'E']);
    expect(withChord(['A', 'D'], 0, 'D')).toEqual(['D', 'A']);
    expect(withChord(['A', 'D'], 1, 'A')).toEqual(['D', 'A']);
  });
});
