// Ready-made drill sets (Chords.dc.html, plan section 3) and parsing a set from a link.

import { type ChordName, isChordName } from './chords';

export interface ChordSet {
  chords: ChordName[];
  /** One line under the set's name. */
  note: string;
}

export const READY_SETS: readonly ChordSet[] = [
  { chords: ['A', 'D', 'E'], note: 'Stage 1 · Three Little Birds, Wild Thing' },
  { chords: ['Am', 'C', 'G'], note: 'Stage 3 · minor and major together' },
  { chords: ['G', 'D', 'Em', 'C'], note: 'The first four · key of G' },
  { chords: ['F5', 'Bb5', 'Ab5', 'Db5'], note: 'Power chords · Smells Like Teen Spirit' },
];

/** "Pick my own chords": at most this many. */
export const MAX_PICK = 4;

/** "A, D, E" */
export function setLabel(chords: readonly string[]): string {
  return chords.join(', ');
}

/** "A,D,E" from a link → known chords, no repeats, at most 4. */
export function parseSet(value: string | null): ChordName[] {
  if (!value) return [];
  const out: ChordName[] = [];
  for (const part of value.split(',')) {
    const name = part.trim();
    if (isChordName(name) && !out.includes(name)) out.push(name);
  }
  return out.slice(0, MAX_PICK);
}

export function setParam(chords: readonly string[]): string {
  return chords.map(encodeURIComponent).join(',');
}
