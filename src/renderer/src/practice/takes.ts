// The plan for the hidden "Record test takes" screen: which takes, and what to say. Pure.

import { CHORDS, CHORD_PATH, type ChordName, playedStrings } from '../music/chords';
import { stringName } from '../music/strings';

/** Seconds per take: about eight strums, one every two seconds. */
export const TAKE_S = 18;

export interface TakePlan {
  chord: ChordName;
  fault: 'clean' | 'missing' | 'extra';
  string: number | null;
  file: string;
}

/** Each chord clean, with its likeliest string muted, and with the nearest unplayed string ringing. */
export function takePlan(): TakePlan[] {
  const out: TakePlan[] = [];
  for (const chord of CHORD_PATH) {
    const c = CHORDS[chord];
    out.push({ chord, fault: 'clean', string: null, file: `${chord}-clean.wav` });
    out.push({
      chord,
      fault: 'missing',
      string: c.usualMiss,
      file: `${chord}-missing-s${c.usualMiss}.wav`,
    });
    const played = playedStrings(c.frets);
    const below = played[0]! - 1;
    const above = played[played.length - 1]! + 1;
    const extra = below >= 0 ? below : above <= 5 ? above : null;
    if (extra !== null)
      out.push({ chord, fault: 'extra', string: extra, file: `${chord}-extra-s${extra}.wav` });
  }
  return out;
}

export function instruction(t: TakePlan): string {
  if (t.fault === 'clean') return `Play ${t.chord} as cleanly as you can.`;
  if (t.fault === 'missing')
    return `Play ${t.chord}, but rest a fingertip lightly on ${stringName(t.string!)} so it doesn't ring.`;
  return `Play ${t.chord}, and let ${stringName(t.string!)} ring too: strum it with the others.`;
}
