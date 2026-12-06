import { describe, expect, it } from 'vitest';
import { addNoise, addPluck } from '../../../../test-utils/synth';
import { Detector, type DetectorEvent, HOP } from './detector';
import { CLIP_LEVEL, measureHop } from './level';

const SR = 48000;

function feed(d: Detector, x: Float32Array, startFrame: number, block = 128): DetectorEvent[] {
  const events: DetectorEvent[] = [];
  for (let s = 0; s < x.length; s += block) {
    events.push(...d.push(x.subarray(s, Math.min(x.length, s + block)), startFrame + s));
  }
  return events;
}

describe('detector', () => {
  it('measures level and clipping per hop', () => {
    const hop = new Float32Array(HOP).fill(0.1);
    hop[3] = 1;
    hop[4] = -CLIP_LEVEL;
    const l = measureHop(hop);
    expect(l.peakDb).toBeCloseTo(0, 5);
    expect(l.clipped).toBe(2);
    expect(measureHop(new Float32Array(HOP).fill(0.1)).rmsDb).toBeCloseTo(-20, 5);
  });

  it('stamps onsets with capture-clock frames, wherever the stream starts', () => {
    const x = new Float32Array(SR * 2);
    addNoise(x, 1e-4);
    addPluck(x, SR, 1.0, { hz: 82.41, amplitude: 0.2 });
    const start = 123_456_789;
    const onsets = feed(new Detector({ sampleRate: SR }), x, start).filter(
      (e) => e.type === 'onset',
    );
    expect(onsets).toHaveLength(1);
    expect(Math.abs(onsets[0]!.frame - (start + SR))).toBeLessThan(SR * 0.002);
  });

  it('fills a short gap with silence so later frames stay exact', () => {
    const x = new Float32Array(SR * 2);
    addNoise(x, 1e-4);
    addPluck(x, SR, 1.5, { hz: 82.41, amplitude: 0.2 });
    const d = new Detector({ sampleRate: SR });
    // Drop 10 render quanta (1280 samples) half a second in.
    const events = [
      ...feed(d, x.subarray(0, SR / 2), 0),
      ...feed(d, x.subarray(SR / 2 + 1280), SR / 2 + 1280),
    ];
    const onsets = events.filter((e) => e.type === 'onset');
    expect(onsets).toHaveLength(1);
    expect(Math.abs(onsets[0]!.frame - 1.5 * SR)).toBeLessThan(SR * 0.002);
  });

  it('reports clipping and level every few hops', () => {
    const x = new Float32Array(SR / 2).fill(0.5);
    x[1000] = 1;
    const levels = feed(new Detector({ sampleRate: SR }), x, 0).filter((e) => e.type === 'level');
    expect(levels.length).toBe(Math.floor(SR / 2 / HOP / 4));
    expect(levels.reduce((n, e) => n + (e.type === 'level' ? e.clipped : 0), 0)).toBe(1);
  });
});
