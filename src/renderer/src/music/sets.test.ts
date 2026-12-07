import { describe, expect, it } from 'vitest';
import { READY_SETS, parseSet, setParam } from './sets';

describe('drill sets', () => {
  it('has the ready-made sets from the plan', () => {
    expect(READY_SETS.map((s) => s.chords.join(', '))).toEqual([
      'A, D, E',
      'Am, C, G',
      'G, D, Em, C',
      'F5, Bb5, Ab5, Db5',
    ]);
  });

  it('reads a set from a link: known chords only, no repeats, at most 4', () => {
    expect(parseSet('A,D,E')).toEqual(['A', 'D', 'E']);
    expect(parseSet(' Am , C,X, Am,G,D,E')).toEqual(['Am', 'C', 'G', 'D']);
    expect(parseSet(null)).toEqual([]);
    expect(parseSet(setParam(['Bb5', 'F5']))).toEqual(['Bb5', 'F5']);
  });
});
