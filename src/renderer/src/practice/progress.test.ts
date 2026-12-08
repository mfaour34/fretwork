import { describe, expect, it } from 'vitest';
import type { ChordProgressDoc } from '../../../shared/store-types';
import {
  chordState,
  emptyProgress,
  emptySession,
  sessionDelta,
  sessionIsEmpty,
  isUnlocked,
  masteredChords,
  normaliseProgress,
  pathStates,
  recordOneMinute,
  recordSession,
  songOfTheDay,
  planTitle,
  todaysPlan,
} from './progress';
import { OPEN_PATH, POWER_PATH } from '../music/chords';

const NOW = new Date('2026-12-07T10:00:00Z');

function withPair(
  doc: ChordProgressDoc,
  a: 'A' | 'D' | 'E' | 'Em' | 'G' | 'C' | 'F5' | 'Bb5',
  b: typeof a,
  count: number,
) {
  return recordOneMinute(doc, a, b, count, NOW);
}

describe('chord path unlock rules', () => {
  it('starts with A and D open, everything else locked', () => {
    const doc = emptyProgress();
    expect(pathStates(doc, OPEN_PATH).map((c) => c.state)).toEqual([
      'new',
      'new',
      'locked',
      'locked',
      'locked',
      'locked',
      'locked',
      'locked',
    ]);
    expect(pathStates(doc, POWER_PATH).every((c) => c.state === 'locked')).toBe(true);
  });

  it('the next chord unlocks at 30 changes a minute', () => {
    let doc = withPair(emptyProgress(), 'A', 'D', 29);
    expect(isUnlocked(doc, 'E')).toBe(false);
    doc = withPair(doc, 'A', 'D', 30);
    expect(isUnlocked(doc, 'E')).toBe(true);
    expect(isUnlocked(doc, 'Em')).toBe(false);
    expect(chordState(doc, 'A')).toBe('learning');
    expect(chordState(doc, 'E')).toBe('new');
  });

  it('60 a minute is mastered', () => {
    const doc = withPair(emptyProgress(), 'A', 'D', 60);
    expect(chordState(doc, 'A')).toBe('mastered');
    expect([...masteredChords(doc)].sort()).toEqual(['A', 'D']);
  });

  it('the power-chord stage opens after G, two chords at a time', () => {
    let doc = emptyProgress();
    const path = ['A', 'D', 'E', 'Em', 'Am', 'Dm', 'C', 'G'] as const;
    for (let i = 1; i < path.length; i++)
      doc = recordOneMinute(doc, path[i - 1]!, path[i]!, 31, NOW);
    expect(isUnlocked(doc, 'G')).toBe(true);
    expect(isUnlocked(doc, 'F5')).toBe(true);
    expect(isUnlocked(doc, 'Bb5')).toBe(true);
    expect(isUnlocked(doc, 'Ab5')).toBe(false);
    doc = withPair(doc, 'F5', 'Bb5', 30);
    expect(isUnlocked(doc, 'Ab5')).toBe(true);
    expect(isUnlocked(doc, 'Db5')).toBe(false);
  });

  it('a chord practised from a ready-made set counts as unlocked', () => {
    const doc = recordSession(
      emptyProgress(),
      { counts: { F5: { strums: 4, clean: 2 } }, changes: {} },
      NOW,
    );
    expect(chordState(doc, 'F5')).toBe('learning');
    expect(chordState(doc, 'Bb5')).toBe('locked');
  });
});

describe('recording practice', () => {
  it('keeps a running clean rate and the strum count', () => {
    let doc = recordSession(
      emptyProgress(),
      { counts: { A: { strums: 10, clean: 5 } }, changes: {} },
      NOW,
    );
    expect(doc.chords[0]).toMatchObject({
      name: 'A',
      cleanRate: 0.5,
      strums: 10,
      lastPracticedAt: NOW.toISOString(),
    });
    doc = recordSession(doc, { counts: { A: { strums: 10, clean: 10 } }, changes: {} }, NOW);
    expect(doc.chords[0]!.cleanRate).toBeGreaterThan(0.75);
    expect(doc.chords[0]!.strums).toBe(20);
  });

  it('keeps the best and the last six one-minute counts per pair, both ways round', () => {
    let doc = emptyProgress();
    for (const n of [22, 26, 31, 33, 38, 41, 35]) doc = withPair(doc, 'A', 'D', n);
    doc = withPair(doc, 'D' as 'A', 'A' as 'D', 20);
    expect(doc.pairs).toHaveLength(1);
    expect(doc.pairs![0]).toMatchObject({ best: 41, tries: [31, 33, 38, 41, 35, 20] });
    expect(doc.chords.find((c) => c.name === 'D')!.bestPerMinute).toBe(41);
  });

  it('averages change times per pair', () => {
    const doc = recordSession(
      emptyProgress(),
      { counts: {}, changes: { 'A|D': [1000, 2000] } },
      NOW,
    );
    expect(doc.pairs![0]).toMatchObject({ a: 'A', b: 'D', changeMs: 1500 });
  });

  it('reads documents written before M3', () => {
    const doc = normaliseProgress({
      schemaVersion: 1,
      chords: [
        { name: 'A', bestPerMinute: 3, cleanRate: 0, state: 'new' },
        { name: 'X', bestPerMinute: 0, cleanRate: 0, state: 'new' },
      ],
    });
    expect(doc.pairs).toEqual([]);
    expect(doc.chords.map((c) => c.name)).toEqual(['A']);
  });
});

describe('saving as the drill goes', () => {
  it('writes only what was added since the last save', () => {
    const first = { counts: { A: { strums: 3, clean: 2 } }, changes: { 'A|D': [900] } };
    const later = {
      counts: { A: { strums: 5, clean: 3 }, D: { strums: 1, clean: 1 } },
      changes: { 'A|D': [900, 1200] },
    };
    expect(sessionDelta(first, emptySession())).toEqual(first);
    expect(sessionDelta(later, first)).toEqual({
      counts: { A: { strums: 2, clean: 1 }, D: { strums: 1, clean: 1 } },
      changes: { 'A|D': [1200] },
    });
    expect(sessionIsEmpty(sessionDelta(later, later))).toBe(true);
    // Saving in two steps gives the same totals as one.
    const twice = recordSession(
      recordSession(emptyProgress(), first, NOW),
      sessionDelta(later, first),
      NOW,
    );
    expect(twice.chords.find((c) => c.name === 'A')!.strums).toBe(5);
  });
});

describe("today's plan", () => {
  it('a new player: A to D, and a song to aim for', () => {
    const plan = todaysPlan(emptyProgress());
    expect(plan.pair).toEqual(['A', 'D']);
    expect(plan.set).toEqual(['A', 'D']);
    expect(plan.title).toBe('A to D');
    expect(plan.reason).toBe('A to D is the first change to learn.');
    expect(plan.song).not.toBeNull();
    expect(plan.song!.unlocked).toBe(false);
  });

  it('the weakest chord, then the slowest pair', () => {
    let doc = withPair(emptyProgress(), 'A', 'D', 31);
    doc = withPair(doc, 'D', 'E', 25);
    doc = recordSession(
      doc,
      {
        counts: {
          A: { strums: 20, clean: 18 },
          D: { strums: 20, clean: 16 },
          E: { strums: 20, clean: 6 },
        },
        changes: { 'A|D': [900], 'D|E': [2500] },
      },
      NOW,
    );
    const plan = todaysPlan(doc);
    expect(plan.weakest).toBe('E');
    expect(plan.pair).toEqual(['D', 'E']);
    expect(plan.title).toBe('D to E');
    expect(plan.reason).toBe('D to E is your slowest change.');
    doc = recordSession(doc, { counts: { A: { strums: 30, clean: 0 } }, changes: {} }, NOW);
    expect(todaysPlan(doc).title).toBe('A, then D to E');
    expect(todaysPlan(doc).reason).toBe(
      'A rings clean least often, and D to E is your slowest change.',
    );
  });

  it('offers a song the player can play once its chords are mastered', () => {
    let doc = withPair(emptyProgress(), 'A', 'D', 60);
    doc = withPair(doc, 'D', 'E', 60);
    const plan = todaysPlan(doc);
    expect(plan.song!.unlocked).toBe(true);
    expect(plan.song!.song.chords.every((c) => ['A', 'D', 'E'].includes(c))).toBe(true);
  });

  it('a different song on different days, never one played lately or completed (validation round 2)', () => {
    // A, D and E mastered: feelin-alright, three-little-birds, wild-thing, hound-dog.
    let doc = withPair(emptyProgress(), 'A', 'D', 60);
    doc = withPair(doc, 'D', 'E', 60);
    const days = [0, 1, 2, 3].map((d) => new Date(NOW.getTime() + d * 86_400_000));
    const picks = new Set(days.map((d) => todaysPlan(doc, d).song!.song.id));
    expect(picks.size).toBeGreaterThan(1);
    const first = todaysPlan(doc, NOW).song!.song.id;
    const played: ChordProgressDoc = {
      ...doc,
      songs: [{ id: first, lastPlayedAt: new Date(NOW.getTime() - 86_400_000).toISOString() }],
    };
    expect(todaysPlan(played, NOW).song!.song.id).not.toBe(first);
    const completed: ChordProgressDoc = {
      ...doc,
      songs: [{ id: first, lastPlayedAt: '2026-01-01T10:00:00Z', completed: true }],
    };
    for (const d of days) expect(todaysPlan(completed, d).song!.song.id).not.toBe(first);
  });

  it('prefers songs with the chords practised today', () => {
    let doc = withPair(emptyProgress(), 'A', 'D', 60);
    doc = withPair(doc, 'D', 'E', 60);
    doc = withPair(doc, 'E', 'Em', 60);
    // Only Louie Louie uses Em; practising Em today makes it the song.
    doc = recordSession(doc, { counts: { Em: { strums: 10, clean: 8 } }, changes: {} }, NOW);
    doc = {
      ...doc,
      chords: doc.chords.map((c) =>
        c.name === 'Em' ? c : { ...c, lastPracticedAt: '2026-12-01T10:00:00Z' },
      ),
    };
    for (const d of [0, 1, 2]) {
      expect(songOfTheDay(doc, [], new Date(NOW.getTime() + d * 3_600_000))!.song.id).toBe(
        'louie-louie',
      );
    }
  });
});

describe('the "D to D" plan (December 2026)', () => {
  // One-chord drills (a chord tapped on the path) used to save a D|D "pair" with a slow
  // change time, and today's plan then picked it: "D to D".
  const broken: ChordProgressDoc = {
    schemaVersion: 1,
    chords: [
      { name: 'A', bestPerMinute: 0, cleanRate: 0.9, state: 'learning', strums: 40 },
      { name: 'D', bestPerMinute: 0, cleanRate: 0.5, state: 'learning', strums: 40 },
    ],
    pairs: [
      { a: 'D', b: 'D', best: 0, tries: [], changeMs: 4200 },
      { a: 'A', b: 'A', best: 0, tries: [], changeMs: 3000 },
    ],
  };

  it('today’s plan never pairs a chord with itself, even from an old file', () => {
    const plan = todaysPlan(broken, NOW);
    expect(plan.pair[0]).not.toBe(plan.pair[1]);
    expect(plan.pair).toEqual(['A', 'D']);
    expect(plan.title).toBe('A to D');
    expect(plan.reason).toBe('A to D is the first change to learn.');
  });

  it('reading the file drops the one-chord "pairs"', () => {
    expect(normaliseProgress(broken).pairs).toEqual([]);
  });

  it('saving never writes one: drill sessions and one-minute counts', () => {
    let doc = recordSession(emptyProgress(), { counts: {}, changes: { 'D|D': [3000] } }, NOW);
    expect(doc.pairs).toEqual([]);
    doc = recordOneMinute(doc, 'D', 'D', 12, NOW);
    expect(doc).toEqual(recordSession(emptyProgress(), emptySession(), NOW));
  });

  it('a plan of one chord says "Practise D"', () => {
    expect(planTitle(['D'], ['D', 'D'])).toBe('Practise D');
    expect(planTitle(['A', 'D'], ['A', 'D'])).toBe('A to D');
    expect(planTitle(['E', 'A', 'D'], ['A', 'D'])).toBe('E, then A to D');
  });
});
