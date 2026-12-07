// The bundled lessons' alphaTex (plan 9.6): our own arrangements of public-domain tunes.
// M4 loads them with alphaTab's AlphaTexImporter (in 1.9.0, a rest right after \track is
// read as a track argument, so each file puts \tuning in between). Chords are tagged on
// the beats with {ch "C"}; the song list (../songs.ts) has the chord tags for unlocking.

import odeToJoy from './ode-to-joy.atex?raw';
import whenTheSaints from './when-the-saints.atex?raw';

export const LESSON_TEX: Record<string, string> = {
  'ode-to-joy': odeToJoy,
  'when-the-saints': whenTheSaints,
};
