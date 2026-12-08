import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { LISTEN_TAIL_MS, TICKS_PER_MS, listenMidi, msToTick } from '../audio/listen-midi';
import { LESSON_TEX } from '../music/lessons';
import { convertScore, loadTex } from '../songs/convert';
import type { ConvertedSong, SongEvent } from '../songs/types';
import { parsePlayOptions } from './play-options';
import {
  type ListenNote,
  DEAD_NOTE_MS,
  GM_OVERDRIVE,
  GM_STEEL,
  LISTEN_LEAD_MS,
  STRUM_GAP_MS,
  initialListen,
  listenAt,
  listenFeedback,
  listenNotes,
  listenProgram,
  listenReducer,
  listenShown,
  rangeEndMs,
} from './song-listen';
import {
  type AlongTiming,
  type BarRange,
  type SongStep,
  fullRange,
  initialWait,
  stepKind,
  stepsOf,
} from './song-practice';
import {
  inputAction,
  initialScreen,
  pictureStep,
  screenReducer,
  sessionMode,
  shownResults,
} from './song-screen';

function lesson(id: string, difficulty: ConvertedSong['difficulty']): ConvertedSong {
  return convertScore(loadTex(LESSON_TEX[id]!), { id, source: 'bundled', difficulty });
}

function notesOf(song: ConvertedSong, range: BarRange = fullRange(song)): ListenNote[] {
  return listenNotes(stepsOf(song, range), song.difficulty, rangeEndMs(song, range));
}

/** A hand-made step (for the flags the lessons don't use). */
function step(e: Partial<SongEvent> & Pick<SongEvent, 'notes' | 'timeMs'>, index = 0): SongStep {
  const event: SongEvent = {
    id: `e${index}`,
    durationMs: 500,
    kind: e.notes.length > 1 ? 'chord' : 'note',
    attack: true,
    scorePitch: true,
    bar: 0,
    pass: 1,
    seq: 0,
    ...e,
  };
  return { event, index, seq: 0, kind: stepKind(event) };
}

const timing = (speed: number, startFrame = 48000, fromMs = 0): AlongTiming => ({
  sampleRate: 48000,
  startFrame,
  fromMs,
  speed,
  latencyMs: 0,
  windowMs: 0,
});

describe('listenNotes: what the guitar plays', () => {
  it('chords only: one strum per chord event, spread low → high', () => {
    const song = lesson('scarborough-fair', 'chords');
    const notes = notesOf(song);
    expect(song.events.length).toBeGreaterThan(4);
    for (const e of song.events) {
      const strum = notes.filter(
        (n) => n.timeMs >= e.timeMs - 0.01 && n.timeMs < e.timeMs + 6 * STRUM_GAP_MS,
      );
      expect(strum).toHaveLength(e.notes.length);
      // The thickest string first, each next string STRUM_GAP_MS later.
      strum.forEach((n, k) => {
        expect(n.timeMs).toBeCloseTo(e.timeMs + k * STRUM_GAP_MS, 1);
        if (k) expect(n.string).toBeGreaterThan(strum[k - 1]!.string);
      });
      expect(strum.map((n) => n.midi).sort()).toEqual(e.notes.map((n) => n.midi).sort());
    }
    expect(notes).toHaveLength(song.events.reduce((k, e) => k + e.notes.length, 0));
  });

  it('chords only: a chord rings until that string is strummed again', () => {
    const song = lesson('scarborough-fair', 'chords');
    const notes = notesOf(song);
    for (let s = 0; s < 6; s++) {
      const onString = notes.filter((n) => n.string === s);
      onString.forEach((n, k) => {
        const next = onString[k + 1];
        if (next) expect(n.timeMs + n.durationMs).toBeLessThan(next.timeMs);
      });
    }
    // Chords last about a bar, not a short pick.
    const first = notes[0]!;
    expect(first.durationMs).toBeGreaterThan(song.bars[0]!.durationMs * 0.8);
  });

  it('full part: every picked note, at its time, one at a time per string', () => {
    const song = lesson('house-of-the-rising-sun', 'full');
    const notes = notesOf(song);
    const picked = song.events.filter((e) => e.attack);
    expect(notes.length).toBeGreaterThanOrEqual(picked.length);
    for (const e of picked.filter((x) => x.notes.length === 1)) {
      expect(notes.some((n) => n.timeMs === e.timeMs && n.midi === e.notes[0]!.midi)).toBe(true);
    }
    for (let s = 0; s < 6; s++) {
      const onString = notes.filter((n) => n.string === s);
      onString.forEach((n, k) => {
        const next = onString[k + 1];
        if (next) expect(n.timeMs + n.durationMs).toBeLessThanOrEqual(next.timeMs);
      });
    }
  });

  it('simplified plays fewer notes than the full part, all of them from it', () => {
    const full = notesOf(lesson('house-of-the-rising-sun', 'full'));
    const simple = notesOf(lesson('house-of-the-rising-sun', 'simplified'));
    expect(simple.length).toBeGreaterThan(0);
    expect(simple.length).toBeLessThan(full.length);
    for (const n of simple)
      expect(full.some((m) => m.timeMs === n.timeMs && m.midi === n.midi)).toBe(true);
  });

  it('a section plays only its own bars and stops at their end', () => {
    const song = lesson('house-of-the-rising-sun', 'full');
    const range = { from: 2, to: 3 };
    const notes = notesOf(song, range);
    const start = song.bars[2]!.startMs;
    const end = rangeEndMs(song, range);
    expect(end).toBe(song.bars[3]!.startMs + song.bars[3]!.durationMs);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(n.timeMs).toBeGreaterThanOrEqual(start);
      expect(n.timeMs + n.durationMs).toBeLessThanOrEqual(end + 0.01);
    }
  });

  it('an up-strum goes high → low; a tie holds the note on; a hammer-on is softer', () => {
    const chord = [
      { string: 3 as const, fret: 0, midi: 55 },
      { string: 4 as const, fret: 0, midi: 59 },
      { string: 5 as const, fret: 0, midi: 64 },
    ];
    const up = listenNotes([step({ timeMs: 0, notes: chord, strum: 'up' })], 'full', 2000);
    // In time order: the thinnest string first.
    expect(up.map((n) => [n.string, n.timeMs])).toEqual([
      [5, 0],
      [4, STRUM_GAP_MS],
      [3, 2 * STRUM_GAP_MS],
    ]);

    const note = { string: 2 as const, fret: 2, midi: 52 };
    const tied = listenNotes(
      [
        step({ timeMs: 0, durationMs: 400, notes: [note] }, 0),
        step(
          {
            timeMs: 400,
            durationMs: 400,
            notes: [note],
            attack: false,
            noteFlags: [{ string: 2, attack: false, scorePitch: true, tie: true }],
          },
          1,
        ),
      ],
      'full',
      2000,
    );
    expect(tied).toEqual([{ timeMs: 0, durationMs: 800, midi: 52, velocity: 100, string: 2 }]);

    const hammer = listenNotes(
      [
        step({ timeMs: 0, notes: [note] }, 0),
        step(
          {
            timeMs: 300,
            notes: [{ string: 2, fret: 4, midi: 54 }],
            attack: false,
            noteFlags: [{ string: 2, attack: false, scorePitch: true, hammerPull: true }],
          },
          1,
        ),
      ],
      'full',
      2000,
    );
    expect(hammer).toHaveLength(2);
    expect(hammer[0]!.timeMs + hammer[0]!.durationMs).toBeLessThan(300);
    expect(hammer[1]!.velocity).toBeLessThan(hammer[0]!.velocity);
  });

  it('dead notes are short knocks; palm mutes short', () => {
    const dead = listenNotes(
      [
        step({
          timeMs: 0,
          notes: [{ string: 0, fret: 0, midi: 40 }],
          dead: true,
          scorePitch: false,
        }),
      ],
      'full',
      2000,
    );
    expect(dead[0]!.durationMs).toBe(DEAD_NOTE_MS);
    const palm = listenNotes(
      [
        step({
          timeMs: 0,
          durationMs: 900,
          notes: [{ string: 0, fret: 0, midi: 40 }],
          palmMute: true,
        }),
      ],
      'full',
      2000,
    );
    expect(palm[0]!.durationMs).toBeLessThan(200);
  });
});

describe('listenProgram: which guitar plays', () => {
  it('keeps the track’s own guitar, else steel-string, else overdrive for power chords', () => {
    expect(listenProgram(27, ['C', 'G'])).toBe(27);
    expect(listenProgram(24, [])).toBe(24);
    expect(listenProgram(0, ['C', 'G', 'Am'])).toBe(GM_STEEL);
    expect(listenProgram(undefined, [])).toBe(GM_STEEL);
    expect(listenProgram(33, ['F5', 'C5', 'G5', 'Am'])).toBe(GM_OVERDRIVE);
  });

  it('our lessons play on the steel-string guitar (alphaTex tracks are program 25)', () => {
    const score = loadTex(LESSON_TEX['ode-to-joy']!);
    expect(listenProgram(score.tracks[0]!.playbackInfo.program, [])).toBe(GM_STEEL);
  });
});

describe('listenMidi: the notes as a MIDI file for the synth', () => {
  it('puts each note at 2 ticks per ms on its string’s channel, with the guitar program', () => {
    expect(TICKS_PER_MS).toBe(2);
    const song = lesson('scarborough-fair', 'chords');
    const notes = notesOf(song);
    const file = listenMidi(notes, 25);
    const ons = file.events.filter(
      (e): e is alphaTab.midi.NoteOnEvent => e instanceof alphaTab.midi.NoteOnEvent,
    );
    expect(ons).toHaveLength(notes.length);
    const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs);
    ons.forEach((e, i) => {
      expect(e.tick).toBe(msToTick(sorted[i]!.timeMs));
      expect(e.channel).toBe(sorted[i]!.string);
      expect(e.noteKey).toBe(sorted[i]!.midi);
    });
    const programs = file.events.filter(
      (e): e is alphaTab.midi.ProgramChangeEvent => e instanceof alphaTab.midi.ProgramChangeEvent,
    );
    expect(programs.map((p) => [p.channel, p.program])).toEqual(
      [0, 1, 2, 3, 4, 5].map((c) => [c, 25]),
    );
    const last = Math.max(...notes.map((n) => msToTick(n.timeMs) + msToTick(n.durationMs)));
    const end = file.events[file.events.length - 1]!;
    expect(end.tick).toBe(last + msToTick(LISTEN_TAIL_MS));
  });
});

describe('listen state: following the song on the capture clock', () => {
  const song = lesson('house-of-the-rising-sun', 'full');
  const range = { from: 0, to: 1 };
  const steps = stepsOf(song, range);
  const endMs = rangeEndMs(song, range);

  it('counts in, then shows the step sounding, at the chosen speed', () => {
    let s = initialListen(steps, endMs);
    s = listenReducer(s, { type: 'start', timing: timing(1) });
    s = listenReducer(s, { type: 'tick', frame: 24000 });
    expect(s.posMs).toBeNull();
    expect(s.at).toBe(0);
    const third = steps[2]!.event.timeMs;
    // At full speed the 3rd step sounds third ms after the start…
    const atFull = listenReducer(s, { type: 'tick', frame: 48000 + third * 48 + 1 });
    expect(atFull.at).toBe(2);
    // …at half speed it comes twice as late.
    let half = listenReducer(initialListen(steps, endMs), { type: 'start', timing: timing(0.5) });
    half = listenReducer(half, { type: 'tick', frame: 48000 + third * 48 + 1 });
    expect(half.at).toBeLessThan(2);
    half = listenReducer(half, { type: 'tick', frame: 48000 + third * 96 + 1 });
    expect(half.at).toBe(2);
    expect(half.posMs).toBeCloseTo(third, 0);
  });

  it('the picture comes a moment before the sound', () => {
    const t = steps[1]!.event.timeMs;
    expect(listenAt(steps, t - LISTEN_LEAD_MS + 1)).toBe(1);
    expect(listenAt(steps, t - LISTEN_LEAD_MS - 5)).toBe(0);
    expect(listenAt(steps, null)).toBe(0);
  });

  it('reaches the end of the bars once per pass; a new start (loop) begins again', () => {
    let s = listenReducer(initialListen(steps, endMs), { type: 'start', timing: timing(1) });
    const endFrame = 48000 + endMs * 48 + 10;
    s = listenReducer(s, { type: 'tick', frame: endFrame });
    expect(s.over).toBe(true);
    expect(s.heard).toBe(1);
    expect(listenReducer(s, { type: 'tick', frame: endFrame + 480 }).heard).toBe(1);
    s = listenReducer(s, { type: 'start', timing: timing(1, endFrame + 48000) });
    expect(s.over).toBe(false);
    expect(s.at).toBe(0);
    expect(s.heard).toBe(1);
  });

  it('never judges anything: results stay pending, input is ignored', () => {
    let s = listenReducer(initialListen(steps, endMs), { type: 'start', timing: timing(1) });
    s = listenReducer(s, { type: 'tick', frame: 48000 + endMs * 48 + 10 });
    const note = { id: steps[0]!.event.id, heard: true, frame: 0, played: null, cents: 0 };
    expect(listenReducer(s, { type: 'note', note })).toBe(s);
    expect(s.results.every((r) => r.outcome === 'pending' || r.outcome === 'auto')).toBe(true);
    expect(s.passes).toEqual([]);
    // The picture shows how far it got.
    const shown = listenShown(s);
    expect(shown.every((r) => r.outcome === 'on' || r.outcome === 'auto')).toBe(true);
  });

  it('says one thing at a time', () => {
    const s = initialListen(steps, endMs);
    expect(listenFeedback(s, false, false).title).toBe('Press play to listen');
    const started = listenReducer(s, { type: 'start', timing: timing(1) });
    expect(listenFeedback(started, true, true).title).toBe('Get ready to listen');
    const over = listenReducer(started, { type: 'tick', frame: 48000 + endMs * 48 + 10 });
    expect(listenFeedback(over, true, false).title).toBe('Listen and watch');
    const stopped = listenReducer(over, { type: 'stop' });
    expect(listenFeedback(stopped, false, false).text).toMatch(/Wait for me/);
  });
});

describe('the Play screen state machine', () => {
  const song = lesson('ode-to-joy', 'simplified');
  const range = fullRange(song);
  const steps = stepsOf(song, range);
  const endMs = rangeEndMs(song, range);

  it('starts each mode afresh', () => {
    expect(initialScreen('listen', steps, false, endMs).mode).toBe('listen');
    expect(initialScreen('wait', steps, true, endMs)).toEqual(initialWait(steps, true));
    expect(initialScreen('along', steps, false, endMs).mode).toBe('along');
  });

  it('sends an action only to its own mode', () => {
    const wait = initialScreen('wait', steps, false, endMs);
    expect(screenReducer(wait, { mode: 'listen', a: { type: 'start', timing: timing(1) } })).toBe(
      wait,
    );
    const listen = initialScreen('listen', steps, false, endMs);
    expect(screenReducer(listen, { mode: 'wait', a: { type: 'skip' } })).toBe(listen);
    const started = screenReducer(listen, {
      mode: 'listen',
      a: { type: 'start', timing: timing(1) },
    });
    expect(started.mode === 'listen' && started.timing).toBeTruthy();
    expect(screenReducer(started, { mode: 'reset', state: wait })).toBe(wait);
  });

  it('Listen ignores the input; the practice modes get it', () => {
    const note = { id: 'x', heard: true, frame: 0, played: null, cents: 0 };
    expect(inputAction('listen', { type: 'note', note })).toBeNull();
    expect(inputAction('wait', { type: 'note', note })).toEqual({
      mode: 'wait',
      a: { type: 'note', note },
    });
  });

  it('Listen shows the step sounding and is never saved as a mode', () => {
    let s = initialScreen('listen', steps, false, endMs);
    s = screenReducer(s, { mode: 'listen', a: { type: 'start', timing: timing(1) } });
    const t = steps[3]!.event.timeMs;
    s = screenReducer(s, { mode: 'listen', a: { type: 'tick', frame: 48000 + t * 48 + 1 } });
    expect(pictureStep(s, null)).toBe(3);
    expect(
      shownResults(s)
        .slice(0, 3)
        .every((r) => r.outcome === 'on'),
    ).toBe(true);
    expect(sessionMode('listen')).toBe('wait');
    expect(sessionMode('along')).toBe('along');
  });

  it('a Play link can open in Listen', () => {
    expect(parsePlayOptions('#/play?song=ode-to-joy&mode=listen').mode).toBe('listen');
    expect(parsePlayOptions('#/play?song=ode-to-joy&mode=sing').mode).toBeUndefined();
  });
});
