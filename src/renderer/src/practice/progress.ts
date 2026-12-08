// Chord progress per player (plan M3): strum results, one-minute changes per pair, the
// chord path's unlock rules, mastered chords, and today's plan. Pure: the screens load and
// save the document through the store (progress/chords.json).

import type { ChordProgress, PairProgress } from '../../../shared/model';
import { type ChordProgressDoc, SCHEMA_VERSION, type SongPlay } from '../../../shared/store-types';
import { CHORD_NAMES, type ChordName, OPEN_PATH, POWER_PATH, isChordName } from '../music/chords';
import { type SongStatus, songsForPlayer } from '../music/songs';
import { localDay, recordChordBest } from './practice-log';

/** The next chord on the path unlocks at this many changes a minute (plan M3). */
export const UNLOCK_PER_MINUTE = 30;
/** One-minute changes at this count mean the chord is mastered (JustinGuitar). */
export const MASTERED_PER_MINUTE = 60;
/** How fast the clean rate follows new strums (a running average). */
const CLEAN_RATE_STEP = 0.1;
/** One-minute tries kept per pair. */
const TRIES_KEPT = 6;

export function emptyProgress(): ChordProgressDoc {
  return { schemaVersion: SCHEMA_VERSION, chords: [], pairs: [] };
}

/** A document from disk, with the M3 fields filled in and unknown chords dropped. */
export function normaliseProgress(doc: ChordProgressDoc | null | undefined): ChordProgressDoc {
  if (!doc) return emptyProgress();
  return {
    schemaVersion: SCHEMA_VERSION,
    chords: doc.chords.filter((c) => isChordName(c.name)),
    // A "pair" of one chord (D and D) was saved by one-chord drills before the fix; it is
    // not a change, so it is dropped.
    pairs: (doc.pairs ?? []).filter((p) => isChordName(p.a) && isChordName(p.b) && p.a !== p.b),
    ...(doc.songs ? { songs: doc.songs } : {}),
    ...(doc.practice ? { practice: doc.practice } : {}),
    ...(doc.chordBests ? { chordBests: doc.chordBests } : {}),
  };
}

function chordOf(doc: ChordProgressDoc, name: string): ChordProgress | undefined {
  return doc.chords.find((c) => c.name === name);
}

export function pairKey(a: string, b: string): string {
  return [a, b].sort().join('|');
}

export function pairOf(doc: ChordProgressDoc, a: string, b: string): PairProgress | undefined {
  return (doc.pairs ?? []).find((p) => pairKey(p.a, p.b) === pairKey(a, b));
}

/** Best one-minute count for a chord: its own record or any pair it is in. */
export function bestOf(doc: ChordProgressDoc, name: string): number {
  let best = chordOf(doc, name)?.bestPerMinute ?? 0;
  for (const p of doc.pairs ?? []) if (p.a === name || p.b === name) best = Math.max(best, p.best);
  return best;
}

function practised(doc: ChordProgressDoc, name: string): boolean {
  return (
    (chordOf(doc, name)?.strums ?? 0) > 0 ||
    (doc.pairs ?? []).some((p) => (p.a === name || p.b === name) && p.tries.length > 0)
  );
}

/**
 * Unlock rules. The first two open chords (A and D) are open from the start, since changes
 * need a pair. Each next chord unlocks when the one before it reaches UNLOCK_PER_MINUTE. The
 * power-chord stage comes after the open chords: F5 and Bb5 open together when G reaches
 * it, then Ab5 and Db5 in turn. A chord practised from a ready-made set or "Pick my own
 * chords" counts as unlocked too.
 */
export function isUnlocked(doc: ChordProgressDoc, name: ChordName): boolean {
  if (practised(doc, name)) return true;
  const open = OPEN_PATH.indexOf(name);
  if (open >= 0) {
    if (open < 2) return true;
    const prev = OPEN_PATH[open - 1]!;
    return isUnlocked(doc, prev) && bestOf(doc, prev) >= UNLOCK_PER_MINUTE;
  }
  const power = POWER_PATH.indexOf(name);
  const prev = power < 2 ? OPEN_PATH[OPEN_PATH.length - 1]! : POWER_PATH[power - 1]!;
  return isUnlocked(doc, prev) && bestOf(doc, prev) >= UNLOCK_PER_MINUTE;
}

export type ChordState = ChordProgress['state'];

export function chordState(doc: ChordProgressDoc, name: ChordName): ChordState {
  if (!isUnlocked(doc, name)) return 'locked';
  if (bestOf(doc, name) >= MASTERED_PER_MINUTE) return 'mastered';
  return practised(doc, name) ? 'learning' : 'new';
}

export interface PathChord {
  name: ChordName;
  state: ChordState;
  best: number;
}

export function pathStates(doc: ChordProgressDoc, path: readonly ChordName[]): PathChord[] {
  return path.map((name) => ({ name, state: chordState(doc, name), best: bestOf(doc, name) }));
}

export function masteredChords(doc: ChordProgressDoc): Set<ChordName> {
  return new Set(CHORD_NAMES.filter((n) => chordState(doc, n) === 'mastered'));
}

/** Keeps each chord's stored state in step with the rules (for anyone reading the file). */
function withStates(doc: ChordProgressDoc): ChordProgressDoc {
  return {
    ...doc,
    chords: doc.chords.map((c) => ({ ...c, state: chordState(doc, c.name as ChordName) })),
  };
}

// ---------------------------------------------------------------- recording practice

export interface SessionStrums {
  /** Strums judged per chord, and how many were clean. */
  counts: Partial<Record<ChordName, { strums: number; clean: number }>>;
  /** Measured change times (ms) per pair key. */
  changes: Record<string, number[]>;
}

export function emptySession(): SessionStrums {
  return { counts: {}, changes: {} };
}

/** Adds a session's strums and change times to the document. */
export function recordSession(
  doc: ChordProgressDoc,
  session: SessionStrums,
  now: Date = new Date(),
): ChordProgressDoc {
  const chords = [...doc.chords];
  for (const [name, c] of Object.entries(session.counts) as [
    ChordName,
    { strums: number; clean: number },
  ][]) {
    if (!c.strums) continue;
    const i = chords.findIndex((x) => x.name === name);
    const old: ChordProgress =
      i >= 0 ? chords[i]! : { name, bestPerMinute: 0, cleanRate: 0, state: 'new', strums: 0 };
    // A running average over strums, started from the first session's own rate.
    let rate = old.strums ? old.cleanRate : c.clean / c.strums;
    if (old.strums) {
      for (let k = 0; k < c.strums; k++) {
        const x = k < c.clean ? 1 : 0;
        rate += CLEAN_RATE_STEP * (x - rate);
      }
    }
    const next: ChordProgress = {
      ...old,
      cleanRate: Math.round(rate * 1000) / 1000,
      strums: (old.strums ?? 0) + c.strums,
      lastPracticedAt: now.toISOString(),
    };
    if (i >= 0) chords[i] = next;
    else chords.push(next);
  }
  const pairs = [...(doc.pairs ?? [])];
  for (const [key, times] of Object.entries(session.changes)) {
    if (!times.length) continue;
    const [a, b] = key.split('|') as [string, string];
    if (a === b) continue; // not a change (see drill.ts)
    const mean = times.reduce((s, t) => s + t, 0) / times.length;
    const i = pairs.findIndex((p) => pairKey(p.a, p.b) === key);
    if (i >= 0) {
      const old = pairs[i]!;
      const ms = old.changeMs === null ? mean : 0.6 * old.changeMs + 0.4 * mean;
      pairs[i] = { ...old, changeMs: Math.round(ms) };
    } else {
      pairs.push({ a, b, best: 0, tries: [], changeMs: Math.round(mean) });
    }
  }
  return withStates({ ...doc, chords, pairs });
}

/** Saves a one-minute changes count for a pair; updates both chords' best. */
export function recordOneMinute(
  doc: ChordProgressDoc,
  a: ChordName,
  b: ChordName,
  count: number,
  now: Date = new Date(),
): ChordProgressDoc {
  if (a === b) return doc; // a change needs two different chords
  const pairs = [...(doc.pairs ?? [])];
  const i = pairs.findIndex((p) => pairKey(p.a, p.b) === pairKey(a, b));
  const old: PairProgress = i >= 0 ? pairs[i]! : { a, b, best: 0, tries: [], changeMs: null };
  const next: PairProgress = {
    ...old,
    best: Math.max(old.best, count),
    tries: [...old.tries, count].slice(-TRIES_KEPT),
  };
  if (i >= 0) pairs[i] = next;
  else pairs.push(next);
  const chords = [...doc.chords];
  for (const name of [a, b]) {
    const j = chords.findIndex((c) => c.name === name);
    const c: ChordProgress =
      j >= 0 ? chords[j]! : { name, bestPerMinute: 0, cleanRate: 0, state: 'new', strums: 0 };
    const updated = {
      ...c,
      bestPerMinute: Math.max(c.bestPerMinute, count),
      lastPracticedAt: now.toISOString(),
    };
    if (j >= 0) chords[j] = updated;
    else chords.push(updated);
  }
  // M5: the day's best per chord, for the Progress chart.
  let withBests: ChordProgressDoc = { ...doc, chords, pairs };
  for (const name of [a, b]) withBests = recordChordBest(withBests, localDay(now), name, count);
  return withStates(withBests);
}

// ---------------------------------------------------------------- today's plan

export interface TodaysPlan {
  /** The chord with the lowest clean rate (or the newest one to learn). */
  weakest: ChordName;
  /** The pair with the slowest changes (or the first pair to learn). */
  pair: [ChordName, ChordName];
  /** The drill set: the weakest chord, then the pair, then a mix of them. */
  set: ChordName[];
  /** "E, then A to D"; "Practise D" if the set is one chord. */
  title: string;
  /** Why these chords, one sentence: "A rings clean least often, and D to E is your slowest change." */
  reason: string;
  song: SongStatus | null;
}

/** The unlocked chords, in path order (open chords, then power chords). */
export function unlockedChords(doc: ChordProgressDoc): ChordName[] {
  return [...OPEN_PATH, ...POWER_PATH].filter((n) => isUnlocked(doc, n));
}

/** "E, then A to D", "A to D", or "Practise D" for one chord. */
export function planTitle(set: readonly ChordName[], pair: readonly ChordName[]): string {
  const distinct = [...new Set(pair)];
  if (distinct.length < 2) return `Practise ${set[0] ?? distinct[0] ?? 'A'}`;
  const [a, b] = distinct as [ChordName, ChordName];
  const extra = set.find((c) => c !== a && c !== b);
  return extra ? `${extra}, then ${a} to ${b}` : `${a} to ${b}`;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A song played this recently is not suggested again (unless nothing else is ready). */
const SONG_REST_DAYS = 3;

/** Local calendar day number (days since 1970 in the player's time zone). */
function dayNumber(t: Date): number {
  return Math.floor((t.getTime() - t.getTimezoneOffset() * 60_000) / 86_400_000);
}

/**
 * Today's song (validation round 2: Home suggested the same song every day). Among the
 * songs the player can play: not one played in the last few days or already completed, the
 * ones using most of the chords practised today (or today's drill set), and among those a
 * different one each day. Before any is unlocked: the closest one.
 */
export function songOfTheDay(
  doc: ChordProgressDoc,
  todaysChords: readonly ChordName[],
  now: Date,
): SongStatus | null {
  const songs = songsForPlayer(masteredChords(doc));
  const ready = songs.filter((s) => s.unlocked);
  if (!ready.length) return songs[0] ?? null;
  const today = dayNumber(now);
  const plays = new Map((doc.songs ?? []).map((p) => [p.id, p]));
  const rested = ready.filter((s) => {
    const p = plays.get(s.song.id);
    if (!p) return true;
    const at = Date.parse(p.lastPlayedAt);
    return !p.completed && !(today - dayNumber(new Date(at)) < SONG_REST_DAYS);
  });
  const pool = rested.length ? rested : ready;
  const practisedToday = new Set<string>(
    doc.chords
      .filter((c) => c.lastPracticedAt && dayNumber(new Date(c.lastPracticedAt)) === today)
      .map((c) => c.name),
  );
  const chords = practisedToday.size ? practisedToday : new Set<string>(todaysChords);
  const score = (s: SongStatus) => s.song.chords.filter((c) => chords.has(c)).length;
  const best = Math.max(...pool.map(score));
  const top = pool.filter((s) => score(s) === best);
  return top[((today % top.length) + top.length) % top.length]!;
}

export function todaysPlan(doc: ChordProgressDoc, now: Date = new Date()): TodaysPlan {
  const unlocked = unlockedChords(doc);
  const learning = unlocked.filter((n) => chordState(doc, n) !== 'mastered');
  const pool = learning.length ? learning : unlocked;

  // Weakest: the lowest clean rate among chords with enough strums; else the first new one.
  const measured = pool
    .map((n) => ({ n, c: chordOf(doc, n) }))
    .filter((x) => (x.c?.strums ?? 0) >= 5);
  const fresh = pool.find((n) => !practised(doc, n));
  let weakest: ChordName;
  let weakestWhy: string | null;
  if (measured.length) {
    measured.sort((x, y) => x.c!.cleanRate - y.c!.cleanRate);
    const worst = measured[0]!;
    weakest = fresh && worst.c!.cleanRate > 0.8 ? fresh : worst.n;
    weakestWhy =
      weakest === fresh ? `${weakest} is new to you` : `${weakest} rings clean least often`;
  } else {
    weakest = fresh ?? pool[0] ?? 'A';
    weakestWhy = fresh ? `${weakest} is new to you` : null;
  }

  // Slowest pair: among the pairs of two different unlocked, not yet mastered chords, the
  // slowest change (or the lowest count); else the newest chord with the one before it on
  // the path. Never a chord with itself (the "D to D" plan: one-chord drills used to save
  // a D|D "pair", and it was always the slowest).
  const candidates = (doc.pairs ?? []).filter(
    (p) =>
      p.a !== p.b &&
      isChordName(p.a) &&
      isChordName(p.b) &&
      unlocked.includes(p.a) &&
      unlocked.includes(p.b) &&
      Math.min(bestOf(doc, p.a), bestOf(doc, p.b)) < MASTERED_PER_MINUTE,
  );
  let pair: [ChordName, ChordName];
  let pairWhy: string;
  if (candidates.length) {
    candidates.sort((x, y) => (y.changeMs ?? 0) - (x.changeMs ?? 0) || x.best - y.best);
    const top = candidates[0]!;
    pair = [top.a as ChordName, top.b as ChordName];
    const words = `${pair[0]} to ${pair[1]}`;
    pairWhy =
      candidates.length === 1
        ? `${words} is the change you are learning`
        : top.changeMs !== null
          ? `${words} is your slowest change`
          : `${words} has your lowest count`;
  } else {
    const newest = pool[pool.length - 1] ?? 'D';
    const path = [...OPEN_PATH, ...POWER_PATH];
    const i = path.indexOf(newest);
    pair = i > 0 ? [path[i - 1]!, newest] : ['A', 'D'];
    pairWhy =
      i <= 1
        ? `${pair[0]} to ${pair[1]} is the first change to learn`
        : `${pair[0]} to ${pair[1]} brings in ${pair[1]}, your newest chord`;
  }

  const set = [...new Set<ChordName>([weakest, ...pair])];
  const title = planTitle(set, pair);
  const reason =
    pair.includes(weakest) || !weakestWhy
      ? `${capitalise(pairWhy)}.`
      : `${capitalise(weakestWhy)}, and ${pairWhy}.`;
  const song = songOfTheDay(doc, set, now);
  return { weakest, pair, set, title, reason, song };
}

/**
 * What a session added since `saved` (an earlier copy of it): so the drill can save as it
 * goes without counting anything twice.
 */
export function sessionDelta(now: SessionStrums, saved: SessionStrums): SessionStrums {
  const counts: SessionStrums['counts'] = {};
  for (const [name, c] of Object.entries(now.counts) as [
    ChordName,
    { strums: number; clean: number },
  ][]) {
    const old = saved.counts[name] ?? { strums: 0, clean: 0 };
    if (c.strums > old.strums)
      counts[name] = { strums: c.strums - old.strums, clean: c.clean - old.clean };
  }
  const changes: Record<string, number[]> = {};
  for (const [key, list] of Object.entries(now.changes)) {
    const done = saved.changes[key]?.length ?? 0;
    if (list.length > done) changes[key] = list.slice(done);
  }
  return { counts, changes };
}

/** Songs kept in the progress file (the most recent ones). */
const SONGS_KEPT = 200;

/**
 * Saves one practice of a song (M4): when it was played, the best and latest score, how
 * often, and whether it was played to the end (Home's song rotation reads these).
 */
export function recordSongPlay(
  doc: ChordProgressDoc,
  play: { id: string; title?: string; score: number; completed: boolean },
  now: Date = new Date(),
): ChordProgressDoc {
  const songs = [...(doc.songs ?? [])];
  const i = songs.findIndex((s) => s.id === play.id);
  const old = i >= 0 ? songs[i]! : undefined;
  const score = Math.max(0, Math.min(100, Math.round(play.score)));
  const next: SongPlay = {
    ...old,
    id: play.id,
    lastPlayedAt: now.toISOString(),
    completed: (old?.completed ?? false) || play.completed,
    bestScore: Math.max(old?.bestScore ?? 0, score),
    lastScore: score,
    plays: (old?.plays ?? 0) + 1,
    ...(play.title ? { title: play.title } : {}),
  };
  if (i >= 0) songs.splice(i, 1);
  songs.push(next);
  return { ...doc, songs: songs.slice(-SONGS_KEPT) };
}

export function sessionIsEmpty(s: SessionStrums): boolean {
  return !Object.keys(s.counts).length && !Object.keys(s.changes).length;
}
