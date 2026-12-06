import { hrefFor } from '../app/routes';

export interface ReadyPillProps {
  /** "ready": input heard and fine. "attention": something needs fixing (M2 fills this in). */
  state: 'ready' | 'attention';
  label: string;
}

/** The one status light on Home: input and signal. Clicking it opens Setup. */
export function ReadyPill({ state, label }: ReadyPillProps) {
  return (
    <a
      href={hrefFor('setup')}
      className={state === 'ready' ? 'ready-pill' : 'ready-pill ready-pill--attention'}
      data-testid="ready-pill"
    >
      <span className="ready-pill__dot" aria-hidden="true" />
      {label}
    </a>
  );
}
