import { describe, expect, it } from 'vitest';
import type { PracticeKind } from '../../../shared/store-types';
import { IDLE_GRACE_MS, PracticeClock, practiceKindOf } from './practice-clock';

function clock() {
  const saved: [PracticeKind, number][] = [];
  const c = new PracticeClock((kind, seconds) => saved.push([kind, seconds]));
  const total = () => saved.reduce((s, [, n]) => s + n, 0);
  return { c, saved, total };
}

const S = 1000;

describe('practice clock', () => {
  it('knows the practice screens', () => {
    expect(practiceKindOf('chord-drill')).toBe('drill');
    expect(practiceKindOf('one-minute')).toBe('oneMinute');
    expect(practiceKindOf('play')).toBe('song');
    expect(practiceKindOf('home')).toBeNull();
    expect(practiceKindOf('results')).toBeNull();
    expect(practiceKindOf('setup')).toBeNull();
  });

  it('counts time between signs of practice', () => {
    const { c, saved } = clock();
    c.setKind('drill', 0);
    for (let t = 0; t <= 60 * S; t += 2 * S) c.activity(t);
    c.flush(60 * S);
    expect(saved).toEqual([['drill', 60]]);
  });

  it('keeps counting a while after the last strum, then stops (idle)', () => {
    const { c, total } = clock();
    c.setKind('drill', 0);
    c.activity(0);
    c.activity(10 * S);
    // Nobody plays for ten minutes.
    c.flush(10 * 60 * S);
    expect(total()).toBe(10 + IDLE_GRACE_MS / S);
  });

  it('skips a long pause between two bursts of practice', () => {
    const { c, total } = clock();
    c.setKind('song', 0);
    c.activity(0);
    c.activity(20 * S);
    c.activity(20 * S + 5 * 60 * S); // back after a five-minute break
    c.activity(20 * S + 5 * 60 * S + 30 * S);
    c.flush(20 * S + 5 * 60 * S + 30 * S);
    expect(total()).toBe(20 + IDLE_GRACE_MS / S + 30);
  });

  it('a screen left open with nobody playing adds nothing', () => {
    const { c, saved } = clock();
    c.setKind('drill', 0);
    c.flush(30 * 60 * S, true);
    c.setKind(null, 30 * 60 * S);
    expect(saved).toEqual([]);
  });

  it('ignores activity away from the practice screens', () => {
    const { c, saved } = clock();
    c.setKind(null, 0);
    c.activity(0);
    c.activity(30 * S);
    c.flush(30 * S, true);
    expect(saved).toEqual([]);
  });

  it('saves whole seconds as it goes and the rest on leaving the screen', () => {
    const { c, saved } = clock();
    c.setKind('oneMinute', 0);
    c.activity(0);
    c.activity(2500);
    c.flush(2500);
    expect(saved).toEqual([['oneMinute', 2]]);
    expect(c.unsavedMs(2500)).toBe(500);
    c.activity(4700);
    c.setKind('drill', 4700); // leaving: 2.7 s left, the part second is dropped
    expect(saved).toEqual([
      ['oneMinute', 2],
      ['oneMinute', 2],
    ]);
    expect(c.currentKind).toBe('drill');
  });

  it('never adds time with many quick screen changes', () => {
    const { c, saved } = clock();
    let t = 0;
    c.setKind('drill', t);
    for (let i = 0; i < 100; i++) {
      c.activity(t);
      t += 600;
      c.setKind(i % 2 ? 'drill' : 'song', t);
    }
    const total = saved.reduce((s, [, sec]) => s + sec, 0);
    expect(total).toBeLessThanOrEqual(60);
  });

  it('gives each screen its own time', () => {
    const { c, saved } = clock();
    c.setKind('drill', 0);
    c.activity(0);
    c.activity(30 * S);
    c.setKind('oneMinute', 30 * S);
    for (let t = 31; t <= 91; t += 10) c.activity(t * S);
    c.setKind(null, 100 * S);
    expect(saved).toEqual([
      ['drill', 30],
      ['oneMinute', 69], // 60 s of play and 9 s of grace before leaving
    ]);
  });
});
