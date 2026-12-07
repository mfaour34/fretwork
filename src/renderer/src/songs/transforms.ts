// Difficulty levels ("How much of it?") as transforms on the full event list. Each level
// starts from song.fullEvents, so switching levels never loses notes.
//
// 'full': every note as written.
//
// 'chords' ("One strum per chord"): one chord event at each chord change in bars where the
//   part plays (normally one per bar, at the bar start; two when the chord changes mid-bar).
//   - The shape: our chord library's (music/chords.ts) when the name is one we teach and
//     the strings are all tuned alike (standard, or all down a half step …), so "Hold C"
//     shows the C the player learnt. Names are shape names: with a capo the shape sits
//     behind the capo (the event's midi includes the capo).
//   - Otherwise the voicing comes from the part: the first strummed chord (3+ notes) in
//     that stretch, else the first picked note on each string (an arpeggio's chord).
//   - A bar with notes but no chord name keeps its first picked note, so the bar is not
//     silent.
//
// 'simplified' ("Fewer notes"): the main notes of the part.
//   - Drop grace notes, ghost-only and dead-only beats, and notes that aren't picked
//     (ties, hammer-ons, pull-offs, legato slides): they ride on the note before them.
//   - Keep notes that start on a beat (quarter notes in x/4, the dotted quarter in 6/8,
//     9/8 and 12/8, half notes in x/2) or that last at least a beat.
//   - Then thin: a kept note less than 180 ms after the previous kept one is dropped.
//   - A bar where the part plays always keeps at least its first picked note.

import { libraryChord } from './chord-names';
import { uniformShift } from './tuning-text';
import type { ConvertedSong, Difficulty, SongBar, SongEvent } from './types';

/** The minimum gap between two notes in the 'simplified' level. */
export const SIMPLIFIED_MIN_GAP_MS = 180;

/** Returns the song with `events` for the level (fullEvents is kept). */
export function applyDifficulty(song: ConvertedSong, level: Difficulty): ConvertedSong {
  const full = song.fullEvents;
  const events =
    level === 'chords'
      ? chordEvents(song)
      : level === 'simplified'
        ? simplifiedEvents(full, song.bars)
        : full;
  return { ...song, difficulty: level, events };
}

function bySeq(events: readonly SongEvent[]): Map<number, SongEvent[]> {
  const map = new Map<number, SongEvent[]>();
  for (const e of events) {
    const list = map.get(e.seq ?? -1) ?? [];
    list.push(e);
    map.set(e.seq ?? -1, list);
  }
  return map;
}

const isPicked = (e: SongEvent): boolean => e.attack && e.scorePitch;

// ---- chords -------------------------------------------------------------------------

function voicingFrom(span: readonly SongEvent[]): SongEvent['notes'] {
  const strum = span.find((e) => isPicked(e) && e.notes.length >= 3);
  if (strum) return strum.notes.map((n) => ({ ...n }));
  const notes: SongEvent['notes'] = [];
  for (const e of span) {
    if (!e.scorePitch) continue;
    e.notes.forEach((n, i) => {
      if (e.noteFlags?.[i]?.attack === false) return;
      if (!notes.some((m) => m.string === n.string)) notes.push({ ...n });
    });
  }
  return notes.sort((a, b) => a.string - b.string);
}

export function chordEvents(song: ConvertedSong): SongEvent[] {
  const events = bySeq(song.fullEvents);
  const useLibrary = uniformShift(song.tuning) !== null;
  const out: SongEvent[] = [];
  for (const bar of song.bars) {
    const evs = events.get(bar.seq) ?? [];
    if (evs.length === 0) continue;
    const barEnd = bar.startMs + bar.durationMs;
    const barStartTick = (evs[0]!.tick ?? 0) - (evs[0]!.barTick ?? 0);
    const changes = bar.chordChanges ?? [];
    if (changes.length === 0) {
      const first = evs.find((e) => isPicked(e) && !e.grace);
      if (first)
        out.push({ ...first, id: `c${bar.seq}-0`, durationMs: round1(barEnd - first.timeMs) });
      continue;
    }
    changes.forEach((change, k) => {
      const next = changes[k + 1];
      const endTick = next?.barTick ?? bar.ticks ?? Infinity;
      const span = evs.filter(
        (e) => (e.barTick ?? 0) >= change.barTick && (e.barTick ?? 0) < endTick,
      );
      if (span.length === 0) return;
      const shape = useLibrary ? libraryChord(change.name) : undefined;
      const notes = shape
        ? shape.frets.flatMap((fret, s) =>
            fret === null
              ? []
              : [
                  {
                    string: s as 0 | 1 | 2 | 3 | 4 | 5,
                    fret,
                    midi: song.tuning[s]! + song.capo + fret,
                  },
                ],
          )
        : voicingFrom(span);
      if (notes.length === 0) return;
      const event: SongEvent = {
        id: `c${bar.seq}-${k}`,
        timeMs: change.timeMs,
        durationMs: round1((next?.timeMs ?? barEnd) - change.timeMs),
        kind: notes.length > 1 ? 'chord' : 'note',
        notes,
        attack: true,
        scorePitch: true,
        bar: bar.index,
        pass: bar.pass,
        seq: bar.seq,
        tick: barStartTick + change.barTick,
        barTick: change.barTick,
        chordName: change.name,
        strum: 'down',
      };
      if (shape) event.shape = [...shape.frets];
      out.push(event);
    });
  }
  return out;
}

// ---- simplified ---------------------------------------------------------------------

/** Ticks per counted beat (960 ticks = a quarter note). */
export function beatTicks(bar: Pick<SongBar, 'num' | 'den'>): number {
  const compound = bar.den === 8 && bar.num >= 6 && bar.num % 3 === 0;
  return compound ? 1440 : 3840 / (bar.den || 4);
}

export function simplifiedEvents(
  full: readonly SongEvent[],
  bars: readonly SongBar[],
): SongEvent[] {
  const barBySeq = new Map(bars.map((b) => [b.seq, b]));
  const kept = new Set<SongEvent>();
  for (const [seq, evs] of bySeq(full)) {
    const bar = barBySeq.get(seq);
    if (!bar) continue;
    const beat = beatTicks(bar);
    const msPerTick = bar.ticks ? bar.durationMs / bar.ticks : 0;
    const beatMs = beat * msPerTick;
    let any = false;
    for (const e of evs) {
      if (e.grace || !isPicked(e)) continue;
      if (e.noteFlags && e.noteFlags.every((f) => f.ghost)) continue;
      const pos = e.barTick ?? 0;
      const offBeat = Math.min(pos % beat, beat - (pos % beat));
      if (offBeat <= 10 || (beatMs > 0 && e.durationMs >= beatMs * 0.95)) {
        kept.add(e);
        any = true;
      }
    }
    if (!any) {
      const first = evs.find((e) => !e.grace && isPicked(e));
      if (first) kept.add(first);
    }
  }
  // Thin out what is still too close together (fast tempos), keeping the earlier note.
  const out: SongEvent[] = [];
  let lastMs = -Infinity;
  const firstOfBar = new Set<number>();
  for (const e of full) {
    if (!kept.has(e)) continue;
    const isFirstInBar = !firstOfBar.has(e.seq ?? -1);
    firstOfBar.add(e.seq ?? -1);
    if (e.timeMs - lastMs < SIMPLIFIED_MIN_GAP_MS && !isFirstInBar) continue;
    out.push(e);
    lastMs = e.timeMs;
  }
  return out;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
