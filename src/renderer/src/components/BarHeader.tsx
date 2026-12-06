import type { ReactNode } from 'react';
import { type ScreenId, hrefFor } from '../app/routes';
import { BackIcon } from './icons';

export interface BarHeaderProps {
  back: ScreenId;
  backLabel: string;
  title: string;
  /** Right-hand actions, such as "I'm done". */
  children?: ReactNode;
}

/** The practice-screen header: square back button, title, actions. */
export function BarHeader({ back, backLabel, title, children }: BarHeaderProps) {
  return (
    <header className="bar-header">
      <a href={hrefFor(back)} className="icon-button" aria-label={backLabel}>
        <BackIcon />
      </a>
      <h1 className="bar-header__title">{title}</h1>
      {children}
    </header>
  );
}
