// The bundled lessons' alphaTex (plan 9.6): our own arrangements of public-domain tunes.
// M4 loads them with alphaTab's AlphaTexImporter (in 1.9.0, a rest right after \track is
// read as a track argument, so each file puts \tuning in between). Each file has \title,
// \artist, \tempo, \chord diagrams (frets thinnest → thickest, x = not played), \ts for
// 3/4 and 6/8, and \section markers ("Melody", then "Verse" or "Chords"). Every bar's first
// beat carries its chord with {ch "C"}; the song list (../songs.ts) has the chord tags for
// unlocking. Fmaj7 is the easy F (x x 3 2 1 0), a song-only shape in ../chords.ts.

import amazingGrace from './amazing-grace.atex?raw';
import greensleeves from './greensleeves.atex?raw';
import happyBirthday from './happy-birthday.atex?raw';
import houseOfTheRisingSun from './house-of-the-rising-sun.atex?raw';
import odeToJoy from './ode-to-joy.atex?raw';
import scarboroughFair from './scarborough-fair.atex?raw';
import whenTheSaints from './when-the-saints.atex?raw';

export const LESSON_TEX: Record<string, string> = {
  'ode-to-joy': odeToJoy,
  'when-the-saints': whenTheSaints,
  'happy-birthday': happyBirthday,
  'amazing-grace': amazingGrace,
  greensleeves,
  'scarborough-fair': scarboroughFair,
  'house-of-the-rising-sun': houseOfTheRisingSun,
};
