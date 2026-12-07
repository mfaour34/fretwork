// Practice over time (M5), kept in the progress file: active practice seconds per day and
// kind, and each chord's best one-minute count per day. Pure: the Progress screen, Home and
// the practice clock read and change the document through these.

import type {
  ChordBestDay,
  ChordProgressDoc,
  PracticeDay,
  PracticeKind,
} from '../../../shared/store-types';
import { PRACTICE_KINDS } from '../../../shared/store-types';

/** Days of practice time kept in the file (a little over a year). */
const DAYS_KEPT = 400;
/** Chord-best entries kept (one per chord per day practised). */
const BESTS_KEPT = 1500;

/** The local calendar date, "2026-12-07". */
export function localDay(t: Date): string {
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, '0');
  const d = String(t.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** "2026-12-07" → a local Date at noon (safe from daylight-saving edges). */
export function dateOfDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

/** The local days ending with `now`'s, oldest first. */
export function lastDays(now: Date, count: number): string[] {
  const days: string[] = [];
  for (let k = count - 1; k >= 0; k--) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() - k, 12);
    days.push(localDay(t));
  }
  return days;
}

/** Adds active practice time to a day (whole seconds; nothing for less than one). */
export function addPracticeTime(
  doc: ChordProgressDoc,
  day: string,
  kind: PracticeKind,
  seconds: number,
): ChordProgressDoc {
  const add = Math.round(seconds);
  if (!(add > 0)) return doc;
  const practice = [...(doc.practice ?? [])];
  const i = practice.findIndex((p) => p.day === day);
  const old: PracticeDay = i >= 0 ? practice[i]! : { day, seconds: {} };
  const next: PracticeDay = {
    day,
    seconds: { ...old.seconds, [kind]: (old.seconds[kind] ?? 0) + add },
  };
  if (i >= 0) practice[i] = next;
  else practice.push(next);
  practice.sort((a, b) => a.day.localeCompare(b.day));
  return { ...doc, practice: practice.slice(-DAYS_KEPT) };
}

export function daySeconds(p: PracticeDay | undefined): number {
  if (!p) return 0;
  return PRACTICE_KINDS.reduce((s, k) => s + (p.seconds[k] ?? 0), 0);
}

export interface DayMinutes {
  day: string;
  /** Whole minutes, rounded; a day with any practice shows at least 1. */
  minutes: number;
  seconds: number;
  byKind: Record<PracticeKind, number>;
  isToday: boolean;
}

/** Practice minutes for each of the last `count` days, oldest first (empty days included). */
export function minutesByDay(doc: ChordProgressDoc, now: Date, count = 14): DayMinutes[] {
  const byDay = new Map((doc.practice ?? []).map((p) => [p.day, p]));
  const today = localDay(now);
  return lastDays(now, count).map((day) => {
    const p = byDay.get(day);
    const seconds = daySeconds(p);
    return {
      day,
      seconds,
      minutes: seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0,
      byKind: {
        drill: p?.seconds.drill ?? 0,
        oneMinute: p?.seconds.oneMinute ?? 0,
        song: p?.seconds.song ?? 0,
      },
      isToday: day === today,
    };
  });
}

/** Minutes practised today (rounded down, so the count never runs ahead of the clock). */
export function minutesToday(doc: ChordProgressDoc, now: Date): number {
  const p = (doc.practice ?? []).find((x) => x.day === localDay(now));
  return Math.floor(daySeconds(p) / 60);
}

export interface WeekSummary {
  /** Minutes in the last 7 days, today included. */
  minutes: number;
  /** Days with any practice in the last 7. */
  days: number;
  /** Days in a row with practice, ending today (or yesterday, if today has none yet). */
  streak: number;
}

export function weekSummary(doc: ChordProgressDoc, now: Date): WeekSummary {
  const days = minutesByDay(doc, now, 7);
  const seconds = days.reduce((s, d) => s + d.seconds, 0);
  const practised = new Set(
    (doc.practice ?? []).filter((p) => daySeconds(p) > 0).map((p) => p.day),
  );
  const recent = lastDays(now, DAYS_KEPT).reverse();
  let k = practised.has(recent[0]!) ? 0 : 1;
  let streak = 0;
  while (k < recent.length && practised.has(recent[k]!)) {
    streak++;
    k++;
  }
  const daysPractised = days.filter((d) => d.seconds > 0).length;
  return {
    // A day with any practice shows at least 1 minute in the chart, so the week does too.
    minutes: Math.max(daysPractised > 0 ? 1 : 0, Math.round(seconds / 60)),
    days: daysPractised,
    streak,
  };
}

// ---------------------------------------------------------------- chord bests over time

/** Notes a one-minute count for a chord on a day (keeps the day's best). */
export function recordChordBest(
  doc: ChordProgressDoc,
  day: string,
  chord: string,
  count: number,
): ChordProgressDoc {
  if (!(count > 0)) return doc;
  const bests = [...(doc.chordBests ?? [])];
  const i = bests.findIndex((b) => b.day === day && b.chord === chord);
  if (i >= 0) {
    if (bests[i]!.best >= count) return doc;
    bests[i] = { ...bests[i]!, best: count };
  } else {
    bests.push({ day, chord, best: count });
  }
  return { ...doc, chordBests: bests.slice(-BESTS_KEPT) };
}

export interface ChordSeries {
  chord: string;
  /** The day's best counts, oldest first. */
  points: ChordBestDay[];
  /** The best count ever (including any from before the chart started). */
  best: number;
}

/**
 * Each chord's best one-minute count per day, for chords with a count, in `order` (the
 * chord path). `bestOf` gives the all-time best, which may predate the chart (M3 files).
 */
export function chordSeries(
  doc: ChordProgressDoc,
  order: readonly string[],
  bestOf: (name: string) => number,
): ChordSeries[] {
  const out: ChordSeries[] = [];
  for (const chord of order) {
    const points = (doc.chordBests ?? [])
      .filter((b) => b.chord === chord)
      .sort((a, b) => a.day.localeCompare(b.day));
    const best = Math.max(bestOf(chord), ...points.map((p) => p.best), 0);
    if (points.length || best > 0) out.push({ chord, points, best });
  }
  return out;
}

// ---------------------------------------------------------------- song bests

export interface SongBest {
  id: string;
  title: string;
  best: number | null;
  last: number | null;
  plays: number;
  completed: boolean;
  lastPlayedAt: string;
}

/** Songs played, the most recent first. */
export function songBests(doc: ChordProgressDoc, titleOf: (id: string) => string): SongBest[] {
  return [...(doc.songs ?? [])]
    .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
    .map((s) => ({
      id: s.id,
      title: s.title ?? titleOf(s.id),
      best: s.bestScore ?? null,
      last: s.lastScore ?? null,
      plays: s.plays ?? 1,
      completed: s.completed ?? false,
      lastPlayedAt: s.lastPlayedAt,
    }));
}

// ---------------------------------------------------------------- words

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "Mon" */
export function weekdayOf(day: string): string {
  return WEEKDAYS[dateOfDay(day).getDay()]!;
}

/** "7 December" */
export function dayAndMonth(day: string): string {
  const t = dateOfDay(day);
  return `${t.getDate()} ${MONTHS[t.getMonth()]}`;
}

/** "1 minute", "12 minutes" */
export function minutesText(m: number): string {
  return `${m} minute${m === 1 ? '' : 's'}`;
}
