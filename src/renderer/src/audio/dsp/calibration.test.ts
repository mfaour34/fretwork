// Latency calibration on synthetic plucks: a known latency and jitter must come back out
// of the whole pipeline (detector onsets → click matching → statistics).

import { describe, expect, it } from 'vitest';
import { addNoise, addPluck } from '../../../../test-utils/synth';
import { analyseRecording } from './analyse';
import {
  COUNT_IN_CLICKS,
  LATENCY_RANGE_MS,
  calibrate,
  clickTimes,
  matchClicks,
  retryMessage,
} from './calibration';
import { mean, sd } from './stats';

const SR = 48000;
const START_S = 0.8;

/** Plucks of the thickest string at each click + latency + the given offsets (ms). */
function run(latencyMs: number, offsetsMs: (number | null)[]) {
  const clicks = clickTimes(START_S);
  const out = new Float32Array(Math.round((clicks[clicks.length - 1]! + 1.2) * SR));
  addNoise(out, 1e-4);
  offsetsMs.forEach((off, i) => {
    if (off === null) return;
    const t = clicks[COUNT_IN_CLICKS + i]! + (latencyMs + off) / 1000;
    addPluck(out, SR, t, { hz: 82.41, amplitude: 0.1, decayS: 0.15 });
  });
  const onsets = analyseRecording(out, SR).onsets.map((o) => o.timeS);
  return { clicks, onsets };
}

describe('calibration', () => {
  it('recovers a known latency and jitter', () => {
    const offsets = [6, -4, 9, -7, 2, -10, 5, -1];
    const { clicks, onsets } = run(45, offsets);
    expect(onsets).toHaveLength(8);
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.matched).toBe(8);
    expect(result.latencyMs).toBeCloseTo(45 + mean(offsets), 0);
    expect(Math.abs(result.jitterMs - sd(offsets))).toBeLessThan(1);
  });

  it('recovers a long mic-like latency too', () => {
    const offsets = [12, -15, 3, 18, -9, 0, -6, 14];
    const { clicks, onsets } = run(160, offsets);
    const result = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Math.abs(result.latencyMs - (160 + mean(offsets)))).toBeLessThan(1.5);
    expect(Math.abs(result.jitterMs - sd(offsets))).toBeLessThan(1.5);
  });

  it('leaves out one wild pluck', () => {
    const offsets = [3, -2, 4, -3, 150, 1, -4, 2];
    const { clicks, onsets } = run(30, offsets);
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.matched).toBe(7);
    const kept = offsets.filter((o) => o !== 150);
    expect(Math.abs(result.latencyMs - (30 + mean(kept)))).toBeLessThan(1);
  });

  it('rejects a run with too few plucks on the click', () => {
    const { clicks, onsets } = run(40, [0, 3, null, -2, null, null, 4, 1]);
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result).toMatchObject({ ok: false, reason: 'too-few', matched: 5 });
  });

  it('rejects a run with no plucks at all', () => {
    const { clicks, onsets } = run(40, Array(8).fill(null));
    expect(onsets).toEqual([]);
    expect(calibrate(onsets, clicks, { maxJitterMs: 25 })).toMatchObject({
      ok: false,
      reason: 'too-few',
      matched: 0,
    });
  });

  it('rejects uneven plucks (jitter too high)', () => {
    const { clicks, onsets } = run(60, [40, -45, 35, -50, 45, -40, 50, -35]);
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result).toMatchObject({ ok: false, reason: 'uneven' });
    if (!result.ok) expect(result.jitterMs).toBeGreaterThan(25);
  });

  it('ignores sounds during the count-in', () => {
    const clicks = clickTimes(0);
    const onsets = clicks.map((t) => t + 0.05);
    const matches = matchClicks(onsets, clicks, { from: COUNT_IN_CLICKS });
    expect(matches.map((m) => m.k)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('matches each click once, to the first pluck after it', () => {
    const clicks = clickTimes(0);
    const onsets = clicks.slice(COUNT_IN_CLICKS).flatMap((t) => [t + 0.04, t + 0.2]);
    const matches = matchClicks(onsets, clicks, { from: COUNT_IN_CLICKS });
    expect(matches).toHaveLength(8);
    for (const m of matches) expect(m.off).toBeCloseTo(0.04, 6);
  });

  // M2 validation: matching to the nearest click turned a true 380 ms into -287 ms.
  it.each([380, 450])('recovers a long latency of %i ms (Bluetooth headphones)', (latency) => {
    const offsets = [6, -4, 9, -7, 2, -10, 5, -1];
    const { clicks, onsets } = run(latency, offsets);
    const result = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Math.abs(result.latencyMs - (latency + mean(offsets)))).toBeLessThan(1.5);
    expect(Math.abs(result.jitterMs - sd(offsets))).toBeLessThan(1.5);
  });

  it('never saves a wrong-sign latency, whatever the true delay', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5, -1];
    // Up to 600 ms (MATCH_LATE_S); beyond that a pluck would sit nearer the next click.
    for (let latency = -50; latency <= 600; latency += 10) {
      const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (latency + j) / 1000);
      const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
      if (r.ok) expect(Math.abs(r.latencyMs - (latency + mean(jitter)))).toBeLessThan(0.01);
      else expect(latency < -50 + 10 || latency > LATENCY_RANGE_MS.max - 10).toBe(true);
    }
  });

  it('rejects a latency out of range, kindly, suggesting wired headphones', () => {
    const clicks = clickTimes(1);
    const onsets = clicks.slice(COUNT_IN_CLICKS).map((t, i) => t + 0.55 + (i % 2) * 0.004);
    const result = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(result).toMatchObject({ ok: false, reason: 'too-late' });
    expect(retryMessage(result)).toMatch(/Bluetooth/);
    expect(retryMessage(result)).toMatch(/wired headphones/);
  });

  it('copes with an eager player (count-in plucks) and a double pluck', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5, -1];
    const onsets = [
      ...clicks.slice(0, COUNT_IN_CLICKS).map((t) => t + 0.05),
      ...clicks.slice(COUNT_IN_CLICKS).map((t, i) => t + 0.05 + jitter[i]! / 1000),
      clicks[6]! + 0.2,
    ];
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.latencyMs).toBeCloseTo(50 + mean(jitter), 6);
  });

  it('has a kind message for every way a run can fail', () => {
    const base = { ok: false as const, matched: 3, jitterMs: 40, latencyMs: 30, matchedClicks: [] };
    for (const reason of ['too-few', 'uneven', 'too-late', 'too-early'] as const) {
      const text = retryMessage({ ...base, reason });
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/wrong/i);
    }
  });
});
