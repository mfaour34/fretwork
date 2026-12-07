// "Songs you can play now" (plan 9.1): songs tagged with the chords they need. A song
// unlocks once the player's mastered chords cover its chords. The app never fetches tabs:
// for the songs that aren't ours, the player imports their own Guitar Pro file (M4).
// The bundled lessons (plan 9.6) are our own alphaTex arrangements of public-domain tunes,
// in lessons/*.atex; M4 plays them. House of the Rising Sun and Greensleeves use the easy F
// (Fmaj7, a song-only shape): it is listed under newChords, so it doesn't lock them.

import { CHORD_PATH, type ChordName } from './chords';

export interface SongInfo {
  id: string;
  title: string;
  artist: string;
  /** The chord-path chords the song needs: it unlocks once all of them are mastered. */
  chords: ChordName[];
  /**
   * Song-only shapes the song brings in itself (chords.ts SONG_CHORD_NAMES, e.g. Fmaj7, the
   * easy F). Shown with a chord box when they come up; not needed to unlock the song.
   */
  newChords?: ChordName[];
  /** Bundled lesson (our own arrangement), or a song the player brings as a Guitar Pro file. */
  source: 'lesson' | 'your-file';
  /** One line: why it's a good song, or how it's played. */
  note: string;
}

/** Bundled public-domain lessons (plan 9.6). The alphaTex lives in lessons/<id>.atex. */
export const LESSONS: readonly SongInfo[] = [
  {
    id: 'ode-to-joy',
    title: 'Ode to Joy',
    artist: 'Beethoven',
    chords: ['C', 'G'],
    source: 'lesson',
    note: 'First single notes on the two thinnest strings, then C and G',
  },
  {
    id: 'when-the-saints',
    title: 'When the Saints Go Marching In',
    artist: 'Traditional',
    chords: ['G', 'C', 'D'],
    source: 'lesson',
    note: 'A short melody, then a G-family strum',
  },
  {
    id: 'happy-birthday',
    title: 'Happy Birthday',
    artist: 'Traditional',
    chords: ['G', 'D', 'C'],
    source: 'lesson',
    note: 'Short and useful: the tune, then three strums a bar on G, D and C',
  },
  {
    id: 'amazing-grace',
    title: 'Amazing Grace',
    artist: 'Traditional',
    chords: ['G', 'C', 'D'],
    source: 'lesson',
    note: 'A slow waltz: the tune, then three strums a bar',
  },
  {
    id: 'greensleeves',
    title: 'Greensleeves',
    artist: 'Traditional',
    chords: ['Am', 'G', 'E'],
    newChords: ['Fmaj7'],
    source: 'lesson',
    note: 'The tune, then a bass note and a strum in 6/8; brings in the easy F',
  },
  {
    id: 'scarborough-fair',
    title: 'Scarborough Fair',
    artist: 'Traditional',
    chords: ['Am', 'G', 'C', 'D', 'Em'],
    source: 'lesson',
    note: 'A minor-key waltz with five chords',
  },
  {
    id: 'house-of-the-rising-sun',
    title: 'House of the Rising Sun',
    artist: 'Traditional',
    chords: ['Am', 'C', 'D', 'E'],
    newChords: ['Fmaj7'],
    source: 'lesson',
    note: 'One string at a time in 6/8, and your first F (the easy F)',
  },
];

/**
 * Songs from plan 9.2-9.5 whose chords are all in the chord library. Songs that need
 * shapes the app doesn't teach yet (D6/9, Cadd9, A5, E5 …) are left out for now.
 */
export const SONGS: readonly SongInfo[] = [
  ...LESSONS,
  {
    id: 'three-little-birds',
    title: 'Three Little Birds',
    artist: 'Bob Marley',
    chords: ['A', 'D', 'E'],
    source: 'your-file',
    note: 'Slow, off-beat strum',
  },
  {
    id: 'feelin-alright',
    title: "Feelin' Alright",
    artist: 'Traffic / Joe Cocker',
    chords: ['A', 'D'],
    source: 'your-file',
    note: 'A two-chord groove',
  },
  {
    id: 'wild-thing',
    title: 'Wild Thing',
    artist: 'The Troggs',
    chords: ['A', 'D', 'E'],
    source: 'your-file',
    note: 'A repeating chord riff with rests',
  },
  {
    id: 'hound-dog',
    title: 'Hound Dog',
    artist: 'Elvis Presley',
    chords: ['A', 'D', 'E'],
    source: 'your-file',
    note: 'Simple strum, quicker changes',
  },
  {
    id: 'louie-louie',
    title: 'Louie Louie',
    artist: 'The Kingsmen',
    chords: ['A', 'D', 'Em'],
    source: 'your-file',
    note: 'One three-chord loop',
  },
  {
    id: 'sing',
    title: 'Sing',
    artist: 'Ed Sheeran',
    chords: ['Am', 'Em'],
    source: 'your-file',
    note: 'Two minor chords, a busy strum',
  },
  {
    id: 'knockin-on-heavens-door',
    title: "Knockin' on Heaven's Door",
    artist: 'Bob Dylan',
    chords: ['G', 'D', 'Am', 'C'],
    source: 'your-file',
    note: 'A slow 8-bar loop',
  },
  {
    id: 'talkin-bout-a-revolution',
    title: "Talkin' 'Bout a Revolution",
    artist: 'Tracy Chapman',
    chords: ['G', 'C', 'Em', 'D'],
    source: 'your-file',
    note: 'One loop for the whole song',
  },
  {
    id: 'brown-eyed-girl',
    title: 'Brown Eyed Girl',
    artist: 'Van Morrison',
    chords: ['G', 'C', 'D', 'Em'],
    source: 'your-file',
    note: 'The riffy intro is optional',
  },
  {
    id: 'smells-like-teen-spirit',
    title: 'Smells Like Teen Spirit',
    artist: 'Nirvana',
    chords: ['F5', 'Bb5', 'Ab5', 'Db5'],
    source: 'your-file',
    note: 'Four power chords plus muted strums',
  },
];

export interface SongStatus {
  song: SongInfo;
  unlocked: boolean;
  /** Chords still to master, in the song's order. */
  needs: ChordName[];
}

/** How far along the chord path a song's chords go (the stage it belongs to). */
export function songStage(song: SongInfo): number {
  return Math.max(...song.chords.map((c) => CHORD_PATH.indexOf(c)));
}

/**
 * Each song, unlocked when every chord it needs is mastered. Ranked by how many chords
 * the player still has to master, then by the earliest stage on the chord path (so A-D
 * songs come before C-G ones for a new player), then the catalogue order.
 */
export function songsForPlayer(mastered: ReadonlySet<string>): SongStatus[] {
  return SONGS.map((song, i) => {
    const needs = song.chords.filter((c) => !mastered.has(c));
    return { s: { song, unlocked: needs.length === 0, needs }, i };
  })
    .sort(
      (a, b) =>
        a.s.needs.length - b.s.needs.length ||
        songStage(a.s.song) - songStage(b.s.song) ||
        a.i - b.i,
    )
    .map(({ s }) => s);
}
