// The chord drill (ChordDrill.dc.html): string check, hold, changes, mix. The chord lane,
// the finger diagram with each string's state, one feedback sentence, the streak, and the
// speed, move-on and skip controls. The metronome runs on the capture clock.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { hashParams, hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import { inputManager } from '../audio/input-manager';
import { Metronome, timingOf } from '../audio/metronome';
import { useInputStatus } from '../audio/useInput';
import { ChordBox } from '../components/ChordBox';
import { ChordLane } from '../components/ChordLane';
import { BackIcon, CheckIcon } from '../components/icons';
import { CHORDS, baseFret } from '../music/chords';
import { guideFinger } from '../music/guide';
import { parseSet, setLabel, setParam } from '../music/sets';
import { targetFor } from '../music/targets';
import { TuningWatch, tuningHint } from '../music/tuning';
import {
  BEATS_PER_BAR,
  type MoveOn,
  SPEEDS,
  STAGES,
  STAGE_NAMES,
  STREAK_GOAL,
  type Speed,
  bpmFor,
  currentStep,
  drillReducer,
  initialDrill,
  lane,
  skipLabel,
  target,
} from '../practice/drill';
import {
  type SessionStrums,
  emptySession,
  normaliseProgress,
  recordSession,
  sessionDelta,
  sessionIsEmpty,
  todaysPlan,
} from '../practice/progress';
import { updateProgress } from '../practice/useProgress';
import { inputSampleRate, useStrums } from '../practice/useStrums';

/** On the beat, a strum this much before the change is already for the new chord (s). */
const EARLY_STRUM_S = 0.15;

/** The drill saves this long after the last judged strum... */
const SAVE_AFTER_MS = 2000;
/** ...or this long after the first unsaved one, while strums keep coming (validation round 2). */
const SAVE_MAX_WAIT_MS = 10_000;

function chosenSet() {
  return parseSet(hashParams(window.location.hash).get('set'));
}

/** The Chords page with this drill's chord or pair chosen in its pickers. */
function changeChordsHref(set: readonly string[]): string {
  if (set.length === 1) return `#/chords?chord=${setParam(set)}`;
  if (set.length === 2) return `#/chords?pair=${setParam(set)}`;
  return hrefFor('chords');
}

export function ChordDrillScreen() {
  const { profile } = useProfile();
  const status = useInputStatus();
  const [set, setSet] = useState(chosenSet);
  const [state, dispatch] = useReducer(drillReducer, set, (s) =>
    initialDrill(s.length ? s : ['A', 'D']),
  );
  const [speed, setSpeed] = useState<Speed>(0.5);
  const [tuningLine, setTuningLine] = useState<string | null>(null);
  const [beat, setBeat] = useState<number | null>(null);
  const tuning = useRef(new TuningWatch());
  const metronome = useRef<Metronome | null>(null);
  const profileAtStart = useRef(profile?.id ?? null);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  // No set in the link: today's drill, from the player's progress.
  useEffect(() => {
    if (set.length || !profile) return;
    let live = true;
    void window.fretwork.store.readProfile(profile.id, 'chordProgress').then((doc) => {
      if (!live) return;
      const plan = todaysPlan(normaliseProgress(doc));
      setSet(plan.set);
      window.history.replaceState(null, '', `#/chord-drill?set=${setParam(plan.set)}`);
    });
    return () => {
      live = false;
    };
  }, [set.length, profile]);

  // Today's plan arrives after the first render: start the drill again with its set.
  useEffect(() => {
    if (set.length && set.join() !== latest.current.set.join()) dispatch({ type: 'reset', set });
  }, [set]);

  const step = currentStep(state);
  const now = target(state);
  const { past, next } = lane(state);
  // Each strum is judged against the chord due at its onset (validation round 2): the target
  // applies from the change, a little before it on the beat (a strum just ahead of the
  // click is for the new chord). The beat also bounds how far apart one slow strum's
  // onsets can be.
  const clicking = step.stage !== 'string-check' && status.phase === 'ready';
  const changeFrom = state.changeFrom;
  const early = state.moveOn === 'beat' ? EARLY_STRUM_S : 0;
  const beatS = clicking ? 60 / bpmFor(speed) : undefined;
  const chordTarget = useMemo(
    () => ({
      ...targetFor(now, state.set),
      ...(changeFrom !== null
        ? { fromFrame: Math.round((changeFrom - early) * inputSampleRate()) }
        : {}),
      ...(beatS ? { beatS } : {}),
    }),
    [now, state.set, changeFrom, early, beatS],
  );

  // Save the session's strums to the player's progress as it goes (a couple of seconds
  // after the last change, and at least every SAVE_MAX_WAIT_MS while playing on) and when
  // leaving, so closing the window loses nothing. Only what was added since the last save
  // is written.
  useEffect(() => {
    profileAtStart.current ??= profile?.id ?? null;
  }, [profile]);
  const saved = useRef<SessionStrums>(emptySession());
  /** When the oldest unsaved change came (performance.now()), or null. */
  const unsavedSince = useRef<number | null>(null);
  const save = useCallback(() => {
    const id = profileAtStart.current;
    const session = latest.current.session;
    const delta = sessionDelta(session, saved.current);
    unsavedSince.current = null;
    if (!id || sessionIsEmpty(delta)) return;
    saved.current = session;
    void updateProgress(id, (doc) => recordSession(doc, delta)).catch((e: unknown) =>
      console.error('[drill] could not save progress', e),
    );
  }, []);
  useEffect(() => {
    if (sessionIsEmpty(sessionDelta(state.session, saved.current))) return;
    const now = performance.now();
    unsavedSince.current ??= now;
    const wait = Math.min(SAVE_AFTER_MS, unsavedSince.current + SAVE_MAX_WAIT_MS - now);
    const t = window.setTimeout(save, Math.max(0, wait));
    return () => window.clearTimeout(t);
  }, [state.session, save]);
  useEffect(() => {
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [save]);

  const onStrum = useCallback((strum: StrumResult) => {
    const rate = inputSampleRate();
    const time = strum.frame / rate;
    const profileInput = inputManager.savedProfile;
    const timing = timingOf(
      time,
      metronome.current?.nearestBeat(time) ?? null,
      profileInput?.latencyMs ?? 0,
      profileInput?.timingWindowMs ?? 100,
    );
    tuning.current.add(strum.cents);
    const out = tuning.current.outOfTune();
    setTuningLine(out === null ? null : tuningHint(out));
    dispatch({ type: 'strum', result: strum, time, timing });
  }, []);
  useStrums(status.phase === 'ready' ? chordTarget : null, onStrum);

  // The metronome: on for every step but the string check.
  useEffect(() => {
    if (!clicking) return;
    const m = new Metronome();
    metronome.current = m;
    const off = m.onBeat(({ time, index }) => {
      setBeat(index);
      dispatch({ type: 'beat', time });
    });
    void m.start(bpmFor(speed));
    return () => {
      off();
      m.stop();
      metronome.current = null;
    };
    // The tempo changes in place (below); restart only when clicking starts or stops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clicking]);
  useEffect(() => {
    metronome.current?.setBpm(bpmFor(speed));
  }, [speed]);

  const stageIdx = STAGES.indexOf(step.stage);
  const fb = state.feedback;
  const guide = step.stage === 'changes' ? guideFinger(step.chords[0]!, step.chords[1]!) : null;
  const isClean = fb?.tone === 'clean' && step.stage !== 'string-check';
  const base = baseFret(CHORDS[now].frets);
  const ready = status.phase === 'ready';

  return (
    <div className="screen drill">
      <header className="bar-header">
        <a href={hrefFor('chords')} className="icon-button" aria-label="Back to chords">
          <BackIcon />
        </a>
        <span className="drill__step">
          <span className="drill__dots" aria-hidden="true">
            {STAGES.map((s, k) => (
              <span key={s} data-on={k <= stageIdx} />
            ))}
          </span>
          <h1 className="drill__step-label">
            Step {stageIdx + 1} of 4 · {STAGE_NAMES[step.stage]}
          </h1>
        </span>
        <span className="drill__what" data-testid="drill-what">
          <span>
            Practising <strong>{setLabel(state.set)}</strong>
          </span>
          <a href={changeChordsHref(state.set)} className="small-link drill__change">
            Change chords
          </a>
        </span>
        <a href={hrefFor('chords')} className="action-button">
          <CheckIcon />
          I&apos;m done
        </a>
      </header>

      {!ready && (
        <p className="drill__no-input" role="status">
          The app can&apos;t hear your guitar yet. <a href={hrefFor('setup')}>Set up your input</a>{' '}
          to get feedback on each strum.
        </p>
      )}

      <ChordLane
        past={past}
        now={now}
        next={next}
        clean={isClean}
        beat={clicking ? beat : null}
        beatsPerBar={BEATS_PER_BAR}
      />

      <main className="drill__main">
        <div className="drill__diagram">
          <span className="drill__put">
            Put your fingers here
            {base > 1 && <span className="drill__base">starts at fret {base}</span>}
          </span>
          <ChordBox chord={now} strings={state.strings} guideFinger={guide?.finger ?? null} />
          <span className="drill__hint">Numbers in the dots are your fingers · 1 = index</span>
          {CHORDS[now].kind === 'power' && (
            <span className="drill__hint drill__hint--power">
              Play only the strings with dots. Rest your index finger lightly on the others, or your
              palm near the bridge, to keep them quiet.
            </span>
          )}
        </div>

        <div className="drill__side">
          {/* The live region is always there, so a screen reader reads each new sentence. */}
          <div className="live-region" role="status" aria-atomic="true">
            {fb && (
              <div className="feedback" data-tone={fb.tone} data-testid="feedback">
                <span className="feedback__icon" aria-hidden="true">
                  {fb.icon}
                </span>
                <span className="feedback__body">
                  <span className="feedback__title">{fb.title}</span>
                  <span className="feedback__text">{fb.text}</span>
                </span>
              </div>
            )}
          </div>
          {guide && guide.kind !== 'none' && fb?.title.startsWith('Change between') !== true && (
            <p className="drill__guide">{guide.text}</p>
          )}
          <div className="streak">
            <span className="streak__label">Clean in a row</span>
            <span className="streak__cells" aria-hidden="true">
              {Array.from({ length: STREAK_GOAL }, (_, k) => (
                <span key={k} data-on={k < Math.min(state.streak, STREAK_GOAL)} />
              ))}
            </span>
            <strong>
              {Math.min(state.streak, STREAK_GOAL)} / {STREAK_GOAL}
            </strong>
          </div>
          {step.stage === 'changes' && (
            <a
              href={`#/one-minute?pair=${setParam(step.chords)}`}
              className="outline-button"
              data-testid="one-minute-link"
            >
              Next: one-minute changes
            </a>
          )}
          {tuningLine && (
            <p className="tuning-hint" role="status">
              {tuningLine}
            </p>
          )}
        </div>
      </main>

      <footer className="drill__footer">
        <div role="radiogroup" aria-label="Speed" className="segmented">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === speed}
              onClick={() => setSpeed(s)}
            >
              {s * 100}%
            </button>
          ))}
        </div>
        <button
          type="button"
          className="footer-button"
          onClick={() =>
            dispatch({
              type: 'move-on',
              moveOn: (state.moveOn === 'clean' ? 'beat' : 'clean') as MoveOn,
            })
          }
        >
          Move on: <strong>{state.moveOn === 'clean' ? 'when clean' : 'on the beat'}</strong>
        </button>
        <button type="button" className="footer-button" onClick={() => dispatch({ type: 'skip' })}>
          Skip to {skipLabel(state)}
        </button>
      </footer>
    </div>
  );
}
