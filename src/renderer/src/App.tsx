import type { ComponentType } from 'react';
import type { ScreenId } from './app/routes';
import { useScreen } from './app/useScreen';
import { ChordDrillScreen } from './screens/ChordDrillScreen';
import { ChordsScreen } from './screens/ChordsScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ImportScreen } from './screens/ImportScreen';
import { OneMinuteScreen } from './screens/OneMinuteScreen';
import { PlayScreen } from './screens/PlayScreen';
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
};

export function App() {
  const screen = useScreen();
  const Screen = SCREENS[screen];
  return <Screen key={screen} />;
}
