import { describe, expect, it } from 'vitest';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import type { NoteResult } from '../audio/dsp/note-tracker';
import { LESSON_TEX } from '../music/lessons';
import { convertScore, loadTex } from '../songs/convert';
import type { ConvertedSong } from '../songs/types';
import {
  type AlongTiming,
  alongPassOver,
  alongReducer,
  alongWindows,
  initialAlong,
  initialWait,
  stepFrame,
  stepsOf,
  strumCounts,
  waitReducer,
} from './song-practice';
import { passScore, slowerSpeed, songReport, type SongSession } from './song-results';
import { emptyProgress, recordSongPlay } from './progress';

function lesson(id: string, difficulty: ConvertedSong['difficulty'] = 'full'): ConvertedSong {
  return convertScore(loadTex(LESSON_TEX[id]!), { id, source: 'bundled', difficulty });
}

const heard = (id: string, frame = 0): NoteResult => ({
  id,
  heard: true,
  frame,
  played: null,
  cents: 0,
});
const miss: NoteResult = {
  id: null,
  heard: false,
  frame: 0,
  played: { midi: 50, cents: 0 },
  cents: null,
};

function strum(
  verdict: StrumResult['verdict'],
  frame = 0,
  faultString: number | null = null,
): StrumResult {
  return {
    verdict,
    strings: ['heard', 'heard', 'heard', 'heard', 'heard', 'heard'],
    unsureWhy: [null, null, null, null, null, null],
    faultString,
    soundsLike: null,
    stable: true,
    driven: false,
    levels: [],
    cents: [],
    scores: [],
    frame,
    chord: 'C',
    merged: false,
    assisted: false,
    pitch: null,
    riseDb: 10,
  };
}

describe('wait for me', () => {
  const song = lesson('ode-to-joy');
  const melody = stepsOf(song, { from: 0, to: 3 });

  it('waits on each note until it is heard, whatever the timing', () => {
    let s = initialWait(melody);
    expect(s.at).toBe(0);
    const first = melody[0]!;
    expect(first.kind).toBe('note');
    // A pick that wasn't it: "not heard", the song stays.
    s = waitReducer(s, { type: 'note', note: miss });
    expect(s.at).toBe(0);
    expect(s.feedback?.title).toBe('Not heard yet');
    expect(s.feedback?.text).not.toMatch(/wrong/i);
    // Heard: next note, counted as retried.
    s = waitReducer(s, { type: 'note', note: heard(first.event.id) });
    expect(s.at).toBe(1);
    expect(s.results[0]!.outcome).toBe('retried');
    // A result for another event is ignored.
    s = waitReducer(s, { type: 'note', note: heard('nope') });
    expect(s.at).toBe(1);
    for (let i = 1; i < melody.length; i++) {
      if (melody[i]!.kind === 'auto') continue;
      s = waitReducer(s, { type: 'note', note: heard(melody[i]!.event.id) });
    }
    expect(s.done).toBe(true);
    const score = passScore(melody, s.results);
    expect(score).toBe(Math.round((100 * (melody.length - 1)) / melody.length));
  });

  it('"skip this bit" always moves on', () => {
    let s = initialWait(melody);
    for (let i = 0; i < melody.length; i++) s = waitReducer(s, { type: 'skip' });
    expect(s.done).toBe(true);
    expect(s.results.every((r) => r.outcome === 'skipped' || r.outcome === 'auto')).toBe(true);
  });

  it('chords advance on a clean strum (or an extra string), not on a string not heard', () => {
    const chords = stepsOf(song, { from: 8, to: 11 }).filter((st) => st.kind === 'chord');
    expect(chords.length).toBeGreaterThan(4);
    let s = initialWait(chords);
    s = waitReducer(s, { type: 'strum', strum: strum('not-heard', 0, 4) });
    expect(s.at).toBe(0);
    expect(s.feedback?.title).toMatch(/Didn’t hear the 2nd thinnest string/);
    s = waitReducer(s, { type: 'strum', strum: strum('clean') });
    expect(s.at).toBe(1);
    s = waitReducer(s, { type: 'strum', strum: strum('extra', 0, 0) });
    expect(s.at).toBe(2);
    expect(s.feedback?.title).toBe('Extra string rang');
    // A single pluck or an unsure strum says nothing.
    const before = s;
    s = waitReducer(s, {
      type: 'strum',
      strum: {
        ...strum('unsure'),
        strings: ['heard', 'not-heard', 'unsure', 'unsure', 'unsure', 'unsure'],
      },
    });
    expect(s).toBe(before);
  });

  it('loops the bars when looping is on, keeping each pass', () => {
    const two = stepsOf(song, { from: 0, to: 0 });
    let s = initialWait(two, true);
    for (const st of two) s = waitReducer(s, { type: 'note', note: heard(st.event.id) });
    expect(s.done).toBe(false);
    expect(s.passes).toHaveLength(1);
    expect(s.at).toBe(0);
  });

  it('never waits for notes that are not picked again (ties, hammer-ons)', () => {
    const fake = stepsOf(song, { from: 0, to: 0 }).map((st, i) =>
      i === 1 ? { ...st, kind: 'auto' as const, event: { ...st.event, attack: false } } : st,
    );
    let s = initialWait(fake);
    s = waitReducer(s, { type: 'note', note: heard(fake[0]!.event.id) });
    expect(s.at).toBe(2);
    expect(s.results[1]!.outcome).toBe('auto');
  });

  it('strumCounts: unsure with most strings heard and none missing counts', () => {
    expect(strumCounts(strum('clean'))).toBe(true);
    expect(strumCounts(strum('sounds-like'))).toBe(false);
    expect(
      strumCounts({
        ...strum('unsure'),
        strings: ['silent', 'heard', 'heard', 'heard', 'unsure', 'heard'],
      }),
    ).toBe(true);
    expect(strumCounts({ ...strum('clean'), single: true })).toBe(false);
  });
});

describe('play along', () => {
  const song = lesson('ode-to-joy');
  const steps = stepsOf(song, { from: 0, to: 1 });
  const timing: AlongTiming = {
    sampleRate: 48000,
    startFrame: 480_000,
    fromMs: song.bars[0]!.startMs,
    speed: 0.5,
    latencyMs: 20,
    windowMs: 80,
  };

  it('places steps on the capture clock at the chosen speed', () => {
    const second = steps[1]!;
    const f = stepFrame(second, timing);
    expect(f).toBeCloseTo(480_000 + ((second.event.timeMs / 0.5) * 48000) / 1000, 3);
    const w = alongWindows(steps, timing);
    expect(w).toHaveLength(steps.filter((s) => s.kind === 'note').length);
    expect(w[0]!.to - w[0]!.from).toBe(Math.round(((80 + 250) * 2 * 48000) / 1000));
  });

  it('marks on time, early, late and missed, and says one sentence per bar about problems', () => {
    let s = initialAlong(steps, timing);
    const lat = (20 * 48000) / 1000;
    const at = (i: number, offMs: number) =>
      stepFrame(steps[i]!, timing) + lat + (offMs * 48000) / 1000;
    s = alongReducer(s, { type: 'note', note: heard(steps[0]!.event.id, at(0, 10)) });
    s = alongReducer(s, { type: 'note', note: heard(steps[1]!.event.id, at(1, -150)) });
    s = alongReducer(s, { type: 'note', note: heard(steps[2]!.event.id, at(2, 200)) });
    expect(s.results.slice(0, 3).map((r) => r.outcome)).toEqual(['on', 'early', 'late']);
    // Time passes: the rest are missed.
    s = alongReducer(s, { type: 'tick', frame: at(steps.length - 1, 5000) });
    expect(alongPassOver(s)).toBe(true);
    expect(s.results[3]!.outcome).toBe('missed');
    expect(s.feedback?.tone).toBe('fault');
    expect(s.feedback?.text).toMatch(/string/);
  });

  it('a clean bar leaves no sentence', () => {
    const bar0 = steps.filter((st) => st.seq === 0);
    let s = initialAlong(bar0, timing);
    for (const st of bar0)
      s = alongReducer(s, { type: 'note', note: heard(st.event.id, stepFrame(st, timing) + 960) });
    expect(s.results.every((r) => r.outcome === 'on')).toBe(true);
    expect(s.feedback).toBeNull();
  });

  it('matches strums to the nearest chord step', () => {
    const chordSteps = stepsOf(song, { from: 8, to: 8 });
    let s = initialAlong(chordSteps, timing);
    const f = stepFrame(chordSteps[1]!, timing) + 960;
    s = alongReducer(s, { type: 'strum', strum: strum('clean', f) });
    expect(s.results[1]!.outcome).toBe('on');
    expect(s.results[0]!.outcome).toBe('pending');
  });
});

describe('results', () => {
  const song = lesson('ode-to-joy');
  const steps = stepsOf(song, { from: 0, to: 3 });
  const barChords = Object.fromEntries(song.bars.map((b) => [b.seq, b.chordName]));
  const base: Omit<SongSession, 'passes'> = {
    songId: 'ode-to-joy',
    title: 'Ode to Joy',
    part: 'Melody',
    mode: 'along',
    speed: 0.7,
    range: { from: 0, to: 3 },
    trackIndex: 0,
    difficulty: 'full',
    steps,
    barChords,
    minutes: 3,
    completed: true,
  };

  it('scores the last pass, compares with the first, and finds the weak bars', () => {
    const first = steps.map(() => ({ outcome: 'missed' as const, tries: 0 }));
    const last = steps.map((st) =>
      st.seq === 2
        ? {
            outcome: 'early' as const,
            tries: 0,
            offMs: -200,
            problem: { kind: 'early' as const, ms: -200 },
          }
        : { outcome: 'on' as const, tries: 0 },
    );
    const r = songReport({ ...base, passes: [first, last] });
    expect(r.firstScore).toBe(0);
    const inBar2 = steps.filter((s) => s.seq === 2).length;
    expect(r.score).toBe(Math.round((100 * (steps.length - inBar2)) / steps.length));
    expect(r.bars.map((b) => b.state)).toEqual(['clean', 'clean', 'work', 'clean']);
    expect(r.bars[2]!.label).toBe('Early');
    expect(r.weak).toEqual({ from: 2, to: 2 });
    // Bar 2 is C after G: "You rush the change into C".
    expect(r.tip?.title).toBe('You rush the change into C');
    expect(r.tip?.text).toMatch(/last beat of the G bar/);
  });

  it('a clean pass has no tip and no weak bars', () => {
    const r = songReport({
      ...base,
      passes: [steps.map(() => ({ outcome: 'on' as const, tries: 0 }))],
    });
    expect(r.score).toBe(100);
    expect(r.tip).toBeNull();
    expect(r.weak).toBeNull();
    expect(r.headline).toBe('Melody is clean');
  });

  it('names the string most often not heard, by thickness', () => {
    const pass = steps.map((st) => {
      const n = st.event.notes[0]!;
      return n.string === 4
        ? {
            outcome: 'missed' as const,
            tries: 0,
            problem: { kind: 'note' as const, string: 4, fret: n.fret },
          }
        : { outcome: 'on' as const, tries: 0 };
    });
    const r = songReport({ ...base, passes: [pass] });
    expect(r.tip?.title).toBe('The 2nd thinnest string (B) is often not heard');
  });

  it('slower speed for the weak bars', () => {
    expect(slowerSpeed(1)).toBe(0.8);
    expect(slowerSpeed(0.5)).toBe(0.4);
    expect(slowerSpeed(0.4)).toBe(0.4);
  });

  it('saves the song play in the progress document (best score, completed, plays)', () => {
    const t1 = new Date('2026-12-07T10:00:00Z');
    let doc = recordSongPlay(
      emptyProgress(),
      { id: 'ode-to-joy', title: 'Ode to Joy', score: 60, completed: false },
      t1,
    );
    doc = recordSongPlay(doc, { id: 'ode-to-joy', score: 40, completed: true }, t1);
    expect(doc.songs).toEqual([
      {
        id: 'ode-to-joy',
        title: 'Ode to Joy',
        lastPlayedAt: t1.toISOString(),
        completed: true,
        bestScore: 60,
        lastScore: 40,
        plays: 2,
      },
    ]);
  });
});
