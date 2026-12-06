// Latency calibration (Setup step 3): the player plucks the thickest string on 8 clicks
// scheduled on the capture clock. Each click gets at most one onset; the average delay
// is the input's latency and the spread is its jitter. Matching follows matchToClicks()
// in spikes/03-clock/public/analysis.js.

import { mean, median, robustSd, sd } from './stats';

export interface ClickMatch {
  /** Index of the click. */
  k: number;
  /** Onset time, seconds on the capture clock. */
  t: number;
  /** Onset minus click, seconds. */
  off: number;
}

/**
 * Matches onsets to clicks (both in capture-clock seconds). Each click gets at most one
 * onset: the one closest to the typical offset, within ±0.3 beat of it. Clicks before
 * `from` (the count-in) are ignored.
 */
export function matchToClicks(
  onsetTimes: readonly number[],
  clicks: readonly number[],
  { beatS, from = 0 }: { beatS: number; from?: number },
): { matches: ClickMatch[]; typicalS: number } {
  if (!clicks.length) return { matches: [], typicalS: NaN };
  const nearest = onsetTimes.map((t) => {
    let k = 0;
    let best = Infinity;
    for (let c = 0; c < clicks.length; c++) {
      const d = Math.abs(t - clicks[c]!);
      if (d < best) {
        best = d;
        k = c;
      }
    }
    return { t, k, off: t - clicks[k]! };
  });
  const playing = nearest.filter((m) => m.k >= from);
  if (!playing.length) return { matches: [], typicalS: NaN };
  // The typical offset can be up to half a beat either way: take the densest 0.2-beat window.
  const offs = playing.map((m) => m.off).sort((a, b) => a - b);
  let bestCount = 0;
  let typical = offs[0]!;
  for (let i = 0, j = 0; i < offs.length; i++) {
    while (offs[j]! < offs[i]! - 0.1 * beatS) j++;
    if (i - j + 1 > bestCount) {
      bestCount = i - j + 1;
      typical = median(offs.slice(j, i + 1));
    }
  }
  const byK = new Map<number, ClickMatch>();
  for (const m of playing) {
    if (Math.abs(m.off - typical) > 0.3 * beatS) continue;
    const prev = byK.get(m.k);
    if (!prev || Math.abs(m.off - typical) < Math.abs(prev.off - typical)) byK.set(m.k, m);
  }
  return { matches: [...byK.values()].sort((a, b) => a.k - b.k), typicalS: typical };
}

/** Clicks the player must hit. */
export const CALIBRATION_CLICKS = 8;
/** Quieter clicks before them, so the first one isn't a surprise. */
export const COUNT_IN_CLICKS = 4;
export const CALIBRATION_BPM = 90;
/** Fewer matched clicks than this and the run is repeated. */
export const MIN_MATCHED = 6;
/**
 * Most spread allowed before asking for another run, by input. The spread includes the
 * player's own timing; spike 3's targets for the system were 10 ms (USB) and 20 ms (mic),
 * so these leave room for a beginner's hand.
 */
export const MAX_JITTER_MS = { 'usb-amp': 25, mic: 35 } as const;

export type CalibrationOutcome =
  | { ok: true; latencyMs: number; jitterMs: number; matched: number; matchedClicks: number[] }
  | {
      ok: false;
      reason: 'too-few' | 'uneven';
      matched: number;
      jitterMs: number | null;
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
    bpm = CALIBRATION_BPM,
    countIn = COUNT_IN_CLICKS,
    minMatched = MIN_MATCHED,
    maxJitterMs,
  }: { bpm?: number; countIn?: number; minMatched?: number; maxJitterMs: number },
): CalibrationOutcome {
  const beatS = 60 / bpm;
  const { matches } = matchToClicks(onsetTimes, clicks, { beatS, from: countIn });
  const offsMs = matches.map((m) => m.off * 1000);
  const spread = robustSd(offsMs);
  const kept = matches.filter(
    (_, i) => offsMs.length < 3 || Math.abs(offsMs[i]! - median(offsMs)) <= 3 * spread + 1,
  );
  const keptMs = kept.map((m) => m.off * 1000);
  const matchedClicks = matches.map((m) => m.k - countIn);
  if (kept.length < minMatched) {
    return {
      ok: false,
      reason: 'too-few',
      matched: kept.length,
      jitterMs: kept.length >= 2 ? sd(keptMs) : null,
      matchedClicks,
    };
  }
  const jitterMs = sd(keptMs);
  if (jitterMs > maxJitterMs) {
    return { ok: false, reason: 'uneven', matched: kept.length, jitterMs, matchedClicks };
  }
  return { ok: true, latencyMs: mean(keptMs), jitterMs, matched: kept.length, matchedClicks };
}
