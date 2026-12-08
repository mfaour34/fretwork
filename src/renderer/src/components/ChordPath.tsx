// The learning path on the Chords page: the four stages left to right, each with its
// chords (tap one to see it and practise it), how many are mastered, what opens a locked
// stage, and the songs that open up there. The stage the player is in says "You are here".

import type { ChordName } from '../music/chords';
import { listWords } from '../practice/day-plan';
import { type PathView, type StageView, unlockPair } from '../practice/path';
import { type PathChord, UNLOCK_PER_MINUTE } from '../practice/progress';
import { CheckIcon } from './icons';

const STATE_WORDS: Record<PathChord['state'], string> = {
  mastered: 'mastered',
  learning: 'learning',
  new: 'new',
  locked: 'locked',
};

function chipLabel(chord: PathChord): string {
  const pair = chord.state === 'locked' ? unlockPair(chord.name) : null;
  return (
    `${chord.name}, ${STATE_WORDS[chord.state]}` +
    (pair
      ? `. Opens at ${UNLOCK_PER_MINUTE} clean changes a minute between ${pair[0]} and ${pair[1]}`
      : '') +
    (chord.best ? `. Best ${chord.best} changes a minute` : '')
  );
}

function LockIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M9 3v12.3A3.5 3.5 0 1 0 11 18V8h8V3z" />
    </svg>
  );
}

const BADGES: Record<StageView['state'], string> = {
  done: 'Done',
  current: 'You are here',
  open: 'In progress',
  locked: 'Locked',
};

function StageSongs({ stage }: { stage: StageView }) {
  const { songs } = stage;
  if (!songs.length) return null;
  const ready = songs.filter((s) => s.unlocked).length;
  const names = songs.slice(0, 2).map((s) => s.song.title);
  const more = songs.length - names.length;
  return (
    <div className="stage__songs" data-ready={ready > 0}>
      <NoteIcon />
      <span>
        <span className="stage__songs-names">
          {names.join(', ')}
          {more > 0 ? ` and ${more} more` : ''}
        </span>
        <span className="stage__songs-state">
          {ready === songs.length
            ? songs.length === 1
              ? 'Ready to play'
              : `All ${songs.length} ready to play`
            : ready > 0
              ? `${ready} of ${songs.length} songs ready`
              : `Songs open when you master ${listWords(stage.chords)}`}
        </span>
      </span>
    </div>
  );
}

export interface ChordPathProps {
  view: PathView;
  selected: ChordName;
  onSelect: (chord: ChordName) => void;
}

export function ChordPath({ view, selected, onSelect }: ChordPathProps) {
  return (
    <div role="radiogroup" aria-label="Chords on your path" data-testid="chord-path">
      <ol className="path">
        {view.stages.map((stage) => (
          <li
            key={stage.name}
            className="stage"
            data-state={stage.state}
            data-here={stage.index === view.current}
          >
            <div className="stage__head">
              <span className="stage__name">{stage.name}</span>
              <span className="stage__badge" data-state={stage.state}>
                {stage.state === 'done' && <CheckIcon />}
                {stage.state === 'locked' && <LockIcon />}
                {stage.index === view.current && stage.state === 'done'
                  ? 'Done · you are here'
                  : BADGES[stage.state]}
              </span>
            </div>
            <span className="stage__title">{stage.title}</span>
            <div className="stage__chords">
              {stage.path.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  role="radio"
                  aria-checked={c.name === selected}
                  tabIndex={c.name === selected ? 0 : -1}
                  className={`path-chip${stage.name === 'Stage 4' ? ' path-chip--power' : ''}`}
                  data-state={c.state}
                  aria-label={chipLabel(c)}
                  title={chipLabel(c)}
                  onClick={() => onSelect(c.name)}
                >
                  {c.name}
                  {c.state === 'mastered' && (
                    <span className="path-chip__done" aria-hidden="true">
                      <CheckIcon />
                    </span>
                  )}
                  {c.state === 'locked' && (
                    <span className="path-chip__lock" aria-hidden="true">
                      <LockIcon />
                    </span>
                  )}
                </button>
              ))}
            </div>
            <span className="stage__count">
              {stage.state === 'locked' && stage.unlock
                ? `Opens at ${stage.unlock}`
                : `${stage.mastered} of ${stage.path.length} mastered`}
            </span>
            <StageSongs stage={stage} />
          </li>
        ))}
      </ol>
    </div>
  );
}
