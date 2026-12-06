import { useEffect, useState } from 'react';
import { type ScreenId, SCREEN_TITLES, screenFromHash } from './routes';

/** The current screen, following the URL hash. Links use plain `href="#/…"`. */
export function useScreen(): ScreenId {
  const [screen, setScreen] = useState<ScreenId>(() => screenFromHash(window.location.hash));

  useEffect(() => {
    const onChange = (): void => setScreen(screenFromHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  useEffect(() => {
    document.title = screen === 'home' ? 'Fretwork' : `${SCREEN_TITLES[screen]} · Fretwork`;
    window.scrollTo(0, 0);
  }, [screen]);

  return screen;
}
