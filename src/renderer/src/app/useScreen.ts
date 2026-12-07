import { useEffect, useState } from 'react';
import { type ScreenId, SCREEN_TITLES, screenFromHash } from './routes';

/**
 * The current screen and its hash, following the URL. Links use plain `href="#/…"`. The
 * hash includes the screen's options ("#/chord-drill?set=A,D"), so a link to the same
 * screen with other options starts it afresh.
 */
export function useScreen(): { screen: ScreenId; hash: string } {
  const [hash, setHash] = useState(() => window.location.hash);
  const screen = screenFromHash(hash);

  useEffect(() => {
    const onChange = (): void => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  useEffect(() => {
    document.title = screen === 'home' ? 'Fretwork' : `${SCREEN_TITLES[screen]} · Fretwork`;
    window.scrollTo(0, 0);
  }, [screen]);

  return { screen, hash };
}
