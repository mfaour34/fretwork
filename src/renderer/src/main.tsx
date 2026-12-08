// Fonts are bundled from @fontsource, so nothing loads from the internet.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/practice.css';
import './styles/chords.css';
import './styles/songs.css';
import './styles/progress.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ProfileProvider } from './app/ProfileProvider';
import { inputManager } from './audio/input-manager';

// Open the input saved on this PC (if any) and watch for devices coming and going.
inputManager.start();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <ProfileProvider>
      <App />
    </ProfileProvider>
  </StrictMode>,
);
