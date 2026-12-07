// The six strings: open pitches and their names. Beginners mix up "low" and "high", so
// every string is named by thickness as well as by letter (agent brief; spike 1).

import type { StringIndex } from '../../../shared/model';

export const STRING_INDICES: readonly StringIndex[] = [0, 1, 2, 3, 4, 5];

/** Open-string MIDI notes in standard tuning, thickest (low E) first. */
export const OPEN_MIDI: readonly number[] = [40, 45, 50, 55, 59, 64];

/** The string's letter as players say it. */
export const STRING_LETTERS: readonly string[] = ['low E', 'A', 'D', 'G', 'B', 'high E'];

/** The letter as printed under a chord box (E A D G B E). */
export const STRING_SHORT: readonly string[] = ['E', 'A', 'D', 'G', 'B', 'E'];

const THICKNESS: readonly string[] = [
  'thickest',
  '2nd thickest',
  '3rd thickest',
  '3rd thinnest',
  '2nd thinnest',
  'thinnest',
];

/** "the thickest string (low E)", "the 2nd thinnest string (B)". */
export function stringName(s: StringIndex | number): string {
  return `the ${THICKNESS[s]} string (${STRING_LETTERS[s]})`;
}

/** "thickest (low E)": for tight spaces such as chips and labels. */
export function stringShortName(s: StringIndex | number): string {
  return `${THICKNESS[s]} (${STRING_LETTERS[s]})`;
}

/** "The thickest string (low E)", for the start of a sentence. */
export function stringNameCapital(s: StringIndex | number): string {
  const n = stringName(s);
  return n.charAt(0).toUpperCase() + n.slice(1);
}

const ORDINALS = ['', '1st', '2nd', '3rd', '4th'];

/** "1st finger" (index) … "4th finger" (little). */
export function fingerName(finger: number): string {
  return `${ORDINALS[finger] ?? `${finger}th`} finger`;
}

export function isStringIndex(value: unknown): value is StringIndex {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;
}
