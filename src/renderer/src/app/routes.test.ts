import { describe, expect, it } from 'vitest';
import { SCREEN_IDS, hrefFor, navSection, screenFromHash } from './routes';

describe('routes', () => {
  it('has the 8 screens from the plan, plus the hidden test-takes screen', () => {
    expect(SCREEN_IDS).toHaveLength(9);
    expect(SCREEN_IDS).toContain('record-takes');
  });

  it('reads the screen from the hash', () => {
    expect(screenFromHash('#/chords')).toBe('chords');
    expect(screenFromHash('#/chord-drill')).toBe('chord-drill');
    expect(screenFromHash('#/play?bar=3')).toBe('play');
  });

  it('falls back to Home for an empty or unknown hash', () => {
    expect(screenFromHash('')).toBe('home');
    expect(screenFromHash('#/')).toBe('home');
    expect(screenFromHash('#/tuner')).toBe('home');
  });

  it('round-trips every screen through its href', () => {
    for (const id of SCREEN_IDS) expect(screenFromHash(hrefFor(id))).toBe(id);
  });

  it('maps sub-screens to their navigation entry', () => {
    expect(navSection('one-minute')).toBe('chords');
    expect(navSection('play')).toBe('import');
    expect(navSection('results')).toBe('results');
  });
});
