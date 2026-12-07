import { hrefFor } from '../app/routes';
import { CHORD_PATH } from '../music/chords';
import { LESSONS } from '../music/songs';
import { setParam } from '../music/sets';
import { chordState, emptyProgress, masteredChords, todaysPlan } from '../practice/progress';
import { useProgress } from '../practice/useProgress';
import type { InputStatus } from '../audio/status';
import { useInputStatus } from '../audio/useInput';
import { PlayIcon } from '../components/icons';
import { TopNav } from '../components/TopNav';

/** The "Amp or mic" tile's line. */
function inputDetail(status: InputStatus): string {
  if (status.phase === 'not-set-up') return 'Not set up yet';
  if (status.kind === 'usb-amp') return 'Using the amp over USB';
  if (status.kind === 'mic') return 'Using the microphone';
  return 'Choose the amp or a microphone';
}

export function HomeScreen() {
  const status = useInputStatus();
  const { doc } = useProgress();
  const progress = doc ?? emptyProgress();
  // Today's plan from the player's progress: the weakest chord, the slowest pair, a song.
  const plan = todaysPlan(progress);
  const song = plan.song;
  const steps = [
    {
      title: `Chords: ${plan.title}`,
      detail: '8 min · repeat until clean',
      href: `#/chord-drill?set=${setParam(plan.set)}`,
    },
    {
      title: `One-minute changes: ${plan.pair[0]} and ${plan.pair[1]}`,
      detail: '1 min · count your clean changes',
      href: `#/one-minute?pair=${setParam(plan.pair)}`,
    },
    ...(song
      ? [
          {
            title: `Song: ${song.song.title}`,
            detail: song.unlocked
              ? `6 min · ${song.song.source === 'lesson' ? 'a lesson in the app' : 'bring your Guitar Pro file'}`
              : `6 min · after you master ${song.needs.join(', ')}`,
            href:
              song.song.source === 'lesson'
                ? `${hrefFor('play')}?lesson=${song.song.id}`
                : hrefFor('import'),
          },
        ]
      : []),
  ];
  const mastered = masteredChords(progress).size;
  const nextUp = CHORD_PATH.find((c) => chordState(progress, c) !== 'mastered');
  const tiles = [
    {
      to: 'chords',
      title: 'Chords',
      detail: `${mastered} mastered${nextUp ? ` · ${nextUp} is next` : ''}`,
    },
    { to: 'import', title: 'Songs', detail: `${LESSONS.length} lessons · add a Guitar Pro file` },
    { to: 'setup', title: 'Amp or mic', detail: inputDetail(status) },
  ] as const;

  return (
    <div className="screen">
      <TopNav current="home" />
      <main className="home">
        <div className="home__intro">
          <h1>Welcome back</h1>
          <p>Today&apos;s practice takes about 15 minutes.</p>
        </div>

        <section className="plan" aria-label="Today's practice">
          <ol className="plan__steps">
            {steps.map((step, i) => (
              <li key={step.title} className="plan__step" data-current={i === 0}>
                <span className="plan__number">{i + 1}</span>
                <a href={step.href} className="plan__text">
                  <span className="plan__title">{step.title}</span>
                  <span className="plan__detail">{step.detail}</span>
                </a>
              </li>
            ))}
          </ol>
          <a href={steps[0]!.href} className="start-button">
            <PlayIcon />
            Start practice
          </a>
        </section>

        <div className="tiles">
          {tiles.map((tile) => (
            <a key={tile.to} href={hrefFor(tile.to)} className="tile">
              <span className="tile__title">{tile.title}</span>
              <span className="tile__detail">{tile.detail}</span>
            </a>
          ))}
        </div>
      </main>
    </div>
  );
}
