// The Chords page (Chords.dc.html): today's drill, the chord path (the next chord unlocks
// at 30 changes a minute), the power-chord stage, ready-made sets, "Pick my own chords" (up
// to 4), and the songs the player can play now.

import { useCallback, useRef, useState } from 'react';
import { useEscape } from '../app/keyboard';
import { hrefFor } from '../app/routes';
import { CheckIcon, PlayIcon } from '../components/icons';
import { TopNav } from '../components/TopNav';
import { CHORD_PATH, type ChordName, OPEN_PATH, POWER_PATH } from '../music/chords';
import { MAX_PICK, READY_SETS, setLabel, setParam } from '../music/sets';
import { songsForPlayer } from '../music/songs';
import {
  type PathChord,
  UNLOCK_PER_MINUTE,
  emptyProgress,
  masteredChords,
  pathStates,
  todaysPlan,
} from '../practice/progress';
import { useProgress } from '../practice/useProgress';
import { dayPlan } from '../practice/day-plan';

const STATE_WORDS: Record<PathChord['state'], string> = {
  mastered: 'mastered',
  learning: 'learning',
  new: 'new',
  locked: 'locked',
};

function drillHref(chords: readonly string[]): string {
  return `#/chord-drill?set=${setParam(chords)}`;
}

function PathChip({
  chord,
  prev,
  power,
}: {
  chord: PathChord;
  prev: string | null;
  power?: boolean;
}) {
  const locked = chord.state === 'locked';
  const label =
    `${chord.name}, ${STATE_WORDS[chord.state]}` +
    (locked && prev ? `. Unlocks when ${prev} reaches ${UNLOCK_PER_MINUTE} changes a minute` : '') +
    (chord.best ? `. Best ${chord.best} changes a minute` : '');
  const className = `path-chip${power ? ' path-chip--power' : ''}`;
  if (locked) {
    return (
      <span className={className} data-state="locked" role="img" aria-label={label} title={label}>
        {chord.name}
      </span>
    );
  }
  return (
    <a
      href={drillHref([chord.name])}
      className={className}
      data-state={chord.state}
      aria-label={label}
    >
      {chord.name}
      {chord.state === 'mastered' && (
        <span className="path-chip__done" aria-hidden="true">
          <CheckIcon />
        </span>
      )}
    </a>
  );
}

export function ChordsScreen() {
  const { doc } = useProgress();
  const progress = doc ?? emptyProgress();
  const plan = todaysPlan(progress);
  const open = pathStates(progress, OPEN_PATH);
  const power = pathStates(progress, POWER_PATH);
  const songs = songsForPlayer(masteredChords(progress));
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ChordName[]>([]);
  const pickButton = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => setPicking(false), []);
  useEscape(picking, closePicker, pickButton);
  const drillMinutes = dayPlan(plan).steps[0]!.minutes;

  const toggle = (name: ChordName) =>
    setPicked((p) =>
      p.includes(name) ? p.filter((x) => x !== name) : p.length < MAX_PICK ? [...p, name] : p,
    );

  return (
    <div className="screen">
      <TopNav current="chords" />
      <main className="chords">
        <section className="chords__today" aria-label="Today's chords">
          <span className="eyebrow">Today&apos;s chords · {drillMinutes} min</span>
          <h1 className="chords__title">{plan.title}</h1>
          <a href={drillHref(plan.set)} className="start-button start-button--large">
            <PlayIcon />
            Start
          </a>
        </section>

        <section className="chords__group" aria-label="Your chords">
          <span className="chords__caption">Your chords · click one to practise it</span>
          <div className="chords__row" data-testid="chord-path">
            {open.map((c, i) => (
              <PathChip key={c.name} chord={c} prev={OPEN_PATH[i - 1] ?? null} />
            ))}
          </div>
        </section>

        <section className="chords__group" aria-label="Power chords">
          <span className="chords__caption">Power chords · after the open chords</span>
          <div className="chords__row">
            {power.map((c, i) => (
              <PathChip
                key={c.name}
                chord={c}
                power
                prev={i < 2 ? OPEN_PATH[OPEN_PATH.length - 1]! : POWER_PATH[i - 1]!}
              />
            ))}
          </div>
        </section>

        <section className="chords__group" aria-label="Ready-made sets">
          <span className="chords__caption">Ready-made sets</span>
          <div className="chords__sets">
            {READY_SETS.map((s) => (
              <a key={setLabel(s.chords)} href={drillHref(s.chords)} className="set-card">
                <span className="set-card__chords">{setLabel(s.chords)}</span>
                <span className="set-card__note">{s.note}</span>
              </a>
            ))}
          </div>
        </section>

        <section className="chords__group">
          <button
            type="button"
            className="text-button text-button--amber"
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
            A song unlocks when you have mastered its chords (60 changes a minute).
          </p>
          <ul className="song-list">
            {songs.map(({ song, unlocked, needs }) => (
              <li key={song.id} className="song-row" data-unlocked={unlocked}>
                <span className="song-row__text">
                  <span className="song-row__title">
                    {song.title}
                    <span className="song-row__artist"> · {song.artist}</span>
                  </span>
                  <span className="song-row__note">
                    {song.chords.join(', ')} · {song.note}
                  </span>
                </span>
                {unlocked ? (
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
