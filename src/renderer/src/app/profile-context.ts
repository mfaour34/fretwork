import { createContext, useContext } from 'react';
import type { ProfileDoc } from '../../../shared/store-types';

export interface ProfileState {
  /** null while loading. */
  profile: ProfileDoc | null;
  switching: boolean;
  error: string | null;
  switchProfile: () => void;
}

export const ProfileContext = createContext<ProfileState | null>(null);

export function useProfile(): ProfileState {
  const state = useContext(ProfileContext);
  if (!state) throw new Error('useProfile must be used inside <ProfileProvider>');
  return state;
}
