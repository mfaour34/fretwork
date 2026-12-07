// What the Play screen shows for a song (design/Play.dc.html), built from the converted
// events, never from alphaTab's drawing: the chord box to hold (the library's shape, or one
// made from the notes), which string to pick now, the pick-order chips, and the next
// chord. Also what the detection worker listens for at each step. Pure.

import type { ShapeSpec } from '../audio/dsp/chord-analysis';
import type { ChordTarget } from '../audio/dsp/chord-tracker';
import type { NoteTarget } from '../audio/dsp/note-tracker';
import { OPEN_MIDI } from '../music/strings';
import { chordSpec } from '../music/targets';
import { libraryChord, parseChordName } from '../songs/chord-names';
import type { ConvertedSong, SongEvent } from '../songs/types';
import type { SongStep, StepResult } from './song-practice';

/** A finger diagram: frets low E → high E (null = not played), fingers 1-4. */
export interface DiagramShape {
  name: string;
  frets: (number | null)[];
  fingers: (number | null)[];
  /** From the chord library (its fingers are the taught ones). */
  library: boolean;
}

/**
 * Suggested fingers for a shape that isn't in the library: the lowest fret gets the 1st
 * finger, each fret above it the next finger (at most the 4th). Three or more strings on
 * the lowest fret are a barre with the 1st finger.
 */
export function inferFingers(frets: readonly (number | null)[]): (number | null)[] {
  const fretted = frets.filter((f): f is number => f !== null && f > 0);
  if (!fretted.length) return frets.map(() => null);
  const low = Math.min(...fretted);
  return frets.map((f) => (f === null || f === 0 ? null : Math.min(4, f - low + 1)));
}

/** A shape from the notes of a chord event (as written, relative to any capo). */
export function shapeOfEvent(e: SongEvent): (number | null)[] {
  if (e.shape) return [...e.shape];
  const frets: (number | null)[] = [null, null, null, null, null, null];
  for (const n of e.notes) frets[n.string] = n.fret;
  return frets;
}

/** The chord box for a bar: the library's shape of its chord, if we teach it. */
export function libraryShape(name: string | undefined): DiagramShape | null {
  const c = libraryChord(name);
  if (!c) return null;
  return { name: name!, frets: [...c.frets], fingers: [...c.fingers], library: true };
}

/** Does a single note sit inside the shape (same string, same fret)? */
export function noteInShape(shape: DiagramShape, string: number, fret: number): boolean {
  return shape.frets[string] === fret;
}

export type ViewKind = 'chord' | 'note' | 'none';

export interface StepView {
  kind: ViewKind;
  /** The diagram: a chord to hold, or one note. */
  shape: DiagramShape | null;
  /** The string to pick now (highlighted, "Pick ▲"). */
  pick: number | null;
  /** "Hold Am", "Play this note", "Strum C". */
  heading: string;
}

/**
 * The picture for the current step: with a chord known for the bar and the note inside its
 * shape, "Hold Am" with the string to pick; a chord event, its own shape; a melody note
 * outside the chord, just that note.
 */
export function stepView(song: ConvertedSong, step: SongStep | undefined): StepView {
  if (!step) return { kind: 'none', shape: null, pick: null, heading: '' };
  const bar = song.bars[step.seq];
  const chordName = step.event.chordName ?? bar?.chordName;
  const lib = libraryShape(chordName);
  if (step.kind === 'chord' || step.kind === 'any') {
    const own = shapeOfEvent(step.event);
    const fits =
      lib && step.event.notes.every((n) => noteInShape(lib, n.string, n.fret)) ? lib : null;
    const shape: DiagramShape = fits ?? {
      name: chordName ?? 'Chord',
      frets: own,
      fingers: inferFingers(own),
      library: false,
    };
    return {
      kind: 'chord',
      shape,
      pick: null,
      heading:
        step.kind === 'any'
          ? 'Muted strum'
          : `Strum ${shape.name === 'Chord' ? 'this chord' : shape.name}`,
    };
  }
  const n = step.event.notes[0];
  if (!n) return { kind: 'none', shape: null, pick: null, heading: '' };
  if (lib && noteInShape(lib, n.string, n.fret)) {
    return { kind: 'chord', shape: lib, pick: n.string, heading: `Hold ${lib.name}` };
  }
  const frets: (number | null)[] = [null, null, null, null, null, null];
  frets[n.string] = n.fret;
  const fingers = frets.map((f) => (f && f > 0 ? Math.min(4, ((f - 1) % 4) + 1) : null));
  return {
    kind: 'note',
    shape: { name: 'Note', frets, fingers, library: false },
    pick: n.string,
    heading: 'Play this note',
  };
}

export type ChipState = 'done' | 'now' | 'todo' | 'missed' | 'auto';

export interface Chip {
  id: string;
  /** Strings this step plays (highlighted in the tiny picture). */
  strings: number[];
  /** "fret 3", "open", "strum", "muted", "slide". */
  label: string;
  state: ChipState;
}

function chipLabel(step: SongStep): string {
  if (step.kind === 'chord') return 'strum';
  if (step.kind === 'any') return 'muted';
  const n = step.event.notes[0];
  if (!n) return '';
  const f = n.fret === 0 ? 'open' : `fret ${n.fret}`;
  if (step.kind === 'auto')
    return step.event.noteFlags?.[0]?.slide ? `slide ${f}` : `${f}, no pick`;
  return f;
}

/** The pick-order chips of the bar the current step is in. */
export function chipsFor(
  steps: readonly SongStep[],
  results: readonly StepResult[],
  at: number,
  max = 8,
): Chip[] {
  const current = steps[Math.min(at, steps.length - 1)];
  if (!current) return [];
  const inBar = steps.filter((s) => s.seq === current.seq);
  // A long bar: a window of `max` chips around the current one.
  const pos = inBar.findIndex((s) => s.index === at);
  const from = Math.max(0, Math.min(inBar.length - max, pos - Math.floor(max / 2)));
  return inBar.slice(from, from + max).map((s) => {
    const r = results[s.index];
    const state: ChipState =
      s.kind === 'auto'
        ? 'auto'
        : s.index === at
          ? 'now'
          : r && (r.outcome === 'missed' || r.outcome === 'skipped')
            ? 'missed'
            : r && r.outcome !== 'pending'
              ? 'done'
              : 'todo';
    return {
      id: s.event.id,
      strings: s.event.notes.map((n) => n.string),
      label: chipLabel(s),
      state,
    };
  });
}

/** The next bar (after `seq`, within `to`) with a different chord, and how far away it is. */
export function nextChord(
  song: ConvertedSong,
  steps: readonly SongStep[],
  at: number,
  to: number,
): { shape: DiagramShape; name: string; stepsAway: number } | null {
  const current = steps[at];
  if (!current) return null;
  const now = current.event.chordName ?? song.bars[current.seq]?.chordName;
  for (let i = at + 1; i < steps.length; i++) {
    const s = steps[i]!;
    if (s.seq > to) break;
    const name = s.event.chordName ?? song.bars[s.seq]?.chordName;
    if (!name || name === now) continue;
    const shape =
      libraryShape(name) ??
      (s.kind === 'chord'
        ? {
            name,
            frets: shapeOfEvent(s.event),
            fingers: inferFingers(shapeOfEvent(s.event)),
            library: false,
          }
        : null);
    if (!shape) return null;
    return { shape, name, stepsAway: steps.slice(at, i).filter((x) => x.kind !== 'auto').length };
  }
  return null;
}

// ---------------------------------------------------------------- what to listen for

/** The chord tracker's voicing for a chord event, in standard-tuning frets (capo, Drop D included). */
export function chordSpecOf(e: SongEvent, name?: string): ShapeSpec {
  const frets: (number | null)[] = [null, null, null, null, null, null];
  for (const n of e.notes) frets[n.string] = n.midi - OPEN_MIDI[n.string]!;
  const lib = libraryChord(name ?? e.chordName);
  const parsed = parseChordName(name ?? e.chordName ?? '');
  const lowest = Math.min(...e.notes.map((n) => n.midi));
  const root = lib?.root ?? parsed?.root ?? ((lowest % 12) + 12) % 12;
  let third: number | null = null;
  if (lib) third = lib.third;
  else if (parsed && parsed.suffix !== '5') {
    const minor = parsed.suffix.startsWith('m') && !parsed.suffix.startsWith('maj');
    third = (root + (minor ? 3 : 4)) % 12;
  }
  return { name: name ?? e.chordName ?? 'chord', frets, root, third };
}

/** Sounding pitch classes of a voicing, as a key ("0,4,7"). */
function pitchClassKey(spec: ShapeSpec): string {
  const pcs = new Set<number>();
  spec.frets.forEach((f, s) => {
    if (f !== null) pcs.add((OPEN_MIDI[s]! + f) % 12);
  });
  return [...pcs].sort((a, b) => a - b).join(',');
}

/** At most this many "sounds like" candidates per chord (each costs a little analysis). */
export const MAX_SONG_CANDIDATES = 8;

/**
 * The chords a strum might sound like instead of this step's chord (M4 carry-over: on the
 * mic another chord of the song passed as clean): the song's other chords as its chord
 * events voice them (most strummed first), then the library shapes of its other bar chords
 * (a melody song's chords). Only named chords whose notes differ from the expected one.
 * The drill's "sounds like" tips (G6, C major 7 …) are left out: in a song they named
 * chords the player never saw when another of the song's chords was played (probe: "That
 * sounded like G6" for A minor), and the song's own chords are the likely mix-up.
 */
export function songChordCandidates(
  step: SongStep,
  songSteps: readonly SongStep[],
  barChords: readonly (string | undefined)[] = [],
  max = MAX_SONG_CANDIDATES,
): ShapeSpec[] {
  const expected = chordSpecOf(step.event);
  const seen = new Set<string>([expected.name, pitchClassKey(expected)]);
  const out: ShapeSpec[] = [];
  const add = (c: ShapeSpec) => {
    const key = pitchClassKey(c);
    if (out.length >= max || seen.has(c.name) || seen.has(key)) return;
    if (c.frets.every((f) => f === null)) return;
    seen.add(c.name);
    seen.add(key);
    out.push(c);
  };
  // The song's chord events, one voicing per name, most strummed first.
  const byName = new Map<string, { spec: ShapeSpec; n: number }>();
  for (const s of songSteps) {
    const name = s.event.chordName;
    if (s.kind !== 'chord' || !name) continue;
    const had = byName.get(name);
    if (had) had.n++;
    else byName.set(name, { spec: chordSpecOf(s.event), n: 1 });
  }
  [...byName.values()].sort((a, b) => b.n - a.n).forEach((c) => add(c.spec));
  for (const name of barChords) {
    const c = libraryChord(name);
    if (c) add({ ...chordSpec(c), name: name! });
  }
  return out;
}

/** Chord tracker target for a chord step, with the chords it may sound like instead. */
export function chordTargetOf(
  step: SongStep,
  fromFrame?: number,
  beatS?: number,
  candidates: readonly ShapeSpec[] = [],
): ChordTarget {
  return {
    expected: chordSpecOf(step.event),
    candidates: [...candidates],
    ...(fromFrame !== undefined ? { fromFrame } : {}),
    ...(beatS !== undefined ? { beatS } : {}),
  };
}

/** Single-note target for a note (or muted) step. */
export function noteTargetOf(step: SongStep, fromFrame: number, toFrame?: number): NoteTarget {
  const e = step.event;
  return {
    id: e.id,
    notes: step.kind === 'any' ? [] : e.notes.map((n) => n.midi),
    attack: step.kind !== 'auto',
    fromFrame,
    ...(toFrame !== undefined ? { toFrame } : {}),
    ...(e.palmMute || e.harmonic ? { lenient: true } : {}),
  };
}
