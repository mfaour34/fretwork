import { useProfile } from '../app/profile-context';

/** The round amber button showing the player's number. Clicking switches player. */
export function ProfileButton() {
  const { profile, switching, switchProfile } = useProfile();
  const initial = profile ? profile.name.replace(/^Player\s*/, '') : '·';
  const label = profile ? `${profile.name}. Switch player` : 'Loading player';

  return (
    <button
      type="button"
      className="profile-button"
      onClick={switchProfile}
      disabled={!profile || switching}
      aria-label={label}
      title={label}
      data-testid="profile-button"
      data-profile-id={profile?.id ?? ''}
    >
      {initial}
    </button>
  );
}
