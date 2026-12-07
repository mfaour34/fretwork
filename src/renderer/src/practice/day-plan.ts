// Home's "today's plan" with minutes (plan M5): today's chords (the weakest chord and the
// slowest pair, from todaysPlan) and a song, fitted into about 15 minutes. Pure.

import { hrefFor } from '../app/routes';
import { setParam } from '../music/sets';
import type { TodaysPlan } from './progress';

/** The day's practice, in minutes. */
export const PLAN_MINUTES = 15;

/** Minutes per step when a song is ready: chords, one-minute changes, the song. */
const WITH_SONG = { drill: 8, oneMinute: 1, song: 6 } as const;
/** No song ready yet: the song's time goes to the chords (more drill, three tries). */
const WITHOUT_SONG = { drill: 12, oneMinute: 3 } as const;

export interface PlanStep {
  kind: 'drill' | 'one-minute' | 'song';
  title: string;
  /** "8 min · repeat until clean" */
  detail: string;
  minutes: number;
  href: string;
}

export interface DayPlan {
  steps: PlanStep[];
  /** The steps' minutes added up (PLAN_MINUTES). */
  minutes: number;
  /** A song coming up, when none is ready yet: "Next song: Happy Birthday, once you master G, D and C." */
  later: string | null;
}

/** "G", "G and D", "G, D and C" */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function dayPlan(plan: TodaysPlan): DayPlan {
  const song = plan.song;
  const ready = song?.unlocked === true;
  const m = ready ? WITH_SONG : WITHOUT_SONG;
  const steps: PlanStep[] = [
    {
      kind: 'drill',
      title: `Chords: ${plan.title}`,
      detail: `${m.drill} min · repeat until clean`,
      minutes: m.drill,
      href: `#/chord-drill?set=${setParam(plan.set)}`,
    },
    {
      kind: 'one-minute',
      title: `One-minute changes: ${plan.pair[0]} and ${plan.pair[1]}`,
      detail:
        m.oneMinute === 1
          ? '1 min · count your clean changes'
          : `${m.oneMinute} min · ${m.oneMinute} tries, count your clean changes`,
      minutes: m.oneMinute,
      href: `#/one-minute?pair=${setParam(plan.pair)}`,
    },
  ];
  if (song && ready) {
    steps.push({
      kind: 'song',
      title: `Song: ${song.song.title}`,
      detail: `${WITH_SONG.song} min · ${
        song.song.source === 'lesson' ? 'a lesson in the app' : 'bring your Guitar Pro file'
      }`,
      minutes: WITH_SONG.song,
      href:
        song.song.source === 'lesson'
          ? `${hrefFor('play')}?lesson=${song.song.id}`
          : hrefFor('import'),
    });
  }
  const later =
    song && !ready
      ? `Next song: ${song.song.title}, once you master ${listWords(song.needs)}.`
      : null;
  return { steps, minutes: steps.reduce((s, x) => s + x.minutes, 0), later };
}

/** Home's line under "Welcome back". */
export function planIntro(minutesToday: number): string {
  if (minutesToday <= 0) return `Today's practice takes about ${PLAN_MINUTES} minutes.`;
  if (minutesToday >= PLAN_MINUTES)
    return `You've practised ${minutesToday} minutes today. Well done: anything more is a bonus.`;
  return `Today's practice takes about ${PLAN_MINUTES} minutes. You've done ${minutesToday} so far.`;
}
