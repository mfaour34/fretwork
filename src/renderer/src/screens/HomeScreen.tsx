import { hrefFor } from '../app/routes';
import { LESSONS } from '../music/songs';
import { dayPlan, planIntro } from '../practice/day-plan';
import { minutesToday } from '../practice/practice-log';
import { pathView } from '../practice/path';
import { emptyProgress, todaysPlan } from '../practice/progress';
import { useProgress } from '../practice/useProgress';
import type { InputStatus } from '../audio/status';
import { useInputStatus } from '../audio/useInput';
import { PlayIcon } from '../components/icons';
import { PathLine } from '../components/PathLine';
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
  // Today's plan from the player's progress (the weakest chord, the slowest pair, a song),
  // fitted into about 15 minutes (M5).
  const today = todaysPlan(progress);
  const plan = dayPlan(today);
  const path = pathView(progress);
  const steps = plan.steps;
  const intro = planIntro(doc ? minutesToday(doc, new Date()) : 0);
  const tiles = [
    {
      to: 'chords',
      title: 'Chords',
      detail: path.next
        ? `Choose what to practise · ${path.next.chord} opens next`
        : 'Choose what to practise',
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
          <p data-testid="plan-intro">{intro}</p>
        </div>

        <PathLine view={path} />

        <section className="plan" aria-label="Today's practice">
          <ol className="plan__steps">
            {steps.map((step, i) => (
              <li key={step.title} className="plan__step" data-current={i === 0}>
                <span className="plan__number" aria-hidden="true">
                  {i + 1}
                </span>
                <a href={step.href} className="plan__text" data-testid={`plan-step-${step.kind}`}>
                  <span className="plan__title">{step.title}</span>
                  <span className="plan__detail">{step.detail}</span>
                </a>
              </li>
            ))}
          </ol>
          <p className="plan__later" data-testid="plan-reason">
            Why these chords: {today.reason}
          </p>
          {plan.later && <p className="plan__later">{plan.later}</p>}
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
