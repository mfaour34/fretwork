import { hrefFor } from '../app/routes';
import { pillView } from '../audio/status';
import { useInputLevel, useInputStatus } from '../audio/useInput';

export interface ReadyPillProps {
  /** "ready": input heard and fine. "attention": something needs fixing. "checking": opening. */
  tone: 'ready' | 'attention' | 'checking';
  label: string;
  /** The guitar is being heard right now (the dot lights up). */
  hearing?: boolean;
}

/** The one status light on Home: input and signal. Clicking it opens Setup. */
export function ReadyPill({ tone, label, hearing = false }: ReadyPillProps) {
  return (
    <a
      href={hrefFor('setup')}
      className={`ready-pill ready-pill--${tone}`}
      data-testid="ready-pill"
      data-tone={tone}
      data-hearing={hearing}
      title="Input setup"
    >
      <span className="ready-pill__dot" aria-hidden="true" />
      {label}
    </a>
  );
}

/** The Ready pill wired to the input manager. */
export function LiveReadyPill() {
  const status = useInputStatus();
  const { hearing } = useInputLevel();
  const view = pillView(status);
  return (
    <ReadyPill tone={view.tone} label={view.label} hearing={view.tone === 'ready' && hearing} />
  );
}
