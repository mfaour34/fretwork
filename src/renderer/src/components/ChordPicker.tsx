// A chord slot with a "Change" button that opens a small list of chords to choose from
// (the Chords page's "Practise a change: between [A] and [D]", and the one-minute changes screen).
// Escape or a click outside closes the list; arrow keys move through it.

import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useEscape } from '../app/keyboard';
import type { ChordName } from '../music/chords';

export interface ChordPickerProps {
  /** "First chord": read aloud with the value. */
  label: string;
  value: ChordName;
  options: readonly ChordName[];
  onChoose: (chord: ChordName) => void;
  /** While the minute runs, the chords can't change. */
  disabled?: boolean;
  size?: 'normal' | 'large';
  /** Marks the chord to play next (one-minute changes). */
  highlight?: boolean;
  /** Which edge the list lines up with (the right-hand slot opens leftwards). */
  align?: 'left' | 'right';
}

export function ChordPicker({
  label,
  value,
  options,
  onChoose,
  disabled = false,
  size = 'normal',
  highlight = false,
  align = 'left',
}: ChordPickerProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEscape(open, close, button);

  // A click anywhere else closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Opening the list puts focus on the chord chosen now.
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }, [open]);

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!step || i < 0 || !items.length) return;
    e.preventDefault();
    items[(i + step + items.length) % items.length]!.focus();
  };

  const choose = (c: ChordName) => {
    setOpen(false);
    button.current?.focus();
    if (c !== value) onChoose(c);
  };

  return (
    <span className={`chord-picker chord-picker--${size}`} ref={root}>
      <button
        ref={button}
        type="button"
        className="chord-picker__button"
        data-next={highlight || undefined}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${label}: ${value}. Change`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="chord-picker__value">{value}</span>
        {!disabled && (
          <span className="chord-picker__change" aria-hidden="true">
            Change
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </span>
        )}
      </button>
      {open && !disabled && (
        <div
          ref={menu}
          className={`chord-picker__menu chord-picker__menu--${align}`}
          style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 6)}, 56px)` }}
          role="group"
          aria-label={`Choose the ${label.toLowerCase()}`}
          onKeyDown={onMenuKey}
        >
          {options.map((c) => (
            <button
              key={c}
              type="button"
              className="chord-picker__option"
              aria-pressed={c === value}
              onClick={() => choose(c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
