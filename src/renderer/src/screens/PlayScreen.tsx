// Song practice (design/Play.dc.html): a fretboard view, never tab. alphaTab only loads,
// converts and plays the song (the backing band); nothing it draws is shown.
// - The strip of the practised bars: chord, how each pick went, where you are.
// - The big chord box ("Hold Am") with finger numbers and the string to pick highlighted and
//   named by thickness, or one note on its own as a finger position; the pick-order chips;
//   the next chord.
// - Listen (a guitar plays the part through alphaTab's synth while the picture follows; no
//   input, nothing judged), Wait for me (the song waits until it hears the note or chord;
//   "Skip this bit" always moves on) and Play along (on the capture clock with the backing
//   band, clicks and count-in). The modes' state machine is practice/song-screen.ts.
// - Section loop, speed, the Sound menu, one feedback sentence, the mic-mode banner.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useEscape } from '../app/keyboard';
import { hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import type { BackingPlayer } from '../audio/backing';
import { clockNow } from '../audio/engine';
import { inputManager } from '../audio/input-manager';
import { ClickPlayer, songClicks } from '../audio/song-clicks';
import { useInputStatus } from '../audio/useInput';
import { FretDiagram, StringsPicture } from '../components/FretDiagram';
import { BackIcon, CheckIcon } from '../components/icons';
import { stringShortName } from '../music/strings';
import { type PlayOptions, clampSpeed, parsePlayOptions } from '../practice/play-options';
import { normaliseProgress } from '../practice/progress';
import {
  type AlongState,
  type AlongTiming,
  type BarRange,
  type Feedback,
  type Mode,
  type SongStep,
  type StepResult,
  alongPassOver,
  alongWindows,
  cueFor,
  fullRange,
  scored,
  songMsAt,
  stepFrame,
  stepsOf,
} from '../practice/song-practice';
import { listenFeedback, listenNotes, listenProgram, rangeEndMs } from '../practice/song-listen';
import {
  type PlayMode,
  initialScreen,
  inputAction,
  pictureStep,
  screenReducer,
  sessionMode,
  shownResults,
} from '../practice/song-screen';
import type { ListenPlayer } from '../audio/listen';
import type { SongSession } from '../practice/song-results';
import {
  NO_SONG_SAVE,
  SONG_SAVE_AFTER_MS,
  SONG_SAVE_MAX_WAIT_MS,
  type SongSaveMark,
  nextSongSave,
  recordSongSave,
  somethingPlayed,
} from '../practice/song-save';
import { setLastSession } from '../practice/song-session-store';
import {
  chipsFor,
  chordTargetOf,
  nextChord,
  noteTargetOf,
  songChordCandidates,
  stepView,
} from '../practice/song-view';
import { updateProgress } from '../practice/useProgress';
import { inputSampleRate } from '../practice/useStrums';
import { type Score, songErrorMessage } from '../songs/convert';
import { openSong } from '../songs/library';
import { importSongHref } from '../songs/play-link';
import type { ConvertedSong } from '../songs/types';

export function PlayScreen() {
  const [opts] = useState<PlayOptions>(() => parsePlayOptions(window.location.hash));
  const { profile } = useProfile();
  const profileId = profile?.id ?? null;
  const [loaded, setLoaded] = useState<{ score: Score; song: ConvertedSong } | null>(null);
  const [error, setError] = useState<string | null>(
    opts.link ? null : 'Choose a song on the Songs page first.',
  );

  useEffect(() => {
    const link = opts.link;
    if (!link || !profileId) return;
    let live = true;
    openSong(link.songId, {
      profileId,
      ...(link.trackIndex !== undefined ? { trackIndex: link.trackIndex } : {}),
      ...(link.difficulty ? { difficulty: link.difficulty } : {}),
    }).then(
      (r) => live && setLoaded(r),
      (e: unknown) => live && setError(songErrorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [opts.link, profileId]);

  if (error || !loaded) {
    return (
      <div className="screen">
        <header className="bar-header">
          <a href={hrefFor('import')} className="icon-button" aria-label="Back to songs">
            <BackIcon />
          </a>
          <h1 className="bar-header__title">Practice</h1>
        </header>
        <main className="play__message" role="status" data-testid="play-message">
          <span>{error ?? 'Loading the song…'}</span>
          {error && (
            <a href={hrefFor('import')} className="outline-button">
              Back to songs
            </a>
          )}
        </main>
      </div>
    );
  }
  return <SongPractice score={loaded.score} song={loaded.song} opts={opts} />;
}

// ---------------------------------------------------------------- the practice

interface Section {
  name: string;
  range: BarRange;
}

/** The song's sections (consecutive bars with the same section name). */
function sectionsOf(song: ConvertedSong): Section[] {
  const out: Section[] = [];
  let carried: string | undefined;
  for (const b of song.bars) {
    // A marker names the bars from it to the next marker.
    carried = b.sectionName ?? b.section ?? carried;
    const name = carried;
    const last = out[out.length - 1];
    if (name && last && last.name === name && last.range.to === b.seq - 1) last.range.to = b.seq;
    else if (name) out.push({ name, range: { from: b.seq, to: b.seq } });
  }
  return out;
}

function rangeLabel(song: ConvertedSong, r: BarRange, sections: Section[]): string {
  const full = fullRange(song);
  if (r.from === full.from && r.to === full.to) return 'Whole song';
  const s = sections.find((x) => x.range.from === r.from && x.range.to === r.to);
  return s ? s.name : `Bars ${r.from + 1}-${r.to + 1}`;
}

/** A speaker, for the Listen button. */
function ListenIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9v6h4l5 4V5L8 9z" />
      <path d="M16.5 8.5a5 5 0 010 7" />
      <path d="M19 6a8.5 8.5 0 010 12" />
    </svg>
  );
}

function SongPractice({
  score,
  song,
  opts,
}: {
  score: Score;
  song: ConvertedSong;
  opts: PlayOptions;
}) {
  const status = useInputStatus();
  const { profile } = useProfile();
  const sections = useMemo(() => sectionsOf(song), [song]);
  const [range, setRange] = useState<BarRange>(() => {
    const full = fullRange(song);
    const r = opts.range;
    return r && r.from <= full.to ? { from: r.from, to: Math.min(r.to, full.to) } : full;
  });
  const [mode, setMode] = useState<PlayMode>(opts.mode ?? 'wait');
  const [speed, setSpeed] = useState(opts.speed ?? 0.7);
  const [loop, setLoop] = useState(opts.loop ?? false);
  const [playing, setPlaying] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  // Escape closes the Sound menu and puts focus back on its button (M5).
  const soundButton = useRef<HTMLButtonElement>(null);
  const closeSound = useCallback(() => setSoundOpen(false), []);
  useEscape(soundOpen, closeSound, soundButton);
  const [metronomeOn, setMetronomeOn] = useState(false); // Off by default: the band and the guitar keep time (owner, 0.2.0).
  const [countIn, setCountIn] = useState(true);
  const profileInput = inputManager.savedProfile;
  const micSpeakers = status.kind === 'mic' && profileInput?.output === 'speakers';
  // Plan 5.3: with the mic and speakers, the backing stays at half volume or less.
  const volumeCap = micSpeakers ? 50 : 100;
  const [volume, setVolume] = useState(60);
  const shownVolume = Math.min(volume, volumeCap);
  const [backingNote, setBackingNote] = useState<string | null>(null);
  const [posMs, setPosMs] = useState<number | null>(null);
  const [countingIn, setCountingIn] = useState(false);
  const [startedAt] = useState(() => Date.now());

  const steps = useMemo(() => stepsOf(song, range), [song, range]);
  // The chords a strum may sound like instead of the expected one: the song's other chords.
  const candidatesOf = useMemo(() => {
    const all = stepsOf(song, fullRange(song));
    const barChords = song.bars.map((b) => b.chordName);
    return (step: SongStep) => songChordCandidates(step, all, barChords);
  }, [song]);
  const [state, dispatch] = useReducer(screenReducer, null, () => {
    const r = opts.range ?? fullRange(song);
    return initialScreen(
      opts.mode ?? 'wait',
      stepsOf(song, r),
      opts.loop ?? false,
      rangeEndMs(song, r),
    );
  });
  // Every pass of this screen, across mode and range changes (for Results).
  const history = useRef<{ steps: SongStep[]; passes: StepResult[][]; mode: Mode }[]>([]);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  const archive = useCallback(() => {
    const s = latest.current;
    const passes = [...s.passes, s.results];
    if (somethingPlayed(passes))
      history.current.push({ steps: s.steps, passes, mode: sessionMode(s.mode) });
  }, []);

  // New bars or a new mode: start afresh (keeping what was played for Results).
  const reset = useCallback(
    (nextMode: PlayMode, nextSteps: SongStep[], nextLoop: boolean, endMs: number) => {
      archive();
      setPlaying(false);
      dispatch({ mode: 'reset', state: initialScreen(nextMode, nextSteps, nextLoop, endMs) });
    },
    [archive],
  );

  // ---------------------------------------------------------------- input
  useEffect(() => {
    const off = inputManager.listen((events) => {
      for (const e of events) {
        if (e.type !== 'note' && e.type !== 'strum') continue;
        // Listen ignores the input: nothing the player does is judged there.
        const action = inputAction(latest.current.mode, e);
        if (action) dispatch(action);
      }
    });
    return () => {
      off();
      inputManager.setNoteTargets(null);
      inputManager.setChordTarget(null);
    };
  }, []);

  // Wait for me: listen for the current step only, from now on.
  const waitAt = state.mode === 'wait' ? state.at : -1;
  useEffect(() => {
    if (state.mode !== 'wait') return;
    const step = state.steps[state.at];
    if (!playing || !step || state.done) {
      inputManager.setNoteTargets(null);
      inputManager.setChordTarget(null);
      return;
    }
    const sr = inputSampleRate();
    const now = Math.round(clockNow() * sr) - Math.round(0.05 * sr);
    if (step.kind === 'chord') {
      inputManager.setNoteTargets(null);
      inputManager.setChordTarget(chordTargetOf(step, now, undefined, candidatesOf(step)));
    } else {
      inputManager.setChordTarget(null);
      inputManager.setNoteTargets({ targets: [noteTargetOf(step, now)], reportMisses: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, waitAt, state.mode === 'wait' && state.done, state.steps]);

  // ---------------------------------------------------------------- play along
  const backing = useRef<BackingPlayer | null>(null);
  const clicks = useRef(new ClickPlayer());
  const [backingReady, setBackingReady] = useState(false);
  const hasOtherParts = useMemo(
    () => song.tracks.some((t) => t.index !== song.trackIndex && t.hasNotes),
    [song],
  );

  useEffect(() => {
    if (mode === 'wait' || !hasOtherParts || backing.current) return;
    let live = true;
    setBackingNote('Loading the backing band…');
    void import('../audio/backing')
      .then(({ BackingPlayer, hasBacking }) =>
        hasBacking(score, song.trackIndex) ? BackingPlayer.create(score, song.trackIndex) : null,
      )
      .then(
        (p) => {
          if (!live) {
            p?.destroy();
            return;
          }
          backing.current = p;
          setBackingReady(true);
          setBackingNote(null);
        },
        (e: unknown) => {
          console.warn('[play] backing band', e);
          if (live) setBackingNote('The backing band could not load, so it is the click only.');
        },
      );
    return () => {
      live = false;
    };
  }, [mode, hasOtherParts, score, song.trackIndex]);

  useEffect(() => {
    backing.current?.setVolume(shownVolume / 100);
  }, [shownVolume, backingReady]);

  // ---------------------------------------------------------------- listen
  // The guitar playing the part: the practised bars at the chosen level.
  const listen = useRef<ListenPlayer | null>(null);
  const [listenReady, setListenReady] = useState(false);
  const [listenNote, setListenNote] = useState<string | null>(null);
  const listenPart = useMemo(
    () => ({
      notes: listenNotes(steps, song.difficulty, rangeEndMs(song, range)),
      program: listenProgram(score.tracks[song.trackIndex]?.playbackInfo.program, song.chords),
    }),
    [steps, song, range, score],
  );
  const listenPartRef = useRef(listenPart);

  useEffect(() => {
    if (mode !== 'listen' || listen.current) return;
    let live = true;
    setListenNote('Loading the guitar…');
    const { notes, program } = listenPartRef.current;
    void import('../audio/listen')
      .then(({ ListenPlayer }) => ListenPlayer.create(notes, program))
      .then(
        (p) => {
          if (!live) {
            p.destroy();
            return;
          }
          listen.current = p;
          setListenReady(true);
          setListenNote(null);
        },
        (e: unknown) => {
          console.warn('[play] listen', e);
          if (live) setListenNote('The guitar sound could not load, sorry.');
        },
      );
    return () => {
      live = false;
    };
  }, [mode]);

  // Other bars: the guitar gets their notes.
  useEffect(() => {
    if (listenPartRef.current === listenPart) return;
    listenPartRef.current = listenPart;
    listen.current?.load(listenPart.notes, listenPart.program);
  }, [listenPart]);

  useEffect(
    () => () => {
      clicks.current.stop();
      backing.current?.destroy();
      backing.current = null;
      listen.current?.destroy();
      listen.current = null;
    },
    [],
  );

  /** Stops the clicks, the backing and the guitar (`ring`: the guitar's last notes ring out). */
  const stopAlong = useCallback((ring = false) => {
    clicks.current.stop();
    backing.current?.stop();
    if (!ring) listen.current?.stop();
    inputManager.setNoteTargets(null);
    inputManager.setChordTarget(null);
    setCountingIn(false);
    setPosMs(null);
  }, []);

  /** Starts the guitar on the practised bars, with the backing and clicks (after the count-in). */
  const startListen = useCallback(() => {
    const player = listen.current;
    const first = song.bars[range.from];
    if (!player || !first) return;
    const sr = inputSampleRate();
    const beatS = ((60 / Math.max(1, first.tempoBpm)) * (4 / (first.den || 4))) / speed;
    const countBeats = countIn ? Math.max(2, Math.min(6, first.num)) : 0;
    const start = clockNow() + 0.4 + countBeats * beatS;
    const timing: AlongTiming = {
      sampleRate: sr,
      startFrame: Math.round(start * sr),
      fromMs: first.startMs,
      speed,
      latencyMs: 0,
      windowMs: 0,
    };
    dispatch({ mode: 'listen', a: { type: 'start', timing } });
    const bars = song.bars.slice(range.from, range.to + 1);
    void clicks.current.play(songClicks(bars, start, speed, countBeats, metronomeOn));
    backing.current?.start(first.startMs, speed, start);
    player.start(first.startMs, speed, start);
    setCountingIn(countBeats > 0);
  }, [song, range, speed, countIn, metronomeOn]);

  // The listen clock: where the song is, the step sounding, the end of the bars.
  const listenEnded = useRef(-1);
  useEffect(() => {
    if (!playing || mode !== 'listen') return;
    const timer = window.setInterval(() => {
      const s = latest.current;
      if (s.mode !== 'listen' || !s.timing) return;
      const t = s.timing;
      const frame = clockNow() * t.sampleRate;
      setCountingIn(frame < t.startFrame);
      setPosMs(frame < t.startFrame ? null : songMsAt(frame, t));
      dispatch({ mode: 'listen', a: { type: 'tick', frame } });
      if (
        frame >= t.startFrame &&
        songMsAt(frame, t) >= s.endMs &&
        listenEnded.current !== t.startFrame
      ) {
        listenEnded.current = t.startFrame;
        if (loop) startListen();
        else {
          setPlaying(false);
          stopAlong(true);
          dispatch({ mode: 'listen', a: { type: 'stop' } });
        }
      }
    }, 40);
    return () => window.clearInterval(timer);
  }, [playing, mode, loop, startListen, stopAlong]);

  /** Starts the practised bars on the capture clock (after the count-in). */
  const startAlong = useCallback(() => {
    const sr = inputSampleRate();
    const first = song.bars[range.from];
    if (!first) return;
    const beatS = ((60 / Math.max(1, first.tempoBpm)) * (4 / (first.den || 4))) / speed;
    const countBeats = countIn ? Math.max(2, Math.min(6, first.num)) : 0;
    const start = clockNow() + 0.4 + countBeats * beatS;
    const profile = inputManager.savedProfile;
    const timing: AlongTiming = {
      sampleRate: sr,
      startFrame: Math.round(start * sr),
      fromMs: first.startMs,
      speed,
      latencyMs: profile?.latencyMs ?? 0,
      windowMs: profile?.timingWindowMs ?? (status.kind === 'mic' ? 120 : 80),
    };
    dispatch({ mode: 'along', a: { type: 'restart', timing } });
    inputManager.setNoteTargets({
      targets: alongWindows(steps, timing).map((w) => {
        const step = steps.find((s) => s.event.id === w.id)!;
        return noteTargetOf(step, w.from, w.to);
      }),
    });
    const bars = song.bars.slice(range.from, range.to + 1);
    void clicks.current.play(songClicks(bars, start, speed, countBeats, metronomeOn));
    backing.current?.start(first.startMs, speed, start);
    setCountingIn(countBeats > 0);
  }, [song, range, speed, countIn, metronomeOn, steps, status.kind]);

  // The along clock: position, missed notes, the chord to listen for, the end of the bars.
  const lastChord = useRef<string | null>(null);
  useEffect(() => {
    if (!playing || mode !== 'along') return;
    const timer = window.setInterval(() => {
      const s = latest.current;
      if (s.mode !== 'along') return;
      const t = s.timing;
      const frame = clockNow() * t.sampleRate;
      setCountingIn(frame < t.startFrame);
      setPosMs(frame < t.startFrame ? null : songMsAt(frame, t));
      dispatch({ mode: 'along', a: { type: 'tick', frame } });
      // Listen for the next chord a little before it is due.
      const next = s.steps.find(
        (st, i) =>
          st.kind === 'chord' &&
          s.results[i]!.outcome === 'pending' &&
          stepFrame(st, t) > frame - 0.3 * t.sampleRate,
      );
      if (next && next.event.id !== lastChord.current) {
        lastChord.current = next.event.id;
        const bar = song.bars[next.seq];
        const beatS = bar ? ((60 / bar.tempoBpm) * (4 / (bar.den || 4))) / t.speed : undefined;
        inputManager.setChordTarget(
          chordTargetOf(
            next,
            Math.round(stepFrame(next, t) - 0.15 * t.sampleRate),
            beatS,
            candidatesOf(next),
          ),
        );
      }
      const lastBar = song.bars[range.to];
      const endMs = lastBar ? lastBar.startMs + lastBar.durationMs : 0;
      if (alongPassOver(s) && songMsAt(frame, t) > endMs) {
        if (loop) startAlong();
        else {
          setPlaying(false);
          stopAlong();
        }
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, mode, loop, range, song, startAlong, stopAlong, candidatesOf]);

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      if (mode !== 'wait') stopAlong();
      if (mode === 'listen') dispatch({ mode: 'listen', a: { type: 'stop' } });
      return;
    }
    if (state.mode === 'wait' && state.done) dispatch({ mode: 'wait', a: { type: 'restart' } });
    if (mode === 'listen') {
      if (!listen.current) return;
      startListen();
    }
    setPlaying(true);
    if (mode === 'along') startAlong();
  };

  const restart = () => {
    if (mode !== 'wait') stopAlong();
    reset(mode, steps, loop, rangeEndMs(song, range));
  };

  // ---------------------------------------------------------------- results
  // What was played so far (it doesn't change the history: it is also saved as it goes).
  const session = useCallback((): SongSession => {
    const s = latest.current;
    const current = [...s.passes, s.results];
    const all = somethingPlayed(current)
      ? [...history.current, { steps: s.steps, passes: current, mode: sessionMode(s.mode) }]
      : history.current;
    // The latest mode and bars played, with all their passes.
    const lastRun = all[all.length - 1];
    const barChords: Record<number, string | undefined> = {};
    for (const b of song.bars) barChords[b.seq] = b.chordName;
    const passes = lastRun?.passes ?? [s.results];
    const steps = lastRun?.steps ?? s.steps;
    const lastPass = passes[passes.length - 1] ?? [];
    const completed =
      steps.length > 0 &&
      steps.every((st, i) => !scored(st) || (lastPass[i]?.outcome ?? 'pending') !== 'pending');
    return {
      songId: song.id,
      title: song.title,
      part:
        rangeLabel(song, range, sections) === 'Whole song'
          ? undefined
          : rangeLabel(song, range, sections),
      mode: lastRun?.mode ?? sessionMode(s.mode),
      speed,
      range,
      trackIndex: song.trackIndex,
      difficulty: song.difficulty,
      steps,
      passes,
      barChords,
      minutes: Math.max(1, Math.round((Date.now() - startedAt) / 60000)),
      completed,
    };
  }, [song, range, sections, speed, startedAt]);

  // Saved as it goes (a little after each change, at least every 10 s while playing), when
  // the window closes or hides, on Done and on leaving: one practice counts as one play.
  const saveMark = useRef<SongSaveMark>(NO_SONG_SAVE);
  const saveSession = useCallback(
    async (s: SongSession) => {
      if (!profile) return;
      const next = nextSongSave(s, saveMark.current);
      if (!next) return;
      saveMark.current = next.mark;
      try {
        await updateProgress(profile.id, (doc) =>
          recordSongSave(normaliseProgress(doc), next.play, next.again),
        );
      } catch (e) {
        console.error('[play] could not save the song result', e);
      }
    },
    [profile],
  );

  const done = async () => {
    setPlaying(false);
    stopAlong();
    const s = session();
    setLastSession(s);
    await saveSession(s);
    window.location.hash = `#/results?song=${encodeURIComponent(song.id)}`;
  };

  /** When the oldest unsaved change came (performance.now()), or null. */
  const unsavedSince = useRef<number | null>(null);
  const saveNow = useRef(() => undefined as void);
  useEffect(() => {
    saveNow.current = () => {
      unsavedSince.current = null;
      void saveSession(session());
    };
  });
  useEffect(() => {
    if (!somethingPlayed([...state.passes, state.results]) && !history.current.length) return;
    const now = performance.now();
    unsavedSince.current ??= now;
    const wait = Math.min(SONG_SAVE_AFTER_MS, unsavedSince.current + SONG_SAVE_MAX_WAIT_MS - now);
    const t = window.setTimeout(() => saveNow.current(), Math.max(0, wait));
    return () => window.clearTimeout(t);
  }, [state]);
  useEffect(() => {
    const save = () => saveNow.current();
    const hidden = () => {
      if (document.visibilityState === 'hidden') save();
    };
    window.addEventListener('pagehide', save);
    window.addEventListener('beforeunload', save);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', save);
      window.removeEventListener('beforeunload', save);
      document.removeEventListener('visibilitychange', hidden);
      // Leaving without "Done" still saves what was played.
      save();
    };
  }, []);

  // ---------------------------------------------------------------- the view
  const changeMode = (m: PlayMode) => {
    if (m === mode) return;
    stopAlong();
    setMode(m);
    reset(m, steps, loop, rangeEndMs(song, range));
  };
  const changeRange = (r: BarRange) => {
    stopAlong();
    setRange(r);
    reset(mode, stepsOf(song, r), loop, rangeEndMs(song, r));
  };
  const changeLoop = (on: boolean) => {
    setLoop(on);
    if (state.mode === 'wait') dispatch({ mode: 'wait', a: { type: 'loop', on } });
  };

  // The step the picture is about.
  const at = pictureStep(state, posMs);
  const step = state.steps[at];
  const view = stepView(song, step);
  // In Listen these only show how far the guitar has got: nothing is judged.
  const shown = shownResults(state);
  const listening = state.mode === 'listen';
  const listenOver = state.mode === 'listen' && state.over && !playing;
  const chips = chipsFor(
    state.steps,
    shown,
    (state.mode === 'wait' && state.done) || listenOver ? -1 : at,
  );
  const upcoming = nextChord(song, state.steps, at, range.to);
  const currentSeq = step?.seq ?? range.from;
  const waiting = state.mode === 'wait';
  const finished = waiting
    ? state.done
    : state.mode === 'along' &&
      !playing &&
      alongPassOver(state as AlongState) &&
      state.results.some((r) => r.outcome !== 'pending' && r.outcome !== 'auto');

  let feedback: Feedback | null;
  if (state.mode === 'listen') {
    feedback = listenFeedback(state, playing, countingIn);
  } else if (waiting) {
    feedback = state.done
      ? {
          title: 'You reached the end',
          text: 'Press Done to see how it went, or play it again.',
          tone: 'clean',
          icon: '✓',
        }
      : (state.feedback ?? (playing ? cueFor(step) : null));
  } else if (countingIn && playing) {
    feedback = {
      title: 'Get ready',
      text: 'Count in with the clicks, then play.',
      tone: 'cue',
      icon: '♪',
    };
  } else feedback = state.feedback;
  if (!playing && !finished && !feedback)
    feedback = {
      title: waiting ? 'Press play when you are ready' : 'Press play to start',
      text: waiting
        ? 'The song waits for each note, so take your time.'
        : 'A count-in, then the song plays at the speed below.',
      tone: 'neutral',
      icon: '♪',
    };

  const heard = state.results.filter(
    (r, i) =>
      scored(state.steps[i]!) &&
      r.outcome !== 'pending' &&
      r.outcome !== 'skipped' &&
      r.outcome !== 'missed',
  ).length;
  const total = state.steps.filter(scored).length;
  const tries = waiting && step ? (state.results[at]?.tries ?? 0) : 0;

  // Bar strip: a window of 8 bars around where you are.
  const stripFrom = Math.max(range.from, Math.min(range.to - 7, currentSeq - 2));
  const strip = song.bars.slice(stripFrom, Math.min(range.to, stripFrom + 7) + 1);
  const label = rangeLabel(song, range, sections);
  const ready = status.phase === 'ready';

  return (
    <div className="screen play">
      <header className="bar-header play__header">
        <a href={importSongHref(song.id)} className="icon-button" aria-label="Back to the song">
          <BackIcon />
        </a>
        <h1 className="bar-header__title" data-testid="play-title">
          {song.title} <span className="play__part">· {label}</span>
        </h1>
        <div role="radiogroup" aria-label="Practice mode" className="segmented">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'listen'}
            onClick={() => changeMode('listen')}
            className="play__listen-mode"
            title="Hear a guitar play this part first"
            data-testid="mode-listen"
          >
            <ListenIcon />
            Listen
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'wait'}
            onClick={() => changeMode('wait')}
          >
            Wait for me
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'along'}
            onClick={() => changeMode('along')}
          >
            Play along
          </button>
        </div>
        <button
          type="button"
          className="action-button"
          onClick={() => void done()}
          data-testid="play-done"
        >
          <CheckIcon />
          Done
        </button>
      </header>

      {status.kind === 'mic' && (
        <div className="play__banner" role="note" data-testid="mic-banner">
          {micSpeakers
            ? 'Microphone mode · the backing band stays at half volume through your speakers'
            : 'Microphone mode · backing plays in your headphones'}
        </div>
      )}
      {(song.tuningNote || song.capoNote) && (
        <p className="play__tuning" role="note">
          {[song.tuningNote, song.capoNote].filter(Boolean).join(' ')}
        </p>
      )}
      {!ready && !listening && (
        <p className="drill__no-input" role="status">
          The app can&apos;t hear your guitar yet. <a href={hrefFor('setup')}>Set up your input</a>{' '}
          to practise with feedback.
        </p>
      )}

      <section
        className="play__strip"
        aria-label={`Where you are in ${label}`}
        data-testid="bar-strip"
      >
        {strip.map((bar) => {
          const inBar = state.steps.filter((s) => s.seq === bar.seq && scored(s)).slice(0, 8);
          const pos = bar.seq < currentSeq ? 'past' : bar.seq === currentSeq ? 'now' : 'next';
          return (
            <div key={bar.seq} className="bar-tile" data-pos={pos}>
              <span className="bar-tile__name">{bar.chordName ?? '–'}</span>
              <span className="bar-tile__ticks" aria-hidden="true">
                {inBar.map((s) => {
                  const r = shown[s.index]!;
                  const tick =
                    s.index === at && pos === 'now'
                      ? 'now'
                      : r.outcome === 'pending'
                        ? 'todo'
                        : r.outcome === 'first' || r.outcome === 'on'
                          ? 'hit'
                          : r.outcome === 'retried' || r.outcome === 'early' || r.outcome === 'late'
                            ? 'near'
                            : 'miss';
                  return <span key={s.index} data-tick={tick} />;
                })}
              </span>
            </div>
          );
        })}
      </section>

      <main className="play__main">
        <div className="play__diagram">
          <span className="play__hold">{view.heading}</span>
          {view.shape ? (
            <FretDiagram
              shape={view.shape}
              pick={view.pick}
              label={
                view.kind === 'note' && view.pick !== null
                  ? `Play ${stringShortName(view.pick)}, ${view.shape.frets[view.pick] ? `fret ${view.shape.frets[view.pick]}` : 'open'}.`
                  : `${view.heading}.${view.pick !== null ? ` Pick ${stringShortName(view.pick)}.` : ''}`
              }
            />
          ) : (
            <div className="play__empty" />
          )}
          <span className="play__hint">Thickest string on the left · numbers are your fingers</span>
        </div>

        <div className="play__side">
          <div>
            <div className="play__chips-label">
              {view.kind === 'chord' && view.pick !== null
                ? 'Pick one string at a time, left to right'
                : 'This bar, in order'}
            </div>
            <div className="play__chips" role="list" data-testid="pick-chips">
              {chips.map((c) => (
                <div key={c.id} role="listitem" className="pick-chip-song" data-state={c.state}>
                  <StringsPicture
                    strings={c.strings}
                    tone={
                      c.state === 'now'
                        ? 'var(--color-brand)'
                        : c.state === 'done'
                          ? 'var(--color-good)'
                          : c.state === 'missed'
                            ? 'var(--color-miss)'
                            : 'var(--color-string)'
                    }
                  />
                  <span>{c.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* The live region is always there, so a screen reader reads each new sentence. */}
          <div className="live-region" role="status" aria-atomic="true">
            {feedback && (
              <div className="feedback" data-tone={feedback.tone} data-testid="feedback">
                <span className="feedback__icon" aria-hidden="true">
                  {feedback.icon}
                </span>
                <span className="feedback__body">
                  <span className="feedback__title">{feedback.title}</span>
                  <span className="feedback__text">{feedback.text}</span>
                </span>
              </div>
            )}
          </div>
          {backingNote && mode !== 'wait' && <p className="play__note">{backingNote}</p>}
          {listenNote && listening && <p className="play__note">{listenNote}</p>}

          <div className="play__progress">
            {listening ? (
              <span data-testid="listen-bar">
                Bar {currentSeq - range.from + 1} of {range.to - range.from + 1}
              </span>
            ) : (
              <span data-testid="heard-count">
                {heard} of {total} heard
              </span>
            )}
            {listenOver && (
              <button
                type="button"
                className="outline-button"
                onClick={() => changeMode('wait')}
                data-testid="listen-try"
              >
                Now you try
              </button>
            )}
            {waiting && !state.done && playing && (
              <button
                type="button"
                className={tries >= 2 ? 'outline-button' : 'outline-button outline-button--plain'}
                onClick={() => dispatch({ mode: 'wait', a: { type: 'skip' } })}
                data-testid="skip-bit"
              >
                Skip this bit
              </button>
            )}
            {finished && (
              <button type="button" className="outline-button" onClick={() => void done()}>
                See how it went
              </button>
            )}
          </div>
        </div>

        {upcoming && (
          <div className="play__next">
            <span className="play__next-label">
              Next: <strong>{upcoming.name}</strong>
            </span>
            <FretDiagram
              shape={upcoming.shape}
              size="small"
              label={`Next chord: ${upcoming.name}`}
            />
            <span className="play__next-when">
              {waiting ? `after ${upcoming.stepsAway} more` : `in ${upcoming.stepsAway} notes`}
            </span>
          </div>
        )}
      </main>

      <footer className="play__footer">
        <button type="button" className="round-button" aria-label="Restart" onClick={restart}>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M4 4v6h6" />
            <path d="M4 10a8 8 0 112 6" />
          </svg>
        </button>
        <button
          type="button"
          className="play-button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={togglePlay}
          disabled={listening && !listenReady && !playing}
          data-testid="play-toggle"
        >
          {playing ? (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="4" width="4" height="16" rx="1" />
              <rect x="14" y="4" width="4" height="16" rx="1" />
            </svg>
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 4l13 8-13 8z" />
            </svg>
          )}
        </button>
        <div className="play__speed" role="group" aria-label="Speed">
          <button
            type="button"
            className="square-button"
            aria-label="Slower"
            onClick={() => setSpeed((s) => clampSpeed(s - 0.1))}
            disabled={playing && mode !== 'wait'}
          >
            −
          </button>
          <span>{Math.round(speed * 100)}% speed</span>
          <button
            type="button"
            className="square-button"
            aria-label="Faster"
            onClick={() => setSpeed((s) => clampSpeed(s + 0.1))}
            disabled={playing && mode !== 'wait'}
          >
            +
          </button>
        </div>
        <label className="play__select">
          <span>Practise</span>
          <select
            value={`${range.from}-${range.to}`}
            onChange={(e) => {
              const [a, b] = e.target.value.split('-').map(Number);
              changeRange({ from: a!, to: b! });
            }}
            data-testid="section-select"
          >
            <option value={`${fullRange(song).from}-${fullRange(song).to}`}>Whole song</option>
            {sections.map((s) => (
              <option key={`${s.range.from}-${s.range.to}`} value={`${s.range.from}-${s.range.to}`}>
                {s.name} (bars {s.range.from + 1}-{s.range.to + 1})
              </option>
            ))}
            {!sections.some((s) => s.range.from === range.from && s.range.to === range.to) &&
              label !== 'Whole song' && (
                <option value={`${range.from}-${range.to}`}>{label}</option>
              )}
          </select>
        </label>
        <label className="play__check">
          <input type="checkbox" checked={loop} onChange={(e) => changeLoop(e.target.checked)} />
          Loop
        </label>
        <div className="play__sound">
          <button
            type="button"
            className="footer-button"
            aria-expanded={soundOpen}
            onClick={() => setSoundOpen((o) => !o)}
            ref={soundButton}
          >
            Sound
          </button>
          {soundOpen && (
            <div className="sound-menu" role="group" aria-label="Sound">
              <label>
                Metronome
                <input
                  type="checkbox"
                  checked={metronomeOn}
                  onChange={(e) => setMetronomeOn(e.target.checked)}
                />
              </label>
              <label>
                Count-in
                <input
                  type="checkbox"
                  checked={countIn}
                  onChange={(e) => setCountIn(e.target.checked)}
                />
              </label>
              <label className="sound-menu__range">
                Backing volume{micSpeakers ? ' (half at most on speakers)' : ''}
                <input
                  type="range"
                  min={0}
                  max={volumeCap}
                  value={shownVolume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  disabled={!hasOtherParts}
                />
              </label>
              {!hasOtherParts && (
                <span className="sound-menu__note">This song has no other parts.</span>
              )}
              <span className="sound-menu__note">The sound plays in Listen and Play along.</span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
