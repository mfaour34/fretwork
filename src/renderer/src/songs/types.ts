// Songs (M4): the shapes the converter (convert.ts), the difficulty transforms
// (transforms.ts), the Import screen and the Play screen share.
//
// STABLE API: other code is built against this file. Only add fields; never rename or
// remove one.
//
// A song is a Guitar Pro file the player imported, or one of our bundled alphaTex lessons.
// Both go through the same path: bytes/text → alphaTab Score → convertScore() →
// ConvertedSong. The players can't read tab, so nothing here is drawn as tab: the Play
// screen shows chord boxes and finger positions built from `events` and `bars`.

import type { ExpectedEvent, StringIndex } from '../../../shared/model';

/** How much of the part to play (Import screen: "How much of it?"). */
export type Difficulty = 'chords' | 'simplified' | 'full';

export const DIFFICULTIES: readonly Difficulty[] = ['chords', 'simplified', 'full'];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'chords' || value === 'simplified' || value === 'full';
}

/** One track of the file, for the "Which part will you play?" chooser. */
export interface TrackInfo {
  /** alphaTab's track index (score.tracks[index]). */
  index: number;
  name: string;
  /** A GM guitar program (24-31), shown as tablature, not drums. */
  isGuitar: boolean;
  /** The track has at least one note. */
  hasNotes: boolean;
  /** Number of strings (6 for a guitar; 4 or 5 for a bass). */
  strings: number;
  /** One plain line for the chooser ("Mostly chords", "Single notes · bends and slides"). */
  detail?: string;
  /** Playable here: a fretted 6-string track with notes (bass, drums, keys are backing). */
  playable?: boolean;
}

/** One bar as it is played: repeats, endings and D.S./coda are already unrolled. */
export interface SongBar {
  /** The bar's index in the file (0-based; score.masterBars[index]). */
  index: number;
  /** Which time through repeats (1 = first). */
  pass: number;
  /** Position in the unrolled song (0-based): bars[i].seq === i. */
  seq: number;
  startMs: number;
  durationMs: number;
  /** Time signature numerator / denominator. */
  num: number;
  den: number;
  /** Tempo at the start of the bar. */
  tempoBpm: number;
  /** From the file's chord symbols, else inferred from the notes; undefined if unknown. */
  chordName?: string;
  /** True when chordName came from the file's chord symbols, false when inferred. */
  chordFromFile?: boolean;
  /**
   * Where the chord changes inside this bar (the first one is at barTick 0 when a chord is
   * known at the bar start). Used by the 'chords' level; most bars have one entry.
   */
  chordChanges?: { barTick: number; timeMs: number; name: string; fromFile: boolean }[];
  /** Length of this pass of the bar in MIDI ticks (960 per quarter note). */
  ticks?: number;
  /** Section marker text ("Verse"), on the bar where the section starts. */
  section?: string;
  /** The section this bar belongs to (the last marker at or before it), if any. */
  sectionName?: string;
  /** A short first bar (pickup / anacrusis): fewer beats than the time signature. */
  pickup?: boolean;
  /** Swing or triplet feel written on this bar (times already include it). */
  tripletFeel?: 'none' | 'triplet-8th' | 'triplet-16th' | 'dotted-8th' | 'dotted-16th' | 'other';
}

/**
 * ExpectedEvent (shared/model.ts) plus song-only details. Every field added here is
 * optional, so a SongEvent is a valid ExpectedEvent and the scoring code can ignore them.
 */
export interface SongEvent extends ExpectedEvent {
  /** Position of the bar in the unrolled song (SongBar.seq). */
  seq?: number;
  /** Absolute MIDI tick (960 per quarter note) in the unrolled song. */
  tick?: number;
  /** Tick from the start of this pass of the bar. */
  barTick?: number;
  /** Palm-muted: score leniently (pitch may be weak or short). */
  palmMute?: boolean;
  /** Let ring: the note keeps sounding after durationMs; don't expect it to stop. */
  letRing?: boolean;
  /** A grace note (ornament): short and lenient; the 'simplified' level drops it. */
  grace?: boolean;
  /** A harmonic; `scorePitch` tells whether its sounding pitch is reliable. */
  harmonic?: boolean;
  /** A bend: `notes[].midi` is the TARGET pitch; this is the fretted (unbent) pitch. */
  bendFromMidi?: number;
  /** Dead (muted, x) notes in the beat: no pitch, only the strum. */
  dead?: boolean;
  /** Strummed (brush stroke): strings spread over up to ~80 ms; time is the beat start. */
  strum?: 'down' | 'up';
  /** Chord name of the bar (or of this chord event in the 'chords' level). */
  chordName?: string;
  /** In the 'chords' level: the library shape used (frets low E → high E, null = muted). */
  shape?: (number | null)[];
  /** Per-note details by string, for notes in this event (same order as `notes`). */
  noteFlags?: NoteFlags[];
}

export interface NoteFlags {
  string: StringIndex;
  /** false: reached by tie, hammer-on, pull-off, legato slide or slur (no new pick). */
  attack: boolean;
  /** false: dead note, or a harmonic whose pitch we can't trust. */
  scorePitch: boolean;
  tie?: boolean;
  hammerPull?: boolean;
  slide?: boolean;
  bend?: boolean;
  harmonic?: boolean;
  dead?: boolean;
  palmMute?: boolean;
  letRing?: boolean;
  ghost?: boolean;
}

/** A song ready to practise: one track, one difficulty. */
export interface ConvertedSong {
  /** Bundled lesson id ("ode-to-joy") or imported song id ("imp-…"). */
  id: string;
  title: string;
  artist?: string;
  source: 'bundled' | 'imported';
  tracks: TrackInfo[];
  /** The track the events are for. */
  trackIndex: number;
  /** Open-string pitches, MIDI, low E → high E (thickest → thinnest). Standard: 40 45 50 55 59 64. */
  tuning: number[];
  /** Capo fret (0 = none). Event midi values already include it. */
  capo: number;
  /** Plain sentence when the tuning is not standard, e.g. "This song needs the thickest string tuned down to D." */
  tuningNote?: string;
  /** Plain sentence about the capo, e.g. "Put a capo on fret 2." */
  capoNote?: string;
  /** Tempo at the start of the song. */
  tempoBpm: number;
  /** Time signature of the first bar (per-bar values are on `bars`). */
  timeSignature: { num: number; den: number };
  bars: SongBar[];
  /** Sorted by timeMs. The events of the chosen difficulty. */
  events: SongEvent[];
  /** Every note of the part as written (the 'full' level), whatever `difficulty` is. */
  fullEvents: SongEvent[];
  difficulty: Difficulty;
  /** Length of the unrolled song. */
  lengthMs: number;
  /** Distinct chord names in order of first appearance. */
  chords: string[];
  /** Key, if the file says ("A minor"). */
  key?: string;
}

/** Options for convertScore(). */
export interface ConvertOptions {
  /** Track to convert; defaults to pickDefaultTrack(score). */
  trackIndex?: number;
  /** Defaults to 'full'. */
  difficulty?: Difficulty;
  /** Defaults to 'imported' with id 'song'. */
  id?: string;
  source?: 'bundled' | 'imported';
}

/** An imported song in the player's songs folder (main process, IPC songs.*). */
export type { ImportedSongMeta, ImportSongResult } from '../../../shared/songs';

/** Hash options of the Play screen: `#/play?song=<id>&track=<n>&level=<difficulty>`. */
export interface PlayLink {
  songId: string;
  trackIndex?: number;
  difficulty?: Difficulty;
}

// Function signatures (implemented in convert.ts, transforms.ts and play-link.ts):
//   loadScore(bytes: Uint8Array): Score                       — convert.ts (throws SongError)
//   loadTex(tex: string): Score                               — convert.ts (alphaTex lessons)
//   convertScore(score: Score, opts?: ConvertOptions): ConvertedSong — convert.ts
//   pickDefaultTrack(score: Score): number                    — convert.ts
//   trackInfos(score: Score): TrackInfo[]                     — convert.ts
//   applyDifficulty(song: ConvertedSong, level: Difficulty): ConvertedSong — transforms.ts
//   playHref(link: PlayLink): string; parsePlayLink(hash: string): PlayLink | null — play-link.ts
//   openSong(id, opts): Promise<{ score: Score; song: ConvertedSong }> — library.ts (renderer)
