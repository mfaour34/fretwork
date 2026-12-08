import { describe, expect, it } from 'vitest';
import type { StringState } from '../audio/dsp/chord-analysis';
import type { ChordName } from '../music/chords';
import {
  CHANGES_CLEAN,
  HOLD_CLEAN,
  type DrillState,
  type StrumLikeResult,
  currentStep,
  drillReducer,
  initialDrill,
  lane,
  pluckedString,
  skipLabel,
  stepsFor,
  target,
} from './drill';

const H: StringState = 'heard';
function strum(
  chord: ChordName,
  verdict: StrumLikeResult['verdict'],
  extra: Partial<StrumLikeResult> = {},
): StrumLikeResult {
  return {
    chord,
    verdict,
    faultString: null,
    soundsLike: null,
    driven: false,
    strings: [H, H, H, H, H, H],
    pitch: null,
    ...extra,
  };
}

function play(s: DrillState, results: StrumLikeResult[], t0 = 10): DrillState {
  return results.reduce(
    (st, r, i) => drillReducer(st, { type: 'strum', result: r, time: t0 + i }),
    s,
  );
}

/** Picks every string of the target chord twice. */
function passStringCheck(s: DrillState): DrillState {
  const midi: Record<string, number[]> = {
    A: [45, 52, 57, 61, 64],
    D: [50, 57, 62, 66],
    E: [40, 47, 52, 56, 59, 64],
  };
  let st = s;
  for (const m of midi[target(s)]!) {
    for (let k = 0; k < 2; k++)
      st = drillReducer(st, {
        type: 'strum',
        result: strum(target(s), 'unsure', { pitch: { midi: m, cents: 3 } }),
        time: 1,
      });
  }
  return st;
}

describe('drill steps', () => {
  it('string check and hold per chord, then pairs, then the mix', () => {
    expect(stepsFor(['A', 'D', 'E']).map((s) => `${s.stage} ${s.chords.join('-')}`)).toEqual([
      'string-check A',
      'hold A',
      'string-check D',
      'hold D',
      'string-check E',
      'hold E',
      'changes A-D',
      'changes D-E',
      'changes E-A',
      'mix A-D-E',
    ]);
    expect(stepsFor(['A', 'D']).filter((s) => s.stage === 'changes')).toHaveLength(1);
    expect(stepsFor(['G']).map((s) => s.stage)).toEqual(['string-check', 'hold', 'mix']);
  });
});

describe('the drill state machine', () => {
  it('string check: each string heard twice moves on to hold', () => {
    let s = initialDrill(['A', 'D']);
    expect(currentStep(s).stage).toBe('string-check');
    s = drillReducer(s, {
      type: 'strum',
      result: strum('A', 'unsure', { pitch: { midi: 45, cents: 0 } }),
      time: 1,
    });
    expect(s.checked[1]).toBe(1);
    expect(s.feedback?.title).toBe('Heard the 2nd thickest string (A)');
    s = passStringCheck(initialDrill(['A', 'D']));
    expect(currentStep(s).stage).toBe('hold');
    expect(s.feedback?.title).toBe('Strum A on the click');
  });

  it('string check: an open string that should be fretted is named, a chord is ignored', () => {
    let s = initialDrill(['A']);
    s = drillReducer(s, {
      type: 'strum',
      result: strum('A', 'unsure', { pitch: { midi: 59, cents: 0 } }),
      time: 1,
    });
    expect(s.feedback?.title).toBe('That was the 2nd thinnest string (B), open');
    expect(s.strings[4]).toBe('miss');
    s = drillReducer(s, { type: 'strum', result: strum('A', 'clean'), time: 2 });
    expect(s.feedback?.title).toBe('Pick one string at a time');
    expect(s.checked).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('plucks are matched by pitch, with the octave fallback for weak fundamentals', () => {
    expect(pluckedString('E', { midi: 40, cents: 10 })).toEqual({ string: 0, open: false });
    // D5: read an octave above the 2nd thinnest string's D4.
    expect(pluckedString('D', { midi: 74, cents: 0 })).toEqual({ string: 4, open: false });
    expect(pluckedString('A', { midi: 61, cents: 45 })).toBeNull();
  });

  it('hold: clean strums build the streak, a fault resets it, unsure leaves it', () => {
    let s = passStringCheck(initialDrill(['A', 'D']));
    s = play(s, [strum('A', 'clean'), strum('A', 'clean'), strum('A', 'unsure')]);
    expect(s.streak).toBe(2);
    s = play(s, [strum('A', 'not-heard', { faultString: 5 })]);
    expect(s.streak).toBe(0);
    expect(s.feedback?.title).toBe('Didn’t hear the thinnest string (high E)');
    expect(s.strings[5]).toBe('miss');
    expect(s.session.counts.A).toEqual({ strums: 3, clean: 2 });
  });

  it('hold moves on after enough clean strums ("move on when clean")', () => {
    let s = passStringCheck(initialDrill(['A', 'D']));
    s = play(
      s,
      Array.from({ length: HOLD_CLEAN }, () => strum('A', 'clean')),
    );
    expect(currentStep(s)).toEqual({ stage: 'string-check', chords: ['D'] });
  });

  it('single notes count only in the string check', () => {
    const s = passStringCheck(initialDrill(['A', 'D']));
    expect(play(s, [{ ...strum('A', 'unsure'), single: true }])).toEqual(s);
  });

  it('strums judged against another chord are ignored', () => {
    const s = passStringCheck(initialDrill(['A', 'D']));
    expect(play(s, [strum('D', 'clean')])).toEqual(s);
  });

  it('changes: each clean chord flips to the other and times the change', () => {
    let s = initialDrill(['A', 'D']);
    while (currentStep(s).stage !== 'changes') s = drillReducer(s, { type: 'skip' });
    expect(target(s)).toBe('A');
    s = drillReducer(s, { type: 'strum', result: strum('A', 'clean'), time: 100 });
    expect(target(s)).toBe('D');
    expect(lane(s)).toEqual({ past: 'A', now: 'D', next: ['A', 'D', 'A', 'D'] });
    s = drillReducer(s, {
      type: 'strum',
      result: strum('D', 'sounds-like', { soundsLike: 'A' }),
      time: 101,
    });
    expect(s.feedback?.title).toBe('That sounded like A');
    s = drillReducer(s, { type: 'strum', result: strum('D', 'clean'), time: 101.8 });
    expect(target(s)).toBe('A');
    expect(s.session.changes['A|D']).toEqual([expect.closeTo(1800, 3)]);
    for (let k = 2; k < CHANGES_CLEAN; k++)
      s = drillReducer(s, { type: 'strum', result: strum(target(s), 'clean'), time: 102 + k });
    expect(currentStep(s).stage).toBe('mix');
  });

  it('"on the beat": the chord changes every bar; hold lasts four bars', () => {
    let s = initialDrill(['A', 'D'], 'beat');
    s = drillReducer(s, { type: 'skip' }); // to hold A
    for (let b = 0; b < 15; b++) s = drillReducer(s, { type: 'beat', time: b });
    expect(currentStep(s).stage).toBe('hold');
    s = drillReducer(s, { type: 'beat', time: 15 });
    expect(currentStep(s)).toEqual({ stage: 'string-check', chords: ['D'] });
    while (currentStep(s).stage !== 'changes') s = drillReducer(s, { type: 'skip' });
    for (let b = 0; b < 4; b++) s = drillReducer(s, { type: 'beat', time: 20 + b });
    expect(target(s)).toBe('D');
    // A clean D after the bar line times the change from the bar line.
    s = drillReducer(s, { type: 'strum', result: strum('D', 'clean'), time: 23.5 });
    expect(s.session.changes['A|D']).toEqual([expect.closeTo(500, 3)]);
    expect(target(s)).toBe('D');
  });

  it('on the beat, a strum just before the change counts for the chord it was played for (validation round 2)', () => {
    let s = initialDrill(['A', 'D'], 'beat');
    while (currentStep(s).stage !== 'changes') s = drillReducer(s, { type: 'skip' });
    for (let b = 0; b < 4; b++) s = drillReducer(s, { type: 'beat', time: 20 + b });
    expect(target(s)).toBe('D');
    // The last A of the bar, played at 22.8 s, is judged (against A) after the change.
    s = drillReducer(s, { type: 'strum', result: strum('A', 'clean'), time: 22.8 });
    expect(s.session.counts.A).toEqual({ strums: 1, clean: 1 });
    expect(s.streak).toBe(1);
    expect(target(s)).toBe('D');
    // A result for A played after the change is stale: ignored.
    s = drillReducer(s, { type: 'strum', result: strum('A', 'clean'), time: 23.2 });
    expect(s.session.counts.A).toEqual({ strums: 1, clean: 1 });
  });

  it('mix goes round the set until the player is done; skip names what comes next', () => {
    let s = initialDrill(['A', 'D', 'E']);
    expect(skipLabel(s)).toBe('strumming A');
    while (currentStep(s).stage !== 'mix') s = drillReducer(s, { type: 'skip' });
    expect(skipLabel(s)).toBe('D');
    s = play(s, [
      strum('A', 'clean'),
      strum('D', 'clean'),
      strum('E', 'clean'),
      strum('A', 'clean'),
    ]);
    expect(target(s)).toBe('D');
    expect(currentStep(s).stage).toBe('mix');
    expect(s.streak).toBe(4);
  });

  it('reset starts a new set but keeps the session', () => {
    let s = passStringCheck(initialDrill(['A', 'D']));
    s = play(s, [strum('A', 'clean')]);
    s = drillReducer(s, { type: 'reset', set: ['G', 'C'] });
    expect(target(s)).toBe('G');
    expect(s.session.counts.A).toEqual({ strums: 1, clean: 1 });
  });
});

describe('changes are always between two different chords (the "D to D" plan)', () => {
  it('a one-chord drill never times a change from the chord to itself', () => {
    let s = initialDrill(['D']);
    while (currentStep(s).stage !== 'mix') s = drillReducer(s, { type: 'skip' });
    s = play(s, [strum('D', 'clean'), strum('D', 'clean'), strum('D', 'clean')]);
    expect(s.session.counts.D).toEqual({ strums: 3, clean: 3 });
    expect(Object.keys(s.session.changes)).toEqual([]);
  });

  it('a new pair step does not time a change from the chord the last pair ended on', () => {
    let s = initialDrill(['A', 'D', 'E']);
    while (currentStep(s).stage !== 'changes') s = drillReducer(s, { type: 'skip' });
    // A to D, ten clean changes: it ends on D, and the next step (D to E) starts on D.
    for (let k = 0; k < CHANGES_CLEAN; k++)
      s = drillReducer(s, { type: 'strum', result: strum(target(s), 'clean'), time: 50 + k });
    expect(currentStep(s).chords).toEqual(['D', 'E']);
    s = drillReducer(s, { type: 'strum', result: strum('D', 'clean'), time: 60 });
    expect(Object.keys(s.session.changes).sort()).toEqual(['A|D']);
  });
});
