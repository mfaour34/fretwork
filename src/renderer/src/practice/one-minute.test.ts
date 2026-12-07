import { describe, expect, it } from 'vitest';
import type { ChordName } from '../music/chords';
import type { StrumLikeResult } from './drill';
import {
  initialOneMinute,
  nextChord,
  oneMinuteReducer,
  timeLeft,
  type OneMinuteState,
} from './one-minute';

function strum(chord: ChordName, verdict: StrumLikeResult['verdict'] = 'clean'): StrumLikeResult {
  return {
    chord,
    verdict,
    faultString: null,
    soundsLike: null,
    driven: false,
    strings: [],
    pitch: null,
  };
}

const go = (s: OneMinuteState, ...a: Parameters<typeof oneMinuteReducer>[1][]) =>
  a.reduce(oneMinuteReducer, s);

describe('one-minute changes', () => {
  it('counts each clean change to the other chord, not the first chord', () => {
    let s = go(initialOneMinute(['A', 'D']), { type: 'start', time: 0 });
    s = go(s, { type: 'strum', result: strum('A'), time: 1 });
    expect(s.count).toBe(0);
    expect(nextChord(s)).toBe('D');
    s = go(
      s,
      { type: 'strum', result: strum('D', 'not-heard'), time: 2 },
      { type: 'strum', result: strum('D'), time: 3 },
      { type: 'strum', result: strum('A'), time: 4 },
    );
    expect(s.count).toBe(2);
    expect(nextChord(s)).toBe('D');
  });

  it('− and + fix the count, never below zero', () => {
    let s = go(
      initialOneMinute(['A', 'D']),
      { type: 'adjust', by: -1 },
      { type: 'adjust', by: 1 },
      { type: 'adjust', by: 1 },
    );
    expect(s.count).toBe(2);
    s = go(s, { type: 'adjust', by: -1 }, { type: 'adjust', by: -1 }, { type: 'adjust', by: -1 });
    expect(s.count).toBe(0);
  });

  it('a minute, with pauses, then finished; strums after the end are ignored', () => {
    let s = go(
      initialOneMinute(['A', 'D']),
      { type: 'start', time: 100 },
      { type: 'tick', time: 120 },
    );
    expect(timeLeft(s)).toBe('0:40 left');
    s = go(s, { type: 'pause', time: 130 }, { type: 'tick', time: 200 });
    expect(s.elapsed).toBe(30);
    s = go(s, { type: 'start', time: 300 }, { type: 'tick', time: 329 });
    expect(s.phase).toBe('running');
    s = go(s, { type: 'tick', time: 330 });
    expect(s.phase).toBe('finished');
    expect(timeLeft(s)).toBe('0:00 left');
    const after = go(s, { type: 'strum', result: strum('A'), time: 331 });
    expect(after).toEqual(s);
  });

  it('a missed strum of the next chord is counted back when the other chord rings (validation round 1)', () => {
    const like = (expected: ChordName, heard: ChordName): StrumLikeResult => ({
      ...strum(expected, 'sounds-like'),
      soundsLike: heard,
    });
    let s = go(
      initialOneMinute(['A', 'D']),
      { type: 'start', time: 0 },
      { type: 'strum', result: strum('A'), time: 1 },
    );
    // D was played (an onset) but got no result at all; then A rings while D is expected.
    s = go(
      s,
      { type: 'onset', time: 1 },
      { type: 'onset', time: 2 },
      { type: 'onset', time: 3 },
      { type: 'strum', result: like('D', 'A'), time: 3 },
    );
    expect(s.count).toBe(2);
    expect(nextChord(s)).toBe('D');
    s = go(
      s,
      { type: 'strum', result: strum('D'), time: 4 },
      { type: 'strum', result: strum('A'), time: 5 },
    );
    expect(s.count).toBe(4);
  });

  it('no resync for a quick re-strum of the same chord, or after an unclean try', () => {
    const like = { ...strum('D', 'sounds-like'), soundsLike: 'A' };
    let s = go(
      initialOneMinute(['A', 'D']),
      { type: 'start', time: 0 },
      { type: 'strum', result: strum('A'), time: 1 },
    );
    s = go(s, { type: 'strum', result: like, time: 1.5 });
    expect(s.count).toBe(0);
    s = go(
      s,
      { type: 'strum', result: strum('D', 'not-heard'), time: 3 },
      { type: 'strum', result: like, time: 4 },
    );
    expect(s.count).toBe(0);
    expect(go(s, { type: 'strum', result: { ...strum('D'), single: true }, time: 5 }).count).toBe(
      0,
    );
  });

  it('no resync without a strum in between that got no result (validation round 2)', () => {
    const like = { ...strum('D', 'sounds-like'), soundsLike: 'A' };
    let s = go(
      initialOneMinute(['A', 'D']),
      { type: 'start', time: 0 },
      { type: 'onset', time: 1 },
      { type: 'strum', result: strum('A'), time: 1 },
    );
    // A again, twice: re-strums of A, not a missed D.
    s = go(
      s,
      { type: 'onset', time: 2.5 },
      { type: 'strum', result: like, time: 2.5 },
      { type: 'onset', time: 4 },
      { type: 'strum', result: like, time: 4 },
    );
    expect(s.count).toBe(0);
    expect(nextChord(s)).toBe('D');
    // An unclean D, then A: still no catch-up.
    s = go(
      s,
      { type: 'onset', time: 5 },
      { type: 'strum', result: strum('D', 'not-heard'), time: 5 },
      { type: 'onset', time: 6.5 },
      { type: 'strum', result: like, time: 6.5 },
    );
    expect(s.count).toBe(0);
    s = go(s, { type: 'onset', time: 8 }, { type: 'strum', result: strum('D'), time: 8 });
    expect(s.count).toBe(1);
  });

  it('strums before the start set the first chord without counting', () => {
    let s = go(initialOneMinute(['G', 'C']), { type: 'strum', result: strum('G'), time: 1 });
    expect(s.count).toBe(0);
    s = go(s, { type: 'start', time: 2 }, { type: 'strum', result: strum('C'), time: 3 });
    expect(s.count).toBe(1);
  });
});
