import { type ComponentType, useEffect } from 'react';
import type { ScreenId } from './app/routes';
import { useScreen } from './app/useScreen';
import { useKeyboardHelp } from './app/keyboard';
import { usePracticeClock } from './practice/usePracticeClock';
import { ChordDrillScreen } from './screens/ChordDrillScreen';
import { ChordsScreen } from './screens/ChordsScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ImportScreen } from './screens/ImportScreen';
import { OneMinuteScreen } from './screens/OneMinuteScreen';
import { PlayScreen } from './screens/PlayScreen';
import { RecordTakesScreen } from './screens/RecordTakesScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import { SetupScreen } from './screens/SetupScreen';

const SCREENS: Record<ScreenId, ComponentType> = {
  home: HomeScreen,
  setup: SetupScreen,
  chords: ChordsScreen,
  'chord-drill': ChordDrillScreen,
  'one-minute': OneMinuteScreen,
  import: ImportScreen,
  play: PlayScreen,
  results: ResultsScreen,
  'record-takes': RecordTakesScreen,
};

export function App() {
  const { screen, hash } = useScreen();
  // M5: active practice time per day, and keyboard help (radio arrows, Space on links).
  usePracticeClock(screen);
  useKeyboardHelp();
  // Ctrl+Shift+R: the hidden "Record test takes" screen. The main process catches the real
  // key press first (before Chromium's hard reload); this covers key events sent to the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        window.location.hash = '#/record-takes';
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const Screen = SCREENS[screen];
  // Keyed by the whole hash: "#/chord-drill?set=G,C" after "?set=A,D" is a new drill.
  return <Screen key={hash.split('?')[1] ? hash : screen} />;
}
