// The active player's chord progress (progress/chords.json), loaded from the store, and a
// save that reads, changes and writes it in one go.

import { useCallback, useEffect, useState } from 'react';
import type { ChordProgressDoc, ProfileId } from '../../../shared/store-types';
import { useProfile } from '../app/profile-context';
import { normaliseProgress } from './progress';

export interface ProgressState {
  /** null while loading. */
  doc: ChordProgressDoc | null;
  profileId: ProfileId | null;
  /** Reads the latest document, applies `change`, writes it, and shows it. */
  update: (
    change: (doc: ChordProgressDoc) => ChordProgressDoc,
    profileId?: ProfileId,
  ) => Promise<void>;
  error: string | null;
}

export async function updateProgress(
  profileId: ProfileId,
  change: (doc: ChordProgressDoc) => ChordProgressDoc,
): Promise<ChordProgressDoc> {
  const current = normaliseProgress(
    await window.fretwork.store.readProfile(profileId, 'chordProgress'),
  );
  const next = change(current);
  await window.fretwork.store.writeProfile(profileId, 'chordProgress', next);
  return next;
}

export function useProgress(): ProgressState {
  const { profile } = useProfile();
  const profileId = profile?.id ?? null;
  const [doc, setDoc] = useState<ChordProgressDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!profileId) return;
    let live = true;
    window.fretwork.store.readProfile(profileId, 'chordProgress').then(
      (d) => live && setDoc(normaliseProgress(d)),
      (e: unknown) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [profileId]);

  const update = useCallback(
    async (change: (doc: ChordProgressDoc) => ChordProgressDoc, id?: ProfileId) => {
      const target = id ?? profileId;
      if (!target) return;
      try {
        const next = await updateProgress(target, change);
        if (target === profileId) setDoc(next);
      } catch (e) {
        setError(String(e));
      }
    },
    [profileId],
  );

  return { doc, profileId, update, error };
}
