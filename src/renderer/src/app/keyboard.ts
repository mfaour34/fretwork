// Keyboard help for every screen (M5 accessibility pass):
// - Arrow keys move through a radio group (speed, mode, part...) and choose the option, as
//   in a native radio group. Tab still moves in and out of the group.
// - Space opens a link, as it presses a button ("Start practice" is a link that looks like
//   a button).
// - useEscape: Escape closes an open menu or panel and puts focus back on its button.

import { type RefObject, useEffect } from 'react';

const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp']);

/** The radio to move to from `current` in its group, or null. Exported for tests. */
export function nextRadio(current: HTMLElement, key: string): HTMLElement | null {
  const group = current.closest('[role="radiogroup"]');
  if (!group) return null;
  const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter(
    (r) => !(r as HTMLButtonElement).disabled && r.getAttribute('aria-disabled') !== 'true',
  );
  const i = radios.indexOf(current);
  if (i < 0 || radios.length < 2) return null;
  if (NEXT_KEYS.has(key)) return radios[(i + 1) % radios.length]!;
  if (PREV_KEYS.has(key)) return radios[(i - 1 + radios.length) % radios.length]!;
  if (key === 'Home') return radios[0]!;
  if (key === 'End') return radios[radios.length - 1]!;
  return null;
}

export function handleKeyboardHelp(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.getAttribute('role') === 'radio') {
    const to = nextRadio(target, e.key);
    if (to) {
      e.preventDefault();
      to.focus();
      to.click();
    }
    return;
  }
  if (e.key === ' ' && !e.shiftKey && target instanceof HTMLAnchorElement && target.href) {
    e.preventDefault();
    target.click();
  }
}

export function useKeyboardHelp(): void {
  useEffect(() => {
    window.addEventListener('keydown', handleKeyboardHelp);
    return () => window.removeEventListener('keydown', handleKeyboardHelp);
  }, []);
}

/** While `open`, Escape calls `close` and moves focus back to `returnTo` (the opener). */
export function useEscape(
  open: boolean,
  close: () => void,
  returnTo?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close();
      returnTo?.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, returnTo]);
}
