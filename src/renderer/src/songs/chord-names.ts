// Chord names for songs: tidy the names written in a file, find the shape in our chord
// library, and guess a bar's chord from its notes when the file has no chord symbols.
//
// Guessing (inferChord) matches the bar's pitch classes, weighted by how long each note
// sounds, against major, minor, power (5), 7, m7 and maj7 chords on every root. A guess is
// only made when every note of the chord is played (a 7th chord may miss its fifth), and
// the chord's notes make up at least 80% of the bar's sound; the lowest note being the
// root, and the name being one our library teaches, tip close calls. Otherwise the bar has
// no name (a melody bar rarely spells a whole chord, so it usually gets none).

import { CHORDS, type ChordDef, isLibraryChord } from '../music/chords';

/** Major and power chord roots: flats as in our library (Bb5, Ab5, Db5), but F#. */
const ROOTS_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** Minor chord roots, as players usually write them (C#m, F#m, G#m). */
const ROOTS_MINOR = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

interface Quality {
  suffix: string;
  tones: number[];
  /** Small cost for richer chords, so a plain triad wins a tie. */
  cost: number;
  minor: boolean;
}

const QUALITIES: readonly Quality[] = [
  { suffix: '', tones: [0, 4, 7], cost: 0, minor: false },
  { suffix: 'm', tones: [0, 3, 7], cost: 0, minor: true },
  { suffix: '5', tones: [0, 7], cost: 0.02, minor: false },
  { suffix: '7', tones: [0, 4, 7, 10], cost: 0.06, minor: false },
  { suffix: 'm7', tones: [0, 3, 7, 10], cost: 0.06, minor: true },
  { suffix: 'maj7', tones: [0, 4, 7, 11], cost: 0.08, minor: false },
];

export function chordNameFor(root: number, suffix: string): string {
  const minor = suffix.startsWith('m') && !suffix.startsWith('maj');
  const pc = ((root % 12) + 12) % 12;
  return (minor ? ROOTS_MINOR : ROOTS_FLAT)[pc] + suffix;
}

/** Pitch class of a root like "C", "F#", "Bb"; null if it isn't one. */
export function rootPitchClass(root: string): number | null {
  const letter = LETTER_PC[root.charAt(0).toUpperCase()];
  if (letter === undefined) return null;
  let pc = letter;
  for (const ch of root.slice(1)) {
    if (ch === '#' || ch === '♯') pc += 1;
    else if (ch === 'b' || ch === '♭') pc -= 1;
    else return null;
  }
  return (pc + 12) % 12;
}

/** A chord name split into root, quality and bass ("C/G" → C, "", G). */
export interface ParsedChord {
  root: number;
  /** Normalised suffix: "", "m", "5", "7", "m7", "maj7", or the original text. */
  suffix: string;
  bass: number | null;
}

/** Reads names such as "Am", "A min", "C#m7", "Bbmaj7", "F5", "C/G", "Dsus4". */
export function parseChordName(name: string): ParsedChord | null {
  const text = name.trim().replace(/\s+/g, '');
  const m = /^([A-Ga-g](?:#|b|♯|♭)?)(.*)$/.exec(text);
  if (!m) return null;
  const root = rootPitchClass(m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1));
  if (root === null) return null;
  let rest = m[2] ?? '';
  let bass: number | null = null;
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    bass = rootPitchClass(rest.slice(slash + 1));
    rest = rest.slice(0, slash);
  }
  let suffix = rest;
  if (/^(maj|M|major)?$/.test(rest)) suffix = '';
  else if (/^(m|min|mi|minor|-)$/.test(rest)) suffix = 'm';
  else if (/^(m|min|mi|-)7$/.test(rest)) suffix = 'm7';
  else if (/^(maj7|M7|ma7|Δ7)$/.test(rest)) suffix = 'maj7';
  else if (/^(5|power)$/.test(rest)) suffix = '5';
  return { root, suffix, bass };
}

/** One spelling per chord: "A#" → "Bb", "Dbm" → "C#m", "A min" → "Am", "C/G" stays. */
export function normaliseChordName(name: string): string {
  const p = parseChordName(name);
  if (!p) return name.trim();
  const base = chordNameFor(p.root, p.suffix);
  return p.bass === null || p.bass === p.root ? base : `${base}/${chordNameFor(p.bass, '')}`;
}

/** The chord library's shape for this name (slash bass ignored), if we teach it. */
export function libraryChord(name: string | undefined): ChordDef | undefined {
  if (!name) return undefined;
  const p = parseChordName(name);
  if (!p) return undefined;
  const plain = chordNameFor(p.root, p.suffix);
  return isLibraryChord(plain) ? CHORDS[plain] : undefined;
}

/** Pitch-class weights (12 numbers) and the lowest note's pitch class. */
export interface PitchProfile {
  weights: number[];
  bass: number | null;
}

/** Guesses a chord name from a bar's sound; undefined if no chord fits well enough. */
export function inferChord(profile: PitchProfile): string | undefined {
  const total = profile.weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return undefined;
  const present = profile.weights.map((w) => w > total * 0.04);
  let best: { name: string; score: number; coverage: number } | undefined;
  for (let root = 0; root < 12; root++) {
    if (!present[root]) continue;
    for (const q of QUALITIES) {
      const pcs = q.tones.map((t) => (root + t) % 12);
      const covered = pcs.reduce((sum, pc) => sum + profile.weights[pc]!, 0);
      // Every tone must be there; a 7th chord may leave out its fifth.
      const missingFifth = q.tones.length === 4 && !present[(root + 7) % 12];
      const missing = pcs.filter((pc) => !present[pc]).length;
      if (missing > (missingFifth ? 1 : 0)) continue;
      const coverage = covered / total;
      const name = chordNameFor(root, q.suffix);
      const score =
        coverage - q.cost + (profile.bass === root ? 0.08 : 0) + (isLibraryChord(name) ? 0.02 : 0);
      if (!best || score > best.score) best = { name, score, coverage };
    }
  }
  return best && best.coverage >= 0.8 ? best.name : undefined;
}
