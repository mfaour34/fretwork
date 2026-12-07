import { describe, expect, it } from 'vitest';
import { songClicks } from '../audio/song-clicks';
import { LESSON_TEX } from '../music/lessons';
import { convertScore, loadTex } from '../songs/convert';
import type { SongBar, SongEvent } from '../songs/types';
import { parsePlayOptions, playOptionsHref } from './play-options';
import { initialWait, stepsOf, waitReducer } from './song-practice';
import {
  chipsFor,
  chordSpecOf,
  chordTargetOf,
  inferFingers,
  nextChord,
  noteTargetOf,
  songChordCandidates,
  stepView,
} from './song-view';

const lesson = (id: string) =>
  convertScore(loadTex(LESSON_TEX[id]!), { id, source: 'bundled', difficulty: 'full' });

describe('the fretboard view of a song step (never tab)', () => {
  const ode = lesson('ode-to-joy');
  const melody = stepsOf(ode, { from: 0, to: 3 });

  it('a melody note inside the bar chord: "Hold C" with the string to pick', () => {
    // Bar 1 is C; its first note is the open thinnest string (E4), which C plays.
    const v = stepView(ode, melody[0]);
    expect(v.kind).toBe('chord');
    expect(v.heading).toBe('Hold C');
    expect(v.shape?.library).toBe(true);
    expect(v.pick).toBe(5);
  });

  it('a melody note outside the chord: just that note, as a finger position', () => {
    // F4 (thinnest string, fret 1) is not in C's shape.
    const f = melody.find((s) => s.event.notes[0]!.midi === 65)!;
    const v = stepView(ode, f);
    expect(v.kind).toBe('note');
    expect(v.heading).toBe('Play this note');
    expect(v.shape?.frets).toEqual([null, null, null, null, null, 1]);
    expect(v.shape?.fingers[5]).toBe(1);
  });

  it('a strummed chord: its library shape', () => {
    const chords = stepsOf(ode, { from: 8, to: 8 });
    const v = stepView(ode, chords[0]);
    expect(v.heading).toBe('Strum C');
    expect(v.shape?.frets).toEqual([null, 3, 2, 0, 1, 0]);
  });

  it('the pick-order chips of the bar and the next chord', () => {
    let s = initialWait(melody);
    s = waitReducer(s, {
      type: 'note',
      note: { id: melody[0]!.event.id, heard: true, frame: 0, played: null, cents: 0 },
    });
    const chips = chipsFor(s.steps, s.results, s.at);
    expect(chips.map((c) => c.state)).toEqual(['done', 'now', 'todo', 'todo']);
    expect(chips[0]!.label).toBe('open');
    expect(chips[3]!.label).toBe('fret 3');
    const next = nextChord(ode, s.steps, s.at, 3);
    expect(next?.name).toBe('G');
    expect(next?.stepsAway).toBe(3);
  });

  it('suggests fingers for shapes the library has not got', () => {
    expect(inferFingers([null, 3, 5, 5, null, null])).toEqual([null, 1, 3, 3, null, null]);
    expect(inferFingers([0, 0, 0, null, null, null])).toEqual([null, null, null, null, null, null]);
  });
});

describe('what the detection worker listens for', () => {
  const ev = (
    notes: { string: 0 | 1 | 2 | 3 | 4 | 5; fret: number; midi: number }[],
    extra: Partial<SongEvent> = {},
  ): SongEvent => ({
    id: 'e',
    timeMs: 0,
    durationMs: 500,
    kind: notes.length > 1 ? 'chord' : 'note',
    notes,
    attack: true,
    scorePitch: true,
    bar: 0,
    pass: 1,
    ...extra,
  });

  it('chords in standard-tuning frets, so a capo or Drop D sounds right', () => {
    // Drop D power chord: open low D (38), A2 (45 on the A string, fret 0), D3 (50).
    const spec = chordSpecOf(
      ev([
        { string: 0, fret: 0, midi: 38 },
        { string: 1, fret: 0, midi: 45 },
        { string: 2, fret: 0, midi: 50 },
      ]),
      'D5',
    );
    expect(spec.frets).toEqual([-2, 0, 0, null, null, null]);
    expect(spec.root).toBe(2);
    expect(spec.third).toBeNull();
    // A G shape under a capo on fret 2 sounds A: frets as sounding pitch.
    const capo = chordSpecOf(
      ev([
        { string: 0, fret: 3, midi: 45 },
        { string: 4, fret: 0, midi: 61 },
      ]),
      'A',
    );
    expect(capo.frets).toEqual([5, null, null, null, 2, null]);
  });

  it('dead notes listen for any pick; palm mutes are lenient', () => {
    const dead = noteTargetOf(
      { event: ev([], { scorePitch: false }), index: 0, seq: 0, kind: 'any' },
      100,
    );
    expect(dead.notes).toEqual([]);
    const pm = noteTargetOf(
      {
        event: ev([{ string: 0, fret: 3, midi: 43 }], { palmMute: true }),
        index: 0,
        seq: 0,
        kind: 'note',
      },
      100,
    );
    expect(pm).toMatchObject({ notes: [43], attack: true, lenient: true, fromFrame: 100 });
  });
});

describe('play along clicks and the link options', () => {
  const bar = (seq: number, startMs: number, extra: Partial<SongBar> = {}): SongBar => ({
    index: seq,
    pass: 1,
    seq,
    startMs,
    durationMs: 2000,
    num: 4,
    den: 4,
    tempoBpm: 120,
    ...extra,
  });

  it('clicks every beat at the chosen speed, after a count-in', () => {
    const clicks = songClicks([bar(0, 0), bar(1, 2000)], 10, 0.5, 4, true);
    // Count-in: 4 beats of 1 s (120 bpm at half speed), then 8 beats.
    expect(clicks.map((c) => c.time)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(clicks.filter((c) => c.accent).map((c) => c.time)).toEqual([6, 10, 14]);
    // 6/8 clicks six eighth notes a bar; a pickup bar only its own beats.
    const six = songClicks([bar(0, 0, { num: 6, den: 8, durationMs: 1500 })], 0, 1, 0, true);
    expect(six).toHaveLength(6);
    const pickup = songClicks([bar(0, 0, { durationMs: 500, pickup: true })], 0, 1, 0, true);
    expect(pickup).toHaveLength(1);
    expect(songClicks([bar(0, 0)], 5, 1, 2, false)).toHaveLength(2);
  });

  it('reads and writes the Play link options', () => {
    const href = playOptionsHref({
      link: { songId: 'ode-to-joy', trackIndex: 0, difficulty: 'full' },
      mode: 'wait',
      range: { from: 2, to: 3 },
      speed: 0.5,
      loop: true,
    });
    const o = parsePlayOptions(href);
    expect(o).toEqual({
      link: { songId: 'ode-to-joy', trackIndex: 0, difficulty: 'full' },
      mode: 'wait',
      range: { from: 2, to: 3 },
      speed: 0.5,
      loop: true,
    });
    expect(parsePlayOptions('#/play?song=x&from=5&to=2&speed=9').range).toBeUndefined();
    expect(parsePlayOptions('#/play?song=x&speed=9').speed).toBe(1.2);
  });
});

describe('"sounds like" candidates for a song chord (M4 carry-over)', () => {
  const green = lesson('greensleeves');
  const all = stepsOf(green, { from: 0, to: green.bars.length - 1 });
  const bars = green.bars.map((b) => b.chordName);
  const amStrum = all.find((s) => s.kind === 'chord' && s.event.chordName === 'Am')!;

  it("are the song's other chords, as the song voices them, never the chord itself", () => {
    const c = songChordCandidates(amStrum, all, bars);
    expect(c.map((x) => x.name).sort()).toEqual(['E', 'Fmaj7', 'G']);
    const g = c.find((x) => x.name === 'G')!;
    expect(g.frets).toEqual([3, 2, 0, 0, 0, 3]);
    expect(g.root).toBe(7);
    expect(g.third).toBe(11);
  });

  it('take a melody song’s bar chords from the library, and skip same-sounding names', () => {
    const ode = lesson('ode-to-joy');
    const melody = stepsOf(ode, { from: 0, to: 3 });
    // A C chord step with only melody notes elsewhere: G comes from the bar names.
    const step = { ...amStrum, event: { ...amStrum.event, chordName: 'C', notes: [] } };
    const fake = {
      ...step,
      event: {
        ...step.event,
        notes: [
          { string: 1, fret: 3, midi: 48 },
          { string: 2, fret: 2, midi: 52 },
          { string: 3, fret: 0, midi: 55 },
        ],
      },
    } as typeof amStrum;
    const c = songChordCandidates(
      fake,
      melody,
      ode.bars.map((b) => b.chordName),
    );
    expect(c.map((x) => x.name)).toEqual(['G']);
    // "C/E" sounds the same notes as C: not a candidate.
    expect(songChordCandidates(fake, melody, ['C/E', 'G']).map((x) => x.name)).toEqual(['G']);
    expect(songChordCandidates(fake, melody, ['G', 'D', 'Am', 'E'], 2)).toHaveLength(2);
  });

  it('go to the chord tracker with the target', () => {
    const c = songChordCandidates(amStrum, all, bars);
    const t = chordTargetOf(amStrum, 100, 0.5, c);
    expect(t.candidates.map((x) => x.name)).toEqual(c.map((x) => x.name));
    expect(t.expected.name).toBe('Am');
    expect(chordTargetOf(amStrum).candidates).toEqual([]);
  });
});
