import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { type ProfileDoc, otherProfileId } from '../../../shared/store-types';
import { ProfileContext, type ProfileState } from './profile-context';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Loads the active player from the store and switches between Player 1 and Player 2. */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<ProfileDoc | null>(null);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    window.fretwork.profiles.getActive().then(
      (active) => live && setProfile(active),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const switchProfile = useCallback(() => {
    if (!profile || switching) return;
    setSwitching(true);
    window.fretwork.profiles
      .setActive(otherProfileId(profile.id))
      .then(
        (next) => {
          setProfile(next);
          setError(null);
        },
        (e: unknown) => setError(message(e)),
      )
      .finally(() => setSwitching(false));
  }, [profile, switching]);

  const value = useMemo<ProfileState>(
    () => ({ profile, switching, error, switchProfile }),
    [profile, switching, error, switchProfile],
  );

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}
