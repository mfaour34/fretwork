// Home's compact view of the chord path: one segment per stage (done, here, still to come)
// and "Stage 1 of 4 · 2 of 3 chords mastered". Links to the Chords page.

import { hrefFor } from '../app/routes';
import { type PathView, pathSummary } from '../practice/path';

export function PathLine({ view }: { view: PathView }) {
  const here = view.stages[view.current]!;
  return (
    <a href={hrefFor('chords')} className="path-line" data-testid="path-line">
      <span className="path-line__label">Your path</span>
      <span className="path-line__bars" aria-hidden="true">
        {view.stages.map((s) => (
          <span
            key={s.name}
            data-state={s.state}
            data-here={s.index === view.current}
            title={`${s.name}: ${s.title}`}
          />
        ))}
      </span>
      <span className="path-line__text">
        {pathSummary(view)}
        <span className="path-line__chords"> · {here.title}</span>
      </span>
    </a>
  );
}
