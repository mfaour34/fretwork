// Plain sentences about a song's tuning and capo, for the Import screen. The app has no
// tuner, so when a song needs a different tuning the player is told which strings to
// change, named by thickness.

import { OPEN_MIDI, stringName } from '../music/strings';

export const STANDARD_TUNING: readonly number[] = OPEN_MIDI;

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function noteName(midi: number): string {
  return NOTE_NAMES[((midi % 12) + 12) % 12]!;
}

function steps(semitones: number): string {
  const n = Math.abs(semitones);
  if (n === 1) return 'a half step (one fret)';
  if (n === 2) return 'a whole step (two frets)';
  return `${n} half steps (${n} frets)`;
}

function moved(semitones: number): string {
  return semitones < 0 ? 'down' : 'up';
}

export function isStandardTuning(tuning: readonly number[]): boolean {
  return tuning.length === 6 && tuning.every((m, i) => m === STANDARD_TUNING[i]);
}

/**
 * undefined for standard tuning. Otherwise one or two sentences, for example
 * "This song needs the thickest string (low E) tuned down to D." (Drop D) or
 * "This song needs every string tuned down a half step (one fret)."
 */
export function tuningSentence(tuning: readonly number[]): string | undefined {
  if (tuning.length !== 6 || isStandardTuning(tuning)) return undefined;
  const diff = tuning.map((m, i) => m - STANDARD_TUNING[i]!);
  // The shift most strings share (0 when most strings are standard).
  const counts = new Map<number, number>();
  for (const d of diff) counts.set(d, (counts.get(d) ?? 0) + 1);
  const [common, commonCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const odd = diff.map((d, i) => ({ d, i })).filter((x) => x.d !== common);
  const oddText = odd.map(
    (x) => `${stringName(x.i)} tuned ${moved(x.d - common)} to ${noteName(tuning[x.i]!)}`,
  );

  if (common === 0 && odd.length <= 2) {
    return `This song needs ${oddText.join(' and ')}.`;
  }
  if (common !== 0 && commonCount >= 4 && odd.length <= 1) {
    const all = `every string tuned ${moved(common)} ${steps(common)}`;
    if (odd.length === 0) return `This song needs ${all}.`;
    const x = odd[0]!;
    return `This song needs ${all}, and ${stringName(x.i)} ${moved(x.d - common)} to ${noteName(tuning[x.i]!)}.`;
  }
  const names = tuning.map(noteName).join(' ');
  return `This song uses its own tuning. From the thickest string to the thinnest: ${names}.`;
}

/** "Put a capo on fret 2." or undefined for no capo. */
export function capoSentence(capo: number): string | undefined {
  return capo > 0 ? `Put a capo on fret ${capo}.` : undefined;
}

/** The short headline for the Import screen's tuning box. */
export function tuningHeadline(tuning: readonly number[], capo: number): string {
  const t = isStandardTuning(tuning) ? 'Standard tuning' : 'Different tuning';
  return capo > 0 ? `${t}, capo on fret ${capo}` : `${t}, no capo`;
}

/**
 * The shift every string shares (0 for standard, -1 for "half step down"), or null when
 * strings are shifted by different amounts (Drop D, open tunings) or it isn't 6 strings.
 */
export function uniformShift(tuning: readonly number[]): number | null {
  if (tuning.length !== 6) return null;
  const d = tuning[0]! - STANDARD_TUNING[0]!;
  return tuning.every((m, i) => m - STANDARD_TUNING[i]! === d) ? d : null;
}
