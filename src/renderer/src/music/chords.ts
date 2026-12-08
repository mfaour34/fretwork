// The chord library (plan section 3 and the 7 December additions): shapes, fingers and the
// tip text for each fault. The shapes, fingers and most tip texts come from the design's
// chord data (design/ChordDrill.dc.html, renderVals), reworded to name strings by
// thickness. Dm is not in the design; its texts follow the same pattern.
//
// Fingers follow JustinGuitar's Beginner Course, the course the players follow, checked
// against Guitar World and Fender (December 2026; see VERIFIED_FINGERINGS in chords.test.ts).
// The one change from the design: A is 2-1-3 (2nd finger on the 3rd thickest string, 1st
// finger on the 3rd thinnest, 3rd finger on the 2nd thinnest), not 1-2-3. Justin teaches
// it so the 1st finger stays put for A↔D and slides along the same string for A↔E.

import type { ChordShape, StringIndex } from '../../../shared/model';
import { OPEN_MIDI, fingerName, stringName } from './strings';

export const CHORD_NAMES = [
  'A',
  'D',
  'E',
  'Em',
  'Am',
  'Dm',
  'C',
  'G',
  'F5',
  'Bb5',
  'Ab5',
  'Db5',
] as const;

/**
 * Shapes only the bundled songs use (M4): drawn as a chord box when a song reaches them,
 * but not drilled, not on the chord path and not needed to unlock a song. Fmaj7 is the
 * easy F (x x 3 2 1 0, no barre) for House of the Rising Sun and Greensleeves.
 */
export const SONG_CHORD_NAMES = ['Fmaj7'] as const;

export type ChordName = (typeof CHORD_NAMES)[number] | (typeof SONG_CHORD_NAMES)[number];

/** A chord of the drills and the chord path (not a song-only shape such as Fmaj7). */
export function isChordName(value: unknown): value is ChordName {
  return typeof value === 'string' && (CHORD_NAMES as readonly string[]).includes(value);
}

export type Frets = readonly (number | null)[];

export interface SoundsLike {
  /** "A minor" */
  name: string;
  /** The tonal symbol of that chord ("Am"), for the spelling test. */
  symbol: string;
  /** How that chord is usually (mis)played: low E → high E, null = not played. */
  frets: Frets;
  /** The fix, one sentence. */
  fix: string;
  /** The string the fix is about. */
  string: StringIndex;
}

export interface ChordDef extends Omit<ChordShape, 'tips'> {
  name: ChordName;
  /** "A major", "F5 power chord": for labels read aloud. */
  fullName: string;
  /** The tonal chord symbol ("A", "Am", "F5"). */
  symbol: string;
  /** Root pitch class (0 = C … 11 = B). */
  root: number;
  /** Pitch class of the third; null for power chords (root and fifth only). */
  third: number | null;
  kind: 'open' | 'power';
  frets: (number | null)[];
  fingers: (number | null)[];
  tips: Omit<ChordShape['tips'], 'soundsLike'> & { soundsLike: SoundsLike[] };
  /** The string the design marks as the likeliest one not heard (for the test takes). */
  usualMiss: StringIndex;
}

interface ChordData {
  fullName: string;
  symbol: string;
  root: number;
  third: number | null;
  frets: (number | null)[];
  fingers: (number | null)[];
  usualMiss: StringIndex;
  missText: Partial<Record<StringIndex, string>>;
  extraText: string;
  soundsLike: SoundsLike[];
}

const x = null;

const DATA: Record<ChordName, ChordData> = {
  A: {
    fullName: 'A major',
    symbol: 'A',
    root: 9,
    third: 1,
    frets: [x, 0, 2, 2, 2, 0],
    // 2-1-3 (JustinGuitar); many other charts use 1-2-3.
    fingers: [x, 0, 2, 1, 3, 0],
    usualMiss: 5,
    missText: {
      5: `Your 3rd finger may be touching ${stringName(5)}. Lift it slightly.`,
    },
    extraText: `${cap(stringName(0))} rang. Start your strum from ${stringName(1)}.`,
    soundsLike: [
      {
        name: 'A minor',
        symbol: 'Am',
        frets: [x, 0, 2, 2, 1, 0],
        fix: `Check your 3rd finger is on ${stringName(4)}, fret 2, not fret 1.`,
        string: 4,
      },
    ],
  },
  D: {
    fullName: 'D major',
    symbol: 'D',
    root: 2,
    third: 6,
    frets: [x, x, 0, 2, 3, 2],
    fingers: [x, x, 0, 1, 3, 2],
    usualMiss: 5,
    missText: {
      5: `Your 3rd finger may lean on ${stringName(5)}. Curl it more.`,
    },
    extraText: `The thicker strings rang. Start your strum from ${stringName(2)}.`,
    soundsLike: [
      {
        name: 'D minor',
        symbol: 'Dm',
        frets: [x, x, 0, 2, 3, 1],
        fix: `Check your 2nd finger is on ${stringName(5)}, fret 2, not fret 1.`,
        string: 5,
      },
    ],
  },
  E: {
    fullName: 'E major',
    symbol: 'E',
    root: 4,
    third: 8,
    frets: [0, 2, 2, 1, 0, 0],
    fingers: [0, 2, 3, 1, 0, 0],
    usualMiss: 4,
    missText: {
      4: `Your 1st finger may touch ${stringName(4)}. Arch it more.`,
    },
    extraText: 'A note outside E rang. Check your 2nd and 3rd fingers are on fret 2.',
    soundsLike: [
      {
        name: 'E minor',
        symbol: 'Em',
        frets: [0, 2, 2, 0, 0, 0],
        fix: `Add your 1st finger: ${stringName(3)}, fret 1.`,
        string: 3,
      },
    ],
  },
  Em: {
    fullName: 'E minor',
    symbol: 'Em',
    root: 4,
    third: 7,
    frets: [0, 2, 2, 0, 0, 0],
    fingers: [0, 2, 3, 0, 0, 0],
    usualMiss: 3,
    missText: {
      3: `Your 3rd finger may touch ${stringName(3)}. Come up onto your fingertip.`,
    },
    extraText: 'A note outside Em rang. Check both fingers are on fret 2.',
    soundsLike: [
      {
        name: 'E major',
        symbol: 'E',
        frets: [0, 2, 2, 1, 0, 0],
        fix: `Nothing goes on ${stringName(3)}: Em leaves it open.`,
        string: 3,
      },
    ],
  },
  Am: {
    fullName: 'A minor',
    symbol: 'Am',
    root: 9,
    third: 0,
    frets: [x, 0, 2, 2, 1, 0],
    fingers: [x, 0, 2, 3, 1, 0],
    usualMiss: 5,
    missText: {
      5: `Your 1st finger may touch ${stringName(5)}. Arch it more.`,
    },
    extraText: `${cap(stringName(0))} rang. Start your strum from ${stringName(1)}.`,
    soundsLike: [
      {
        name: 'A major',
        symbol: 'A',
        frets: [x, 0, 2, 2, 2, 0],
        fix: `Check your 1st finger is on ${stringName(4)}, fret 1, not fret 2.`,
        string: 4,
      },
    ],
  },
  Dm: {
    fullName: 'D minor',
    symbol: 'Dm',
    root: 2,
    third: 5,
    frets: [x, x, 0, 2, 3, 1],
    fingers: [x, x, 0, 2, 3, 1],
    usualMiss: 5,
    missText: {
      5: `Your 1st finger may not press hard enough on ${stringName(5)}. Press just behind fret 1.`,
    },
    extraText: `The thicker strings rang. Start your strum from ${stringName(2)}.`,
    soundsLike: [
      {
        name: 'D major',
        symbol: 'D',
        frets: [x, x, 0, 2, 3, 2],
        fix: `Check your 1st finger is on ${stringName(5)}, fret 1, not fret 2.`,
        string: 5,
      },
    ],
  },
  C: {
    fullName: 'C major',
    symbol: 'C',
    root: 0,
    third: 4,
    frets: [x, 3, 2, 0, 1, 0],
    fingers: [x, 3, 2, 0, 1, 0],
    usualMiss: 3,
    missText: {
      3: `Your 2nd finger may lean on ${stringName(3)}. Come up onto your fingertip.`,
    },
    extraText: `${cap(stringName(0))} rang. Start your strum from ${stringName(1)}.`,
    soundsLike: [
      {
        name: 'C major 7',
        symbol: 'Cmaj7',
        frets: [x, 3, 2, 0, 0, 0],
        fix: `Press your 1st finger down on ${stringName(4)}, fret 1.`,
        string: 4,
      },
    ],
  },
  G: {
    fullName: 'G major',
    symbol: 'G',
    root: 7,
    third: 11,
    frets: [3, 2, 0, 0, 0, 3],
    fingers: [2, 1, 0, 0, 0, 3],
    usualMiss: 2,
    missText: {
      2: `Your 1st finger may touch ${stringName(2)}. Arch it more.`,
    },
    extraText: `A note outside G rang. Check your 2nd finger is on ${stringName(0)}, fret 3.`,
    soundsLike: [
      {
        name: 'G6',
        symbol: 'G6',
        frets: [3, 2, 0, 0, 0, 0],
        fix: `Press your 3rd finger on ${stringName(5)}, fret 3.`,
        string: 5,
      },
    ],
  },
  F5: {
    fullName: 'F5 power chord',
    symbol: 'F5',
    root: 5,
    third: null,
    frets: [1, 3, 3, x, x, x],
    fingers: [1, 3, 4, x, x, x],
    usualMiss: 2,
    missText: {
      2: `Your little finger may not press hard enough. Press just behind fret 3 on ${stringName(2)}.`,
    },
    extraText:
      'The thinner strings rang. Let your index finger rest lightly across them to mute them.',
    soundsLike: [
      {
        name: 'Bb5',
        symbol: 'Bb5',
        frets: [x, 1, 3, 3, x, x],
        fix: `Your index finger slipped to ${stringName(1)}. Put it back on ${stringName(0)}, fret 1.`,
        string: 0,
      },
    ],
  },
  Bb5: {
    fullName: 'B flat 5 power chord',
    symbol: 'Bb5',
    root: 10,
    third: null,
    frets: [x, 1, 3, 3, x, x],
    fingers: [x, 1, 3, 4, x, x],
    usualMiss: 3,
    missText: {
      3: `Your little finger may not press hard enough. Press just behind fret 3 on ${stringName(3)}.`,
    },
    extraText: `${cap(stringName(0))} rang. Touch it lightly with the tip of your index finger to mute it.`,
    soundsLike: [
      {
        name: 'F5',
        symbol: 'F5',
        frets: [1, 3, 3, x, x, x],
        fix: `Move the whole shape one string thinner: index finger on ${stringName(1)}, fret 1.`,
        string: 1,
      },
    ],
  },
  Ab5: {
    fullName: 'A flat 5 power chord',
    symbol: 'Ab5',
    root: 8,
    third: null,
    frets: [4, 6, 6, x, x, x],
    fingers: [1, 3, 4, x, x, x],
    usualMiss: 2,
    missText: {
      2: `Your little finger may not press hard enough. Press just behind fret 6 on ${stringName(2)}.`,
    },
    extraText:
      'The thinner strings rang. Let your index finger rest lightly across them to mute them.',
    soundsLike: [
      {
        name: 'F5',
        symbol: 'F5',
        frets: [1, 3, 3, x, x, x],
        fix: 'Keep the shape and slide your hand up to fret 4.',
        string: 0,
      },
    ],
  },
  Db5: {
    fullName: 'D flat 5 power chord',
    symbol: 'Db5',
    root: 1,
    third: null,
    frets: [x, 4, 6, 6, x, x],
    fingers: [x, 1, 3, 4, x, x],
    usualMiss: 3,
    missText: {
      3: `Your little finger may not press hard enough. Press just behind fret 6 on ${stringName(3)}.`,
    },
    extraText: `${cap(stringName(0))} rang. Touch it lightly with the tip of your index finger to mute it.`,
    soundsLike: [
      {
        name: 'Bb5',
        symbol: 'Bb5',
        frets: [x, 1, 3, 3, x, x],
        fix: 'Keep the shape and slide your hand up to fret 4.',
        string: 1,
      },
    ],
  },
  // The easy F (song-only). It is the C shape moved one string thinner: the 1st finger
  // stays on the 2nd thinnest string, fret 1; the 2nd and 3rd fingers each move over.
  Fmaj7: {
    fullName: 'F major 7 (the easy F)',
    symbol: 'Fmaj7',
    root: 5,
    third: 9,
    frets: [x, x, 3, 2, 1, 0],
    fingers: [x, x, 3, 2, 1, 0],
    usualMiss: 5,
    missText: {
      5: `Your 1st finger may touch ${stringName(5)}. Come up onto your fingertip so it rings open.`,
    },
    extraText: `The thicker strings rang. Start your strum from ${stringName(2)}.`,
    soundsLike: [
      {
        name: 'C major',
        symbol: 'C',
        frets: [x, 3, 2, 0, 1, 0],
        fix: `Move your 3rd and 2nd fingers one string thinner: 3rd finger on ${stringName(2)}, fret 3, and 2nd finger on ${stringName(3)}, fret 2.`,
        string: 2,
      },
    ],
  },
};

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The likeliest finger fault when string `s` is not heard, for strings the design gives no
 * text for. A fretted string: the finger isn't pressing hard enough. An open string: a
 * finger on a neighbouring string leans on it (usually the one on the next thicker string).
 */
export function defaultMissText(frets: Frets, fingers: Frets, s: StringIndex): string {
  const fret = frets[s];
  const finger = fingers[s];
  if (fret === null || fret === undefined) return '';
  if (fret > 0 && finger) {
    return `Your ${fingerName(finger)} may not press hard enough on ${stringName(s)}. Press just behind fret ${fret}, on your fingertip.`;
  }
  const neighbours = [s - 1, s + 1].filter((n) => n >= 0 && n <= 5);
  for (const n of neighbours) {
    const f = fingers[n];
    if ((frets[n] ?? 0) > 0 && f) {
      return `Your ${fingerName(f)} may be touching ${stringName(s)}. Come up onto your fingertip.`;
    }
  }
  return `Make sure your strum reaches ${stringName(s)}.`;
}

function build(name: ChordName): ChordDef {
  const d = DATA[name];
  const stringMissed = {} as Record<StringIndex, string>;
  for (const s of [0, 1, 2, 3, 4, 5] as StringIndex[]) {
    stringMissed[s] = d.missText[s] ?? defaultMissText(d.frets, d.fingers, s);
  }
  return {
    name,
    fullName: d.fullName,
    symbol: d.symbol,
    root: d.root,
    third: d.third,
    kind: d.third === null ? 'power' : 'open',
    frets: d.frets,
    fingers: d.fingers,
    usualMiss: d.usualMiss,
    tips: { stringMissed, extraString: d.extraText, soundsLike: d.soundsLike },
  };
}

export const CHORDS: Record<ChordName, ChordDef> = Object.fromEntries(
  [...CHORD_NAMES, ...SONG_CHORD_NAMES].map((n) => [n, build(n)]),
) as Record<ChordName, ChordDef>;

/** Any shape in the library, song-only ones (Fmaj7) included: it has a chord box. */
export function isLibraryChord(value: unknown): value is ChordName {
  return typeof value === 'string' && Object.hasOwn(CHORDS, value);
}

/** The order of the chord path: the open chords, then the power-chord stage. */
export const OPEN_PATH: readonly ChordName[] = ['A', 'D', 'E', 'Em', 'Am', 'Dm', 'C', 'G'];
export const POWER_PATH: readonly ChordName[] = ['F5', 'Bb5', 'Ab5', 'Db5'];
export const CHORD_PATH: readonly ChordName[] = [...OPEN_PATH, ...POWER_PATH];

/** Strings the shape plays (not muted), thickest first. */
export function playedStrings(frets: Frets): StringIndex[] {
  return ([0, 1, 2, 3, 4, 5] as StringIndex[]).filter((s) => frets[s] !== null);
}

/** Sounding MIDI notes of a shape, thickest string first (null = not played). */
export function shapeMidi(frets: Frets): (number | null)[] {
  return frets.map((f, s) => (f === null || f === undefined ? null : OPEN_MIDI[s]! + f));
}

/** The fret the chord box starts at: 1 for open shapes, else the lowest fretted fret. */
export function baseFret(frets: Frets): number {
  const fretted = frets.filter((f): f is number => f !== null && f > 0);
  if (!fretted.length) return 1;
  return Math.max(...fretted) > 4 ? Math.min(...fretted) : 1;
}

/** "x 0 2 2 2 0", for labels read aloud. */
export function fretsLabel(frets: Frets): string {
  return frets.map((f) => (f === null ? 'x' : String(f))).join(' ');
}

/** The strings a strum should start on and stop at. */
export function strumRange(frets: Frets): { from: StringIndex; to: StringIndex } {
  const played = playedStrings(frets);
  return { from: played[0]!, to: played[played.length - 1]! };
}

/** Open strings strummed in Setup (the weak low E check). */
export const OPEN_STRINGS: Frets = [0, 0, 0, 0, 0, 0];
