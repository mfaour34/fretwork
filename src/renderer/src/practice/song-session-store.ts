// The last song practice, handed from the Play screen to the Results screen (in memory:
// it is shown once, right after "Done"; the scores themselves are saved in the progress
// file).

import type { SongSession } from './song-results';

let last: SongSession | null = null;

export function setLastSession(s: SongSession): void {
  last = s;
}

export function lastSession(songId?: string | null): SongSession | null {
  if (!last || !songId) return null;
  return last.songId === songId ? last : null;
}
