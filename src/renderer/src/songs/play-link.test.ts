import { describe, expect, it } from 'vitest';
import { importSongHref, isSongId, parsePlayLink, playHref } from './play-link';

describe('play links', () => {
  it('round-trips song, track and level', () => {
    const href = playHref({
      songId: 'imp-abc123-0011aabb',
      trackIndex: 2,
      difficulty: 'simplified',
    });
    expect(href).toBe('#/play?song=imp-abc123-0011aabb&track=2&level=simplified');
    expect(parsePlayLink(href)).toEqual({
      songId: 'imp-abc123-0011aabb',
      trackIndex: 2,
      difficulty: 'simplified',
    });
  });

  it('reads the Chords page lesson links', () => {
    expect(parsePlayLink('#/play?lesson=ode-to-joy')).toEqual({ songId: 'ode-to-joy' });
  });

  it('ignores bad values', () => {
    expect(parsePlayLink('#/play')).toBeNull();
    expect(parsePlayLink('#/play?song=../x')).toBeNull();
    expect(parsePlayLink('#/play?song=ode-to-joy&track=-1&level=hard')).toEqual({
      songId: 'ode-to-joy',
    });
    expect(isSongId('Ode To Joy')).toBe(false);
  });

  it('import summary link', () => {
    expect(importSongHref('when-the-saints')).toBe('#/import?song=when-the-saints');
  });
});
