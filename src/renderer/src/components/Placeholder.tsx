import type { ReactNode } from 'react';

export interface PlaceholderProps {
  /** Omit when the screen's header already holds the h1. */
  title?: string;
  /** One line on what lands here, and in which milestone. */
  note: string;
  children?: ReactNode;
}

/** Stand-in content for screens that later milestones fill in. */
export function Placeholder({ title, note, children }: PlaceholderProps) {
  return (
    <main className="placeholder">
      {title && <h1>{title}</h1>}
      <p className="placeholder__note" data-testid="milestone-note">
        {note}
      </p>
      {children}
    </main>
  );
}
