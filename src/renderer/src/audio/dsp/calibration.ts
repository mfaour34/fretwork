// Latency calibration (Setup step 3): the player plucks the thickest string on 8 clicks
// scheduled on the capture clock. Each click gets at most one onset; the average delay
// is the input's latency and the spread is its jitter.
//
// Matching: each click takes the first onset from 60 ms before it to 600 ms after it.
// Spike 3 matched each onset to the nearest click, which only works while the latency is
// under half a beat: a true 380 ms (a mic with Bluetooth headphones) came out as -287 ms.
// Sound can only arrive after the click (a player may be a little early), so the window
// looks forward.

import { mean, median, robustSd, sd } from './stats';

export interface ClickMatch {
  /** Index of the click. */
  k: number;
  /** Onset time, seconds on the capture clock. */
  t: number;
  /** Onset minus click, seconds. */
  off: number;
}

/** How early a pluck may be (s). */
export const MATCH_EARLY_S = 0.06;
/** How late a pluck may arrive (s): long enough for Bluetooth headphones. */
export const MATCH_LATE_S = 0.6;

/**
 * Matches onsets to clicks (both in capture-clock seconds): each click from `from` on (the
 * count-in is skipped) takes the first onset between MATCH_EARLY_S before it and
 * MATCH_LATE_S after it, and no onset is used twice.
 */
export function matchClicks(
  onsetTimes: readonly number[],
  clicks: readonly number[],
  { from = 0 }: { from?: number } = {},
): ClickMatch[] {
  const sorted = [...onsetTimes].sort((a, b) => a - b);
  const used = new Set<number>();
  const out: ClickMatch[] = [];
  for (let k = from; k < clicks.length; k++) {
    const c = clicks[k]!;
    const i = sorted.findIndex(
      (t, j) => !used.has(j) && t >= c - MATCH_EARLY_S && t <= c + MATCH_LATE_S,
    );
    if (i < 0) continue;
    used.add(i);
    out.push({ k, t: sorted[i]!, off: sorted[i]! - c });
  }
  return out;
}

/** Clicks the player must hit. */
export const CALIBRATION_CLICKS = 8;
/** Quieter clicks before them, so the first one isn't a surprise. */
export const COUNT_IN_CLICKS = 4;
/** 90 bpm: 667 ms between clicks, more than the matching window. */
export const CALIBRATION_BPM = 90;
/** Fewer matched clicks than this and the run is repeated. */
export const MIN_MATCHED = 6;
/**
 * Most spread allowed before asking for another run, by input. The spread includes the
 * player's own timing; spike 3's targets for the system were 10 ms (USB) and 20 ms (mic),
 * so these leave room for a beginner's hand.
 */
export const MAX_JITTER_MS = { 'usb-amp': 25, mic: 35 } as const;
/** Latencies outside this range are not believable (ms). */
export const LATENCY_RANGE_MS = { min: -60, max: 500 } as const;

export type CalibrationOutcome =
  | { ok: true; latencyMs: number; jitterMs: number; matched: number; matchedClicks: number[] }
  | {
      ok: false;
      /** too-few: under MIN_MATCHED plucks on the click; uneven: too much spread;
       * too-late / too-early: the delay is outside LATENCY_RANGE_MS. */
      reason: 'too-few' | 'uneven' | 'too-late' | 'too-early';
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
 * Latency (mean delay) and jitter (standard deviation) of the plucks against the clicks.
 * One wild pluck (beyond 3 robust SDs) is left out before the numbers are taken.
 */
export function calibrate(
  onsetTimes: readonly number[],
  clicks: readonly number[],
  {
    countIn = COUNT_IN_CLICKS,
    minMatched = MIN_MATCHED,
    maxJitterMs,
  }: { countIn?: number; minMatched?: number; maxJitterMs: number },
): CalibrationOutcome {
  const matches = matchClicks(onsetTimes, clicks, { from: countIn });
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
  const fail = (reason: 'too-few' | 'uneven' | 'too-late' | 'too-early'): CalibrationOutcome => ({
    ok: false,
    reason,
    matched: kept.length,
    jitterMs,
    latencyMs,
    matchedClicks,
  });
  if (kept.length < minMatched || latencyMs === null || jitterMs === null) return fail('too-few');
  if (latencyMs > LATENCY_RANGE_MS.max) return fail('too-late');
  if (latencyMs < LATENCY_RANGE_MS.min) return fail('too-early');
  if (jitterMs > maxJitterMs) return fail('uneven');
  return { ok: true, latencyMs, jitterMs, matched: kept.length, matchedClicks };
}

/** One kind sentence for a run that didn't work ('' for a good run). */
export function retryMessage(outcome: CalibrationOutcome): string {
  if (outcome.ok) return '';
  switch (outcome.reason) {
    case 'too-few':
      return outcome.matched === 0
        ? "We didn't hear the plucks. Check the level on the last step, then try again."
        : `We heard ${outcome.matched} of ${CALIBRATION_CLICKS} plucks on the click. That's fine, it takes a go or two. Try again, one pluck right on each click.`;
    case 'too-late':
      return `The sound took a long time to come back (about ${Math.round(outcome.latencyMs ?? 0)} ms). Bluetooth headphones often do this: try wired headphones or the computer's speakers, then try again.`;
    case 'too-early':
      return 'The plucks came before the clicks. Wait for each click, then pluck, and try again.';
    case 'uneven':
      return 'Your plucks were a little uneven. Try again and keep them steady, it doesn’t need to be perfect.';
  }
}
