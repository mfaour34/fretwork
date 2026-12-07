// Runs the practice clock for the whole app (mounted once, in App): follows the screen and
// the player, listens for sounds, keys and clicks, and saves the time every few seconds,
// on leaving a practice screen, on switching player and when the window closes.

import { useEffect } from 'react';
import type { ProfileId } from '../../../shared/store-types';
import type { ScreenId } from '../app/routes';
import { useProfile } from '../app/profile-context';
import { inputManager } from '../audio/input-manager';
import { PracticeClock, practiceKindOf } from './practice-clock';
import { addPracticeTime, localDay } from './practice-log';
import { progressSaved, updateProgress } from './useProgress';

/** Unsaved time is written at least this often (ms). */
const SAVE_EVERY_MS = 15_000;

let profileId: ProfileId | null = null;

const clock = new PracticeClock((kind, seconds, at) => {
  const id = profileId;
  if (!id) return;
  void updateProgress(id, (doc) =>
    addPracticeTime(doc, localDay(new Date(at)), kind, seconds),
  ).catch((e: unknown) => console.error('[practice clock] could not save practice time', e));
});

/** A sign of practice from a screen (the one-minute timer running, say). */
export function markPracticeActive(): void {
  clock.activity(Date.now());
}

/** Saves the time counted so far and waits for every progress write (before a restore). */
export async function savePracticeTime(): Promise<void> {
  clock.flush(Date.now(), true);
  await progressSaved();
}

export function usePracticeClock(screen: ScreenId): void {
  const { profile } = useProfile();
  const id = profile?.id ?? null;

  useEffect(() => {
    // Time so far belongs to the player who was practising.
    clock.flush(Date.now(), true);
    profileId = id;
  }, [id]);

  useEffect(() => {
    clock.setKind(practiceKindOf(screen), Date.now());
  }, [screen]);

  useEffect(() => {
    const active = () => clock.activity(Date.now());
    const off = inputManager.listen((events) => {
      if (events.some((e) => e.type === 'onset' || e.type === 'strum' || e.type === 'note'))
        active();
    });
    const save = () => clock.flush(Date.now(), true);
    const timer = window.setInterval(() => clock.flush(Date.now()), SAVE_EVERY_MS);
    window.addEventListener('keydown', active, true);
    window.addEventListener('pointerdown', active, true);
    window.addEventListener('pagehide', save);
    return () => {
      off();
      window.clearInterval(timer);
      window.removeEventListener('keydown', active, true);
      window.removeEventListener('pointerdown', active, true);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, []);
}
