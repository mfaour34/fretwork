// The Chords page: choose what to practise (redesign, December 2026; the first version
// followed Chords.dc.html and players could not see how to switch chords).
// - Your path: four stages (A·D·E, Em·Am·Dm, C·G, power chords), "You are here", what opens
//   each locked stage, the songs along the way. Tap a chord on it to see it below.
// - Suggested for today: today's plan and why.
// - Practise one chord: the tapped chord's finger picture and "Practise A".
// - Practise a change: "Between [A] and [D]", then the drill or one-minute changes.
// - Ready-made sets, "Pick my own chords" (up to 4), songs you can play now.
// Links can preselect: #/chords?chord=E, #/chords?pair=A,D (the drill's "Change chords").

import { useCallback, useEffect, useRef, useState } from 'react';
import { useEscape } from '../app/keyboard';
import { hashParams, hrefFor } from '../app/routes';
import { ChordBox } from '../components/ChordBox';
import { ChordPath } from '../components/ChordPath';
import { ChordPicker } from '../components/ChordPicker';
import { PlayIcon } from '../components/icons';
import { TopNav } from '../components/TopNav';
import { CHORDS, CHORD_PATH, type ChordName, isChordName } from '../music/chords';
import { guideFinger } from '../music/guide';
import { MAX_PICK, READY_SETS, parseSet, setLabel, setParam } from '../music/sets';
import { songsForPlayer } from '../music/songs';
import { dayPlan } from '../practice/day-plan';
import { chordLine, pathView, unlockPair, withChord } from '../practice/path';
import {
  MASTERED_PER_MINUTE,
  UNLOCK_PER_MINUTE,
  emptyProgress,
  masteredChords,
  pairOf,
  todaysPlan,
  unlockedChords,
} from '../practice/progress';
import { useProgress } from '../practice/useProgress';

function drillHref(chords: readonly string[]): string {
  return `#/chord-drill?set=${setParam(chords)}`;
}

function minuteHref(pair: readonly string[]): string {
  return `#/one-minute?pair=${setParam(pair)}`;
}

/** What the link asks for: a chord (?chord=E) or a pair (?pair=A,D). */
function linked(): { chord: ChordName | null; pair: [ChordName, ChordName] | null } {
  const params = hashParams(window.location.hash);
  const chord = params.get('chord');
  const pair = parseSet(params.get('pair'));
  return {
    chord: isChordName(chord) ? chord : null,
    pair: pair.length >= 2 ? [pair[0]!, pair[1]!] : null,
  };
}

function SwapIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 8h14l-4-4M20 16H6l4 4" />
    </svg>
  );
}

export function ChordsScreen() {
  const { doc } = useProgress();
  const progress = doc ?? emptyProgress();
  const view = pathView(progress);
  const plan = todaysPlan(progress);
  const planMinutes = dayPlan(plan).steps[0]!.minutes;
  const unlocked = unlockedChords(progress);
  const songs = songsForPlayer(masteredChords(progress));

  const [link] = useState(linked);
  const [chosenChord, setChosenChord] = useState<ChordName | null>(link.chord);
  const [chosenPair, setChosenPair] = useState<[ChordName, ChordName] | null>(link.pair);
  // Until the player chooses: today's weakest chord and slowest change.
  const chord = chosenChord ?? plan.weakest;
  const pair = chosenPair ?? plan.pair;
  const chordInfo = view.stages.flatMap((s) => s.path).find((c) => c.name === chord)!;
  const pairRecord = pairOf(progress, pair[0], pair[1]);
  const pairOptions = CHORD_PATH.filter((c) => unlocked.includes(c) || pair.includes(c));
  const guide = guideFinger(pair[0], pair[1]);

  // Arriving from the drill's "Change chords": show the pickers.
  const choose = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (link.chord || link.pair) choose.current?.scrollIntoView({ block: 'start' });
  }, [link]);

  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ChordName[]>([]);
  const pickButton = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => setPicking(false), []);
  useEscape(picking, closePicker, pickButton);
  const toggle = (name: ChordName) =>
    setPicked((p) =>
      p.includes(name) ? p.filter((x) => x !== name) : p.length < MAX_PICK ? [...p, name] : p,
    );

  const unlockFor = chordInfo.state === 'locked' ? unlockPair(chord) : null;

  return (
    <div className="screen">
      <TopNav current="chords" />
      <main className="chords">
        <div className="chords__top">
          <div className="chords__intro">
            <h1 className="chords__title">Choose what to practise</h1>
            <p className="chords__lead">
              Follow your path, or tap any chord to practise it. Open chords are bright; locked ones
              say what opens them.
            </p>
          </div>
          <section className="suggest" aria-labelledby="suggest-title">
            <span className="eyebrow">Suggested for today · {planMinutes} min</span>
            <h2 className="suggest__title" id="suggest-title">
              {plan.title}
            </h2>
            <p className="suggest__why" data-testid="plan-reason">
              {plan.reason}
            </p>
            <a
              href={drillHref(plan.set)}
              className="start-button"
              aria-label={`Start today's chords: ${plan.title}`}
            >
              <PlayIcon />
              Start
            </a>
          </section>
        </div>

        <section className="chords__path" aria-labelledby="path-title">
          <div className="chords__path-head">
            <h2 className="chords__h2" id="path-title">
              Your path
            </h2>
            <span className="chords__caption">Tap a chord to see it and practise it.</span>
          </div>
          <ChordPath
            view={view}
            selected={chord}
            onSelect={(c) => {
              setChosenChord(c);
            }}
          />
          <p className="path__next" data-testid="path-next">
            {view.next ? (
              <>
                <strong>Next to open: {view.next.chord}.</strong> Make {UNLOCK_PER_MINUTE} clean
                changes a minute between {view.next.pair[0]} and {view.next.pair[1]}
                {view.next.best ? ` (your best so far: ${view.next.best})` : ''}.{' '}
                <a href={minuteHref(view.next.pair)} className="path__next-link">
                  Time {view.next.pair[0]} and {view.next.pair[1]}
                </a>
              </>
            ) : (
              <>
                <strong>Every chord is open.</strong> Keep going until each one is mastered (
                {MASTERED_PER_MINUTE} clean changes a minute).
              </>
            )}
          </p>
        </section>

        <div className="chords__choose" ref={choose}>
          <section className="choose-card" aria-labelledby="one-title" data-testid="one-chord">
            <h2 className="choose-card__title" id="one-title">
              Practise one chord
            </h2>
            <div className="one-chord">
              <div className="one-chord__text">
                <span className="one-chord__name">{chord}</span>
                <span className="one-chord__full">{CHORDS[chord].fullName}</span>
                <p className="one-chord__line">{chordLine(chordInfo)}</p>
                {unlockFor ? (
                  <a href={minuteHref(unlockFor)} className="outline-button">
                    Time {unlockFor[0]} and {unlockFor[1]}
                  </a>
                ) : (
                  <a href={drillHref([chord])} className="start-button">
                    <PlayIcon />
                    Practise {chord}
                  </a>
                )}
              </div>
              <ChordBox chord={chord} size="medium" />
            </div>
          </section>

          <section className="choose-card" aria-labelledby="change-title" data-testid="pair-picker">
            <h2 className="choose-card__title" id="change-title">
              Practise a change
            </h2>
            <div className="pair-picker">
              <span className="pair-picker__words">Between</span>
              <ChordPicker
                label="First chord"
                value={pair[0]}
                options={pairOptions}
                onChoose={(c) => setChosenPair(withChord(pair, 0, c))}
              />
              <span className="pair-picker__words">and</span>
              <ChordPicker
                label="Second chord"
                align="right"
                value={pair[1]}
                options={pairOptions}
                onChoose={(c) => setChosenPair(withChord(pair, 1, c))}
              />
              <button
                type="button"
                className="square-button pair-picker__swap"
                aria-label="Swap the two chords"
                title="Swap the two chords"
                onClick={() => setChosenPair([pair[1], pair[0]])}
              >
                <SwapIcon />
              </button>
            </div>
            <p className="pair-picker__best" data-testid="pair-best">
              {pairRecord?.tries.length
                ? `Your best: ${pairRecord.best} clean changes a minute. ${MASTERED_PER_MINUTE} is mastered.`
                : `Not timed yet. ${MASTERED_PER_MINUTE} clean changes a minute is mastered.`}
            </p>
            {guide.kind !== 'none' && <p className="pair-picker__guide">{guide.text}</p>}
            <div className="pair-picker__actions">
              <a href={drillHref(pair)} className="start-button">
                <PlayIcon />
                Start the drill
              </a>
              <a href={minuteHref(pair)} className="outline-button">
                One-minute changes
              </a>
            </div>
          </section>
        </div>

        <section className="chords__group" aria-labelledby="sets-title">
          <h2 className="chords__h2" id="sets-title">
            Ready-made sets
          </h2>
          <div className="chords__sets">
            {READY_SETS.map((s) => (
              <div key={setLabel(s.chords)} className="set-card">
                <span className="set-card__chords">{setLabel(s.chords)}</span>
                <span className="set-card__note">{s.note}</span>
                <a
                  href={drillHref(s.chords)}
                  className="outline-button outline-button--small set-card__go"
                  aria-label={`Practise ${setLabel(s.chords)}`}
                >
                  Practise these
                </a>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="text-button text-button--brand"
            aria-expanded={picking}
            ref={pickButton}
            onClick={() => setPicking((p) => !p)}
          >
            {picking ? 'Close' : 'Pick my own chords'}
          </button>
          {picking && (
            <div className="chords__pick">
              <div
                className="chords__row"
                role="group"
                aria-label={`Pick up to ${MAX_PICK} chords`}
              >
                {CHORD_PATH.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="pick-chip"
                    aria-pressed={picked.includes(n)}
                    onClick={() => toggle(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {picked.length > 0 ? (
                <a href={drillHref(picked)} className="outline-button">
                  Repeat {setLabel(picked)} until I stop
                </a>
              ) : (
                <span className="chords__caption">Pick up to {MAX_PICK} chords.</span>
              )}
            </div>
          )}
        </section>

        <section className="chords__group chords__songs" aria-label="Songs you can play now">
          <h2 className="chords__h2">Songs you can play now</h2>
          <p className="chords__caption">
            A song unlocks when you have mastered its chords ({MASTERED_PER_MINUTE} changes a
            minute).
          </p>
          <ul className="song-list">
            {songs.map(({ song, unlocked: open, needs }) => (
              <li key={song.id} className="song-row" data-unlocked={open}>
                <span className="song-row__text">
                  <span className="song-row__title">
                    {song.title}
                    <span className="song-row__artist"> · {song.artist}</span>
                  </span>
                  <span className="song-row__note">
                    {song.chords.join(', ')} · {song.note}
                  </span>
                </span>
                {open ? (
                  song.source === 'lesson' ? (
                    <a
                      href={`${hrefFor('play')}?lesson=${song.id}`}
                      className="outline-button outline-button--small"
                    >
                      Play
                    </a>
                  ) : (
                    <a href={hrefFor('import')} className="outline-button outline-button--small">
                      Add your file
                    </a>
                  )
                ) : (
                  <span className="song-row__needs">Needs {needs.join(', ')}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
