import { describe, expect, it } from 'vitest';
import { LESSON_TEX } from '../music/lessons';
import { convertScore, loadTex } from '../songs/convert';
import { emptyProgress } from './progress';
import { type StepResult, stepsOf } from './song-practice';
import type { SongSession } from './song-results';
import {
  NO_SONG_SAVE,
  type SongSaveMark,
  nextSongSave,
  recordSongSave,
  somethingPlayed,
} from './song-save';

const song = convertScore(loadTex(LESSON_TEX['ode-to-joy']!), {
  id: 'ode-to-joy',
  source: 'bundled',
});
const steps = stepsOf(song, { from: 0, to: 1 });

function session(results: StepResult[], completed = false): SongSession {
  return {
    songId: song.id,
    title: song.title,
    mode: 'wait',
    speed: 0.7,
    range: { from: 0, to: 1 },
    trackIndex: song.trackIndex,
    difficulty: song.difficulty,
    steps,
    passes: [results],
    barChords: {},
    minutes: 1,
    completed,
  };
}

const pending = (): StepResult[] => steps.map(() => ({ outcome: 'pending', tries: 0 }));
function played(n: number, outcome: StepResult['outcome'] = 'first'): StepResult[] {
  return pending().map((r, i) => (i < n ? { outcome, tries: 0 } : r));
}

/** Saves the way the Play screen does: only when nextSongSave says so. */
function saveAll(sessions: SongSession[], doc = emptyProgress()) {
  let mark: SongSaveMark = NO_SONG_SAVE;
  let writes = 0;
  for (const s of sessions) {
    const next = nextSongSave(s, mark);
    if (!next) continue;
    mark = next.mark;
    doc = recordSongSave(doc, next.play, next.again);
    writes++;
  }
  return { doc, writes };
}

describe('saving a song practice as it goes (M4 carry-over)', () => {
  it('nothing played: nothing saved', () => {
    expect(somethingPlayed([pending()])).toBe(false);
    expect(nextSongSave(session(pending()), NO_SONG_SAVE)).toBeNull();
  });

  it('saves after each change, counting the practice once', () => {
    const { doc, writes } = saveAll([
      session(played(1)),
      session(played(2, 'first')), // still 100%: nothing new to write
      session(played(2, 'first')),
      session(
        played(3).map((r, i) => (i === 2 ? { outcome: 'retried', tries: 1 } : r)),
        false,
      ),
      session(played(steps.length), true),
    ]);
    expect(writes).toBe(3); // 100%, then 67% (a retry), then 100% to the end
    const entry = doc.songs!.find((s) => s.id === song.id)!;
    expect(entry.plays).toBe(1);
    expect(entry.completed).toBe(true);
    expect(entry.lastScore).toBe(100);
    expect(entry.bestScore).toBe(100);
  });

  it('a window closed mid-song keeps what was played so far', () => {
    const { doc } = saveAll([session(played(3))]);
    expect(doc.songs![0]).toMatchObject({ id: song.id, plays: 1, completed: false });
  });

  it('a later practice counts as another play; the earlier best score stays', () => {
    let { doc } = saveAll([session(played(steps.length), true)]);
    const worse = played(steps.length).map((r, i) =>
      i % 2 ? ({ outcome: 'skipped', tries: 0 } as StepResult) : r,
    );
    doc = saveAll([session(worse.slice(0, 3).concat(pending().slice(3))), session(worse)], doc).doc;
    const entry = doc.songs!.find((s) => s.id === song.id)!;
    expect(entry.plays).toBe(2);
    expect(entry.bestScore).toBe(100);
    expect(entry.lastScore).toBeLessThan(100);
  });
});
