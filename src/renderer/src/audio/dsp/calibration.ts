// Latency calibration (Setup step 3). Two ways:
// - plucks (amp, or a mic with headphones): the player plucks the thickest string on 8
//   clicks scheduled on the capture clock;
// - loopback (a mic with speakers): the player stays quiet and the mic hears the clicks
//   themselves, which measures the system's delay without the player's own timing.
// Each click gets at most one sound; the average delay is the input's latency and the
// spread is its jitter.
//
// Matching, in two steps:
// 1. The lag: the one delay from -150 to +750 ms (past one beat) that lines up the most
//    sounds with the clicks (within ±40 ms), so the whole train is matched at once.
//    Spike 3 matched each onset to its nearest click, which fails beyond half a beat (a
//    true 380 ms came out as -287 ms); M2's first fix (the first onset after each click) took a player 80 ms early
//    for one 586 ms late. Regular clicks repeat every beat, so a lag and the lag one beat
//    away fit equally well except at the ends of the run; the clicks outside the count-in
//    decide, and a tie goes to the delay nearer a typical one.
// 2. Each click then takes the sound nearest to click + lag, within ±120 ms.

import { mean, median, robustSd, sd } from './stats';

export interface ClickMatch {
  /** Index of the click. */
  k: number;
  /** Sound (onset) time, seconds on the capture clock. */
  t: number;
  /** Sound minus click, seconds. */
  off: number;
}

/** The lag search range (s): past a beat (667 ms), so a delay of about one beat is seen as
 * late (and refused), not as early. */
export const LAG_MIN_S = -0.15;
export const LAG_MAX_S = 0.75;
/** A sound within this of click + lag counts towards that lag (s). */
const LAG_TOLERANCE_S = 0.04;
/** After the lag is found, a click takes a sound within this of click + lag (s). */
const MATCH_TOLERANCE_S = 0.12;
/** Ties between lags go to the one nearest this (s). */
const TYPICAL_LAG_S = 0.1;

/** The single delay that lines up the most sounds with clicks[from...] (s), or null. */
/** How many of the target clicks have a sound within LAG_TOLERANCE_S of click + lag. */
function lagCount(times: readonly number[], targets: readonly number[], lag: number): number {
  let count = 0;
  for (const c of targets) {
    if (times.some((t) => Math.abs(t - c - lag) <= LAG_TOLERANCE_S)) count++;
  }
  return count;
}

/**
 * True when the lag one beat earlier or later lines up as many sounds as the best one, so
 * which click each pluck belongs to can't be told: a delay of most of a beat with the last
 * pluck missing, or with plucks during the count-in. Better to ask again than to save a
 * delay that is a whole beat out.
 */
export function lagIsAmbiguous(
  times: readonly number[],
  clicks: readonly number[],
  { from = 0 }: { from?: number } = {},
): boolean {
  const lag = bestLag(times, clicks, { from });
  if (lag === null || clicks.length < 2) return false;
  const targets = clicks.slice(from);
  const best = lagCount(times, targets, lag);
  const beat = clicks[1]! - clicks[0]!;
  for (const other of [lag - beat, lag + beat]) {
    if (other < LAG_MIN_S - LAG_TOLERANCE_S || other > LAG_MAX_S + LAG_TOLERANCE_S) continue;
    // A plausible (non-negative) best lag only competes with alternatives that could be
    // saved. Otherwise an amp at 30 ms with its first pluck missed looks "unclear" against
    // 30 + one beat, which is out of range anyway. A negative best lag keeps the check: it
    // may really be a delay of most of a beat seen one click early.
    const otherMs = other * 1000;
    if (lag >= 0 && (otherMs < LATENCY_RANGE_MS.min || otherMs > LATENCY_RANGE_MS.max)) continue;
    let most = 0;
    for (let d = -LAG_TOLERANCE_S; d <= LAG_TOLERANCE_S; d += 0.005) {
      most = Math.max(most, lagCount(times, targets, other + d));
    }
    if (most >= best) return true;
  }
  return false;
}

export function bestLag(
  times: readonly number[],
  clicks: readonly number[],
  { from = 0 }: { from?: number } = {},
): number | null {
  const targets = clicks.slice(from);
  let best: number | null = null;
  let bestCount = 0;
  for (let ms = Math.round(LAG_MIN_S * 1000); ms <= LAG_MAX_S * 1000; ms++) {
    const lag = ms / 1000;
    const count = lagCount(times, targets, lag);
    const better =
      count > bestCount ||
      (count === bestCount &&
        best !== null &&
        count > 0 &&
        Math.abs(lag - TYPICAL_LAG_S) < Math.abs(best - TYPICAL_LAG_S) - LAG_TOLERANCE_S * 2);
    if (better) {
      bestCount = count;
      best = lag;
    }
  }
  if (best === null) return null;
  // Centre the lag within its plateau: the median offset of the sounds it lines up.
  const offs: number[] = [];
  for (const c of targets) {
    const near = times.filter((t) => Math.abs(t - c - best!) <= LAG_TOLERANCE_S);
    if (near.length)
      offs.push(
        near.reduce((a, b) => (Math.abs(a - c - best!) <= Math.abs(b - c - best!) ? a : b)) - c,
      );
  }
  return offs.length ? median(offs) : best;
}

/**
 * Matches sounds to clicks (both in capture-clock seconds): finds the lag that lines up the
 * whole train, then each click from `from` on takes the sound nearest to click + lag.
 */
export function matchClicks(
  times: readonly number[],
  clicks: readonly number[],
  { from = 0 }: { from?: number } = {},
): ClickMatch[] {
  const lag = bestLag(times, clicks, { from });
  if (lag === null) return [];
  const used = new Set<number>();
  const out: ClickMatch[] = [];
  for (let k = from; k < clicks.length; k++) {
    const want = clicks[k]! + lag;
    let bestI = -1;
    for (let i = 0; i < times.length; i++) {
      if (used.has(i) || Math.abs(times[i]! - want) > MATCH_TOLERANCE_S) continue;
      if (bestI < 0 || Math.abs(times[i]! - want) < Math.abs(times[bestI]! - want)) bestI = i;
    }
    if (bestI < 0) continue;
    used.add(bestI);
    out.push({ k, t: times[bestI]!, off: times[bestI]! - clicks[k]! });
  }
  return out;
}

/** Clicks the player must hit. */
export const CALIBRATION_CLICKS = 8;
/** Quieter clicks before them, so the first one isn't a surprise. */
export const COUNT_IN_CLICKS = 4;
/**
 * "Skip for now": a typical delay is assumed instead (ms), and the timing window is widened
 * by `UNCALIBRATED_EXTRA_WINDOW_MS` so play-along timing stays forgiving. Wait mode doesn't
 * use the delay at all.
 */
export const UNCALIBRATED_LATENCY_MS = TYPICAL_LAG_S * 1000;
export const UNCALIBRATED_EXTRA_WINDOW_MS = 60;
/** 60 bpm: one click a second, an easy pace for a beginner. */
export const CALIBRATION_BPM = 60;
/** Fewer matched clicks than this and the run is repeated. */
export const MIN_MATCHED = 4;
/**
 * Most spread allowed before asking for another run, by method. Plucks include the player's
 * own timing; spike 3's targets for the system were 10 ms (USB) and 20 ms (mic), so these
 * leave room for a beginner's hand. Loopback has no hand in it: spike 3's system target.
 */
export const MAX_JITTER_MS = { 'usb-amp': 45, mic: 60, loopback: 8 } as const;
/**
 * Latencies outside this range are not believable (ms). Below 0: a player who plucks a
 * little ahead of each click; above 500: more than even Bluetooth headphones add.
 */
export const LATENCY_RANGE_MS = { min: -150, max: 500 } as const;

export type CalibrationOutcome =
  | { ok: true; latencyMs: number; jitterMs: number; matched: number; matchedClicks: number[] }
  | {
      ok: false;
      /** too-few: under MIN_MATCHED clicks matched; uneven: too much spread;
       * too-late / too-early: the delay is outside LATENCY_RANGE_MS; unclear: which click
       * each pluck belongs to can't be told (lagIsAmbiguous). */
      reason: 'too-few' | 'uneven' | 'too-late' | 'too-early' | 'unclear';
      matched: number;
      jitterMs: number | null;
      latencyMs: number | null;
      matchedClicks: number[];
    };

/** Click times on the capture clock for a run starting at `startS`. */
export function clickTimes(
  startS: number,
  { bpm = CALIBRATION_BPM, countIn = COUNT_IN_CLICKS, clicks = CALIBRATION_CLICKS } = {},
): number[] {
  const beat = 60 / bpm;
  return Array.from({ length: countIn + clicks }, (_, k) => startS + k * beat);
}

/**
 * Latency (mean delay) and jitter (standard deviation) of the sounds against the clicks.
 * One wild sound (beyond 3 robust SDs) is left out before the numbers are taken.
 * Plucks: the count-in clicks are skipped (`countIn`). Loopback: pass countIn 0, since
 * every click is heard.
 */
export function calibrate(
  times: readonly number[],
  clicks: readonly number[],
  {
    countIn = COUNT_IN_CLICKS,
    minMatched = MIN_MATCHED,
    maxJitterMs,
  }: { countIn?: number; minMatched?: number; maxJitterMs: number },
): CalibrationOutcome {
  const matches = matchClicks(times, clicks, { from: countIn });
  const offsMs = matches.map((m) => m.off * 1000);
  const spread = robustSd(offsMs);
  const mid = median(offsMs);
  const kept = matches.filter(
    (_, i) => offsMs.length < 3 || Math.abs(offsMs[i]! - mid) <= 3 * spread + 1,
  );
  const keptMs = kept.map((m) => m.off * 1000);
  const matchedClicks = matches.map((m) => m.k - countIn);
  const latencyMs = keptMs.length ? mean(keptMs) : null;
  const jitterMs = kept.length >= 2 ? sd(keptMs) : null;
  const fail = (
    reason: 'too-few' | 'uneven' | 'too-late' | 'too-early' | 'unclear',
  ): CalibrationOutcome => ({
    ok: false,
    reason,
    matched: kept.length,
    jitterMs,
    latencyMs,
    matchedClicks,
  });
  if (kept.length < minMatched || latencyMs === null || jitterMs === null) return fail('too-few');
  if (lagIsAmbiguous(times, clicks, { from: countIn })) return fail('unclear');
  if (latencyMs > LATENCY_RANGE_MS.max) return fail('too-late');
  if (latencyMs < LATENCY_RANGE_MS.min) return fail('too-early');
  if (jitterMs > maxJitterMs) return fail('uneven');
  return { ok: true, latencyMs, jitterMs, matched: kept.length, matchedClicks };
}

/** One kind sentence for a run that didn't work ('' for a good run). */
export function retryMessage(outcome: CalibrationOutcome, { loopback = false } = {}): string {
  if (outcome.ok) return '';
  if (loopback) {
    return outcome.reason === 'too-late'
      ? `The clicks took a long time to reach the microphone (about ${Math.round(outcome.latencyMs ?? 0)} ms). Bluetooth speakers often do this: try the computer's own speakers or wired headphones, then try again.`
      : "The microphone didn't hear the clicks clearly. Turn the speakers up a little, keep the room quiet, and try again.";
  }
  switch (outcome.reason) {
    case 'too-few':
      return outcome.matched === 0
        ? "We didn't hear the plucks. Check the level on the last step, then try again."
        : `We heard ${outcome.matched} of ${CALIBRATION_CLICKS} plucks on the click. That's fine, it takes a go or two. Try again, one pluck right on each click.`;
    case 'too-late':
      return `The sound took a long time to come back (about ${Math.round(outcome.latencyMs ?? 0)} ms). Bluetooth headphones often do this: try wired headphones or the computer's speakers, then try again.`;
    case 'too-early':
      return 'The plucks came well before the clicks. Wait for each click, then pluck, and try again.';
    case 'unclear':
      return "We couldn't tell which click each pluck went with. Try again: one firm pluck on each of the last eight clicks, and none during the first four.";
    case 'uneven':
      return 'Your plucks were a little uneven. Try again and keep them steady, it doesn’t need to be perfect.';
  }
}
