import { NAV_ITEMS, type ScreenId, hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import { LogoIcon } from './icons';
import { ProfileButton } from './ProfileButton';
import { ReadyPill } from './ReadyPill';

/** The header from Main.dc.html: brand, navigation, Ready pill and player button. */
export function TopNav({ current }: { current: ScreenId }) {
  const { error } = useProfile();
  return (
    <>
      <header className="top-nav">
        <span className="brand">
          <LogoIcon />
          Fretwork
        </span>
        <nav className="nav" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={hrefFor(item.id)}
              aria-current={item.id === current ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        {/* Placeholder until M2 reads the real input state. */}
        <ReadyPill state="ready" label="Ready · Amp" />
        <ProfileButton />
      </header>
      {error && (
        <p className="error-line" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
