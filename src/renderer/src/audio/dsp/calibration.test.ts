// Latency calibration on synthetic plucks: a known latency and jitter must come back out
// of the whole pipeline (detector onsets → click matching → statistics).

import { describe, expect, it } from 'vitest';
import { addNoise, addPluck } from '../../../../test-utils/synth';
import { analyseRecording } from './analyse';
import {
  COUNT_IN_CLICKS,
  LATENCY_RANGE_MS,
  MAX_JITTER_MS,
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
    const { clicks, onsets } = run(40, [0, null, null, -2, null, null, 4, null]);
    const result = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(result).toMatchObject({ ok: false, reason: 'too-few', matched: 3 });
  });

  // Owner feedback (7 Dec 2026): 6 of 8 on the click at 90 bpm was too hard for a beginner.
  it('accepts four plucks on the click, with a beginner-sized spread', () => {
    const { clicks, onsets } = run(40, [25, null, -30, null, 35, null, -20, null]);
    const result = calibrate(onsets, clicks, { maxJitterMs: MAX_JITTER_MS['usb-amp'] });
    expect(result).toMatchObject({ ok: true, matched: 4 });
    if (result.ok) expect(Math.abs(result.latencyMs - 42.5)).toBeLessThan(1);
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
    // From a player 150 ms early to well past the accepted range (one beat is 1 s at 60 bpm).
    for (let latency = -140; latency <= 700; latency += 10) {
      const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (latency + j) / 1000);
      const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
      if (r.ok) expect(Math.abs(r.latencyMs - (latency + mean(jitter)))).toBeLessThan(0.01);
      else expect(latency > LATENCY_RANGE_MS.max - 10).toBe(true);
    }
  });

  // M2 re-validation: an early player was read as 586 ms late, and a true 640 ms (about one
  // beat) was saved as -27 ms.
  // M2 round-2: a true 520-667 ms with the last pluck missing, or with plucks during the
  // count-in, lined up as well one beat earlier and was saved as -147...-27 ms.
  it.each([520, 580, 640])('refuses a %i ms run whose last pluck is missing', (latency) => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (latency + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['unclear', 'too-late']).toContain(r.reason);
    if (r.latencyMs !== null && !r.ok)
      expect(r.reason === 'unclear' || r.latencyMs > 500).toBe(true);
    if (!r.ok) expect(retryMessage(r)).toMatch(/try again/i);
  });

  it.each([520, 580, 640])('refuses a %i ms run with a pluck during the count-in', (latency) => {
    const clicks = clickTimes(1);
    const jitter = [3, 6, -4, 9, -7, 2, -10, 5, -1];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS - 1 + i]! + (latency + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['unclear', 'too-late']).toContain(r.reason);
  });

  // M2 final validation: an amp-like delay with the first scored pluck missed was refused as
  // "unclear" because 30 ms + one beat fitted as well, though that is out of range.
  it.each([30, 80])('accepts a %i ms run whose first pluck is missing', (latency) => {
    const clicks = clickTimes(1);
    const jitter = [null, -4, 9, -7, 2, -10, 5, -1];
    const onsets = jitter.flatMap((j, i) =>
      j === null ? [] : [clicks[COUNT_IN_CLICKS + i]! + (latency + j) / 1000],
    );
    const r = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(Math.abs(r.latencyMs - (latency + mean([-4, 9, -7, 2, -10, 5, -1])))).toBeLessThan(
        0.01,
      );
  });

  it('accepts 480 ms with the last pluck missing (one beat earlier would be negative and out of range)', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (480 + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(r.ok).toBe(true);
  });

  it('still accepts a normal run with the last pluck missing', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (60 + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(r.ok).toBe(true);
  });

  it('handles a player 80 ms early', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5, -1];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (-80 + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 25 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.latencyMs).toBeCloseTo(-80 + mean(jitter), 6);
  });

  it('rejects a true 640 ms (about one beat) as too late, never as negative', () => {
    const clicks = clickTimes(1);
    const jitter = [6, -4, 9, -7, 2, -10, 5, -1];
    const onsets = jitter.map((j, i) => clicks[COUNT_IN_CLICKS + i]! + (640 + j) / 1000);
    const r = calibrate(onsets, clicks, { maxJitterMs: 35 });
    expect(r).toMatchObject({ ok: false, reason: 'too-late' });
    if (!r.ok) expect(r.latencyMs!).toBeGreaterThan(600);
  });

  it('mic with speakers: loopback recovers a known latency from the clicks themselves', () => {
    // The mic hears each click 137 ms later (speaker and mic delay), in webcam-mic noise.
    const latency = 0.137;
    const clicks = clickTimes(0.8);
    const x = new Float32Array(Math.round((clicks[clicks.length - 1]! + 1) * SR));
    addNoise(x, 10 ** (-66 / 20) * Math.sqrt(3));
    clicks.forEach((c, k) => {
      const start = Math.round((c + latency + (k % 3) * 0.0004) * SR);
      for (let i = 0; i < 0.04 * SR; i++) {
        const t = i / SR;
        x[start + i] =
          x[start + i]! + 0.05 * Math.exp(-t / 0.008) * Math.sin(2 * Math.PI * 1500 * t);
      }
    });
    const heard = analyseRecording(x, SR).transients;
    expect(heard).toHaveLength(clicks.length);
    const r = calibrate(heard, clicks, { countIn: 0, minMatched: 8, maxJitterMs: 8 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.latencyMs - 137.4)).toBeLessThan(1);
    expect(r.jitterMs).toBeLessThan(1);
    expect(
      retryMessage({ ...r, ok: false, reason: 'too-few', latencyMs: null }, { loopback: true }),
    ).toMatch(/speakers/);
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
    for (const reason of ['too-few', 'uneven', 'too-late', 'too-early', 'unclear'] as const) {
      const text = retryMessage({ ...base, reason });
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/wrong/i);
    }
  });
});
