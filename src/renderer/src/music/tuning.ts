// The one allowed tuning feature (agent brief, plan M2): if the same string sounds far out
// of tune for many strums in a session, one line suggests a phone tuner app. Nothing more.

import type { StringIndex } from '../../../shared/model';
import { STRING_LETTERS } from './strings';

/** A string this far off (cents)... */
export const OUT_OF_TUNE_CENTS = 40;
/** ...in at least this many strums of the session... */
export const OUT_OF_TUNE_STRUMS = 8;
/** ...and in this share of its measurements, all the same way. */
export const OUT_OF_TUNE_SHARE = 0.75;

const THICKNESS = [
  'thickest',
  '2nd thickest',
  '3rd thickest',
  '3rd thinnest',
  '2nd thinnest',
  'thinnest',
];

/** "Your thinnest string (high E) sounds out of tune. A free tuner app on your phone can fix it." */
export function tuningHint(s: StringIndex | number): string {
  return `Your ${THICKNESS[s]} string (${STRING_LETTERS[s]}) sounds out of tune. A free tuner app on your phone can fix it.`;
}

/** Collects each string's measured pitch offsets over a session. */
export class TuningWatch {
  private readonly cents: number[][] = [[], [], [], [], [], []];

  /** Adds one strum's offsets (null where a string wasn't measured). */
  add(offsets: readonly (number | null)[]): void {
    offsets.forEach((c, s) => {
      if (c === null || !Number.isFinite(c)) return;
      const list = this.cents[s]!;
      list.push(c);
      if (list.length > 60) list.shift();
    });
  }

  /** The string that sounds far out of tune all session, if any (the worst one). */
  outOfTune(): StringIndex | null {
    let worst: StringIndex | null = null;
    let worstCount = 0;
    for (let s = 0; s < 6; s++) {
      const list = this.cents[s]!;
      const sharp = list.filter((c) => c > OUT_OF_TUNE_CENTS).length;
      const flat = list.filter((c) => c < -OUT_OF_TUNE_CENTS).length;
      const far = Math.max(sharp, flat);
      if (far < OUT_OF_TUNE_STRUMS || far / list.length < OUT_OF_TUNE_SHARE) continue;
      if (far > worstCount) {
        worst = s as StringIndex;
        worstCount = far;
      }
    }
    return worst;
  }
}
