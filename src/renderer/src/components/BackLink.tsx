import type { ReactNode } from 'react';
import { type ScreenId, hrefFor } from '../app/routes';
import { BackIcon } from './icons';

/** The text back link used by Setup, Import and Results. */
export function BackLink({ to, children }: { to: ScreenId; children: ReactNode }) {
  return (
    <a href={hrefFor(to)} className="back-link">
      <BackIcon />
      {children}
    </a>
  );
}
