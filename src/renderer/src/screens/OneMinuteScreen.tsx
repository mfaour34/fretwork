// One-minute changes (OneMinute.dc.html): switch between two chords for a minute. The app
// counts the clean changes; − and + fix the count. A personal best per pair; 60 is mastered.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { goTo, hashParams, hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import { useInputStatus } from '../audio/useInput';
import { BackIcon } from '../components/icons';
import { ChordBox } from '../components/ChordBox';
import { ChordPicker } from '../components/ChordPicker';
import { CHORD_PATH, type ChordName } from '../music/chords';
import { guideFinger } from '../music/guide';
import { parseSet, setParam } from '../music/sets';
import { targetFor } from '../music/targets';
import { TuningWatch, tuningHint } from '../music/tuning';
import {
  MINUTE_S,
  initialOneMinute,
  nextChord,
  oneMinuteReducer,
  timeLeft,
} from '../practice/one-minute';
import { withChord } from '../practice/path';
import {
  MASTERED_PER_MINUTE,
  emptyProgress,
  pairOf,
  recordOneMinute,
  todaysPlan,
  unlockedChords,
} from '../practice/progress';
import { useProgress } from '../practice/useProgress';
import { markPracticeActive } from '../practice/usePracticeClock';
import { inputSampleRate, useStrums } from '../practice/useStrums';

const RING = 854.5; // circumference of the timer ring (r = 136)

function chosenPair(): [ChordName, ChordName] | null {
  const p = parseSet(hashParams(window.location.hash).get('pair'));
  return p.length >= 2 ? [p[0]!, p[1]!] : null;
}

export function OneMinuteScreen() {
  const { profile } = useProfile();
  const status = useInputStatus();
  const progress = useProgress();
  const [linked] = useState(chosenPair);
  const pair: [ChordName, ChordName] = useMemo(
    () => linked ?? (progress.doc ? todaysPlan(progress.doc).pair : ['A', 'D']),
    [linked, progress.doc],
  );
  const [state, dispatch] = useReducer(oneMinuteReducer, pair, initialOneMinute);
  const [tuningLine, setTuningLine] = useState<string | null>(null);
  const tuning = useRef(new TuningWatch());
  const saved = useRef(false);

  useEffect(() => {
    if (state.pair.join() !== pair.join()) dispatch({ type: 'reset', pair });
  }, [pair, state.pair]);

  const next = nextChord(state);
  const chordTarget = useMemo(() => targetFor(next, pair), [next, pair]);
  const onStrum = useCallback((strum: StrumResult) => {
    tuning.current.add(strum.cents);
    const out = tuning.current.outOfTune();
    setTuningLine(out === null ? null : tuningHint(out));
    // Strums and onsets on the capture clock, so a strum that got no result shows.
    dispatch({ type: 'strum', result: strum, time: strum.frame / inputSampleRate() });
  }, []);
  const onOnset = useCallback((frame: number) => {
    dispatch({ type: 'onset', time: frame / inputSampleRate() });
  }, []);
  useStrums(status.phase === 'ready' ? chordTarget : null, onStrum, onOnset);

  // The minute's clock.
  useEffect(() => {
    if (state.phase !== 'running') return;
    const t = window.setInterval(() => {
      dispatch({ type: 'tick', time: performance.now() / 1000 });
      // The minute running is practice, even when counting by hand (M5 practice time).
      markPracticeActive();
    }, 100);
    return () => window.clearInterval(t);
  }, [state.phase]);

  // Save the count once the minute is up.
  const { update } = progress;
  useEffect(() => {
    if (state.phase !== 'finished' || saved.current || !profile) return;
    saved.current = true;
    void update((doc) => recordOneMinute(doc, pair[0], pair[1], state.count), profile.id);
  }, [state.phase, state.count, pair, profile, update]);

  const record = progress.doc ? pairOf(progress.doc, pair[0], pair[1]) : undefined;
  const tries = record?.tries ?? [];
  const best = record?.best ?? 0;
  const guide = guideFinger(pair[0], pair[1]);
  const ringOffset = Math.round((RING * state.elapsed) / MINUTE_S);
  const result =
    state.phase !== 'finished'
      ? null
      : state.count >= MASTERED_PER_MINUTE
        ? `${state.count} clean changes: ${pair[0]} to ${pair[1]} is mastered!`
        : state.count > best
          ? `${state.count} clean changes: a new best!`
          : `${state.count} clean changes. Your best is ${Math.max(best, state.count)}.`;
  const toggleLabel =
    state.phase === 'running'
      ? 'Pause'
      : state.phase === 'paused'
        ? 'Resume'
        : state.phase === 'finished'
          ? 'Try again'
          : 'Start';
  const toggle = () => {
    const now = performance.now() / 1000;
    if (state.phase === 'running') dispatch({ type: 'pause', time: now });
    else if (state.phase === 'finished') {
      saved.current = false;
      dispatch({ type: 'reset' });
    } else dispatch({ type: 'start', time: now });
  };

  // The two chords can be changed right here (not while the minute runs). A new pair is a
  // new link, so the screen starts again with that pair's tries and best.
  const options = CHORD_PATH.filter(
    (c) => unlockedChords(progress.doc ?? emptyProgress()).includes(c) || pair.includes(c),
  );
  const changePair = (slot: 0 | 1, chord: ChordName) => {
    goTo(`#/one-minute?pair=${setParam(withChord(pair, slot, chord))}`);
  };
  const fingerNote =
    guide.finger === null
      ? undefined
      : guide.kind === 'anchor'
        ? `Keep finger ${guide.finger} down.`
        : guide.kind === 'shape'
          ? `Keep the shape: finger ${guide.finger} leads.`
          : `Guide finger ${guide.finger}.`;
  const box = (name: ChordName, slot: 0 | 1) => (
    <div className="minute__chord">
      <ChordPicker
        label={slot === 0 ? 'First chord' : 'Second chord'}
        value={name}
        options={options}
        size="large"
        highlight={name === next}
        align={slot === 0 ? 'left' : 'right'}
        disabled={state.phase === 'running'}
        onChoose={(c) => changePair(slot, c)}
      />
      <ChordBox chord={name} size="medium" guideFinger={guide.finger} note={fingerNote} />
    </div>
  );

  return (
    <div className="screen minute">
      <header className="bar-header">
        <a href={hrefFor('chords')} className="icon-button" aria-label="Back to chords">
          <BackIcon />
        </a>
        <h1 className="bar-header__title">
          One-minute changes · {pair[0]} and {pair[1]}
        </h1>
        <span className="bar-header__note">
          Switch as often as you can. Only clean chords count.
        </span>
      </header>

      {status.phase !== 'ready' && (
        <p className="drill__no-input" role="status">
          The app can&apos;t hear your guitar yet, so count with + and −, or{' '}
          <a href={hrefFor('setup')}>set up your input</a>.
        </p>
      )}

      <main className="minute__main">
        {box(state.pair[0], 0)}
        <div className="minute__centre">
          <div className="minute__ring">
            <svg width="300" height="300" viewBox="0 0 300 300" aria-hidden="true">
              <circle
                cx="150"
                cy="150"
                r="136"
                fill="none"
                stroke="var(--color-line)"
                strokeWidth="14"
              />
              <circle
                cx="150"
                cy="150"
                r="136"
                fill="none"
                stroke="var(--color-amber)"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={RING}
                strokeDashoffset={ringOffset}
                transform="rotate(-90 150 150)"
              />
            </svg>
            <div className="minute__count" data-testid="minute-count">
              <span className="minute__number">{state.count}</span>
              <span className="minute__label">clean changes</span>
              <span className="minute__time">
                {state.phase === 'finished' ? 'Time!' : timeLeft(state)}
              </span>
            </div>
          </div>
          <div className="minute__buttons">
            <button
              type="button"
              className="square-button"
              aria-label="Count one less"
              onClick={() => dispatch({ type: 'adjust', by: -1 })}
            >
              −
            </button>
            <button type="button" className="primary-button minute__toggle" onClick={toggle}>
              {toggleLabel}
            </button>
            <button
              type="button"
              className="square-button"
              aria-label="Count one more"
              onClick={() => dispatch({ type: 'adjust', by: 1 })}
            >
              +
            </button>
          </div>
          <span className="minute__fix">Count wrong? Fix it with − and +.</span>
          {result && <p className="minute__result">{result}</p>}
          {/* Read out the count as it changes (not the ticking clock), then the result. */}
          <span className="visually-hidden" role="status">
            {result ?? `${state.count} clean change${state.count === 1 ? '' : 's'}`}
          </span>
          {tuningLine && <p className="tuning-hint">{tuningLine}</p>}
        </div>
        {box(state.pair[1], 1)}
      </main>

      <footer className="minute__footer">
        <div className="minute__guide">
          <span className="minute__guide-badge" aria-hidden="true">
            {guide.finger ?? '·'}
          </span>
          <span>{guide.text}</span>
        </div>
        <div className="minute__history">
          <span className="minute__history-label">
            {tries.length === 0
              ? 'No tries yet'
              : tries.length === 1
                ? 'Your last try'
                : `Your last ${tries.length} tries`}{' '}
            at {pair[0]} and {pair[1]} · best {best} · mastered at {MASTERED_PER_MINUTE}
          </span>
          <div
            className="minute__bars"
            role="img"
            aria-label={tries.length ? `Last tries: ${tries.join(', ')}` : 'No tries yet'}
          >
            {tries.map((v, i) => (
              <span
                key={i}
                style={{ height: Math.max(2, Math.round((v / MASTERED_PER_MINUTE) * 48)) }}
              />
            ))}
            <span className="minute__goal" title={`Goal ${MASTERED_PER_MINUTE}`} />
          </div>
        </div>
        <span className="spacer" />
        <a
          href={`#/chord-drill?set=${setParam(pair)}`}
          className="outline-button outline-button--plain"
        >
          Next: mix {pair[0]} and {pair[1]}
        </a>
      </footer>
    </div>
  );
}
