// The plain lines of the Import screen's song summary (design/Import.dc.html).

import { tuningHeadline } from './tuning-text';
import type { ConvertedSong, Difficulty, TrackInfo } from './types';

/** "A", "A and B", "A, B and C". */
export function listJoin(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export const LEVELS: readonly { id: Difficulty; name: string; detail: string }[] = [
  { id: 'chords', name: 'Chords only', detail: 'One strum per chord' },
  { id: 'simplified', name: 'Simplified', detail: 'Fewer notes' },
  { id: 'full', name: 'Full part', detail: 'Every note as written' },
];

/** The level offered first (the design's default). */
export const DEFAULT_LEVEL: Difficulty = 'simplified';

/** "Bass and drums play along as your backing band." or undefined with no other parts. */
export function backingSentence(tracks: readonly TrackInfo[], chosen: number): string | undefined {
  const others = tracks.filter((t) => t.index !== chosen && t.hasNotes).map((t) => t.name);
  if (others.length === 0) return undefined;
  if (others.length > 3) return 'The other parts play along as your backing band.';
  const text = listJoin(others);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} play${others.length === 1 ? 's' : ''} along as your backing band.`;
}

export interface SongFacts {
  /** "Standard tuning, no capo" */
  title: string;
  /** "A minor, 6/8 time, 80 beats a minute. Chords: Am, C, D, F and E." plus tuning/capo sentences. */
  text: string;
  /** Non-standard tuning or a capo: the player has to do something first. */
  attention: boolean;
}

export function songFacts(song: ConvertedSong): SongFacts {
  const parts: string[] = [];
  const first = [
    song.key,
    `${song.timeSignature.num}/${song.timeSignature.den} time`,
    `${Math.round(song.tempoBpm)} beats a minute`,
  ].filter(Boolean);
  parts.push(`${first.join(', ')}.`);
  if (song.chords.length > 0) {
    const shown = song.chords.slice(0, 8);
    parts.push(`Chords: ${listJoin(shown)}${song.chords.length > 8 ? ' and more' : ''}.`);
  }
  if (song.tuningNote) parts.push(song.tuningNote);
  if (song.capoNote) parts.push(song.capoNote);
  return {
    title: tuningHeadline(song.tuning, song.capo),
    text: parts.join(' '),
    attention: !!song.tuningNote || song.capo > 0,
  };
}
