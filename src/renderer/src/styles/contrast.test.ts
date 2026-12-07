// M5 accessibility: the design tokens' text and focus colours meet WCAG AA contrast on the
// grounds they are used on (4.5:1 for text, 3:1 for large text and for focus rings, chart
// marks and other non-text parts).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8');

function token(name: string): string {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (!m) throw new Error(`no token --color-${name}`);
  return m[1]!;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5;
const LARGE_OR_UI = 3;

const GROUNDS = ['ground', 'surface', 'surface-sunken', 'surface-raised'];

/** [foreground, background, minimum]: every text colour on every ground it can sit on. */
const PAIRS: [string, string, number][] = [
  ...[
    'text',
    'text-soft',
    'muted',
    'dim',
    'amber',
    'amber-soft',
    'amber-hover',
    'cyan',
    'rose',
    'rose-soft',
  ].flatMap((fg) => GROUNDS.map((bg): [string, string, number] => [fg, bg, TEXT])),
  ['amber-text', 'amber-ground', TEXT],
  ['amber-text', 'surface', TEXT],
  ['amber-soft', 'amber-ground', TEXT],
  ['text', 'amber-ground', TEXT],
  ['cyan-text', 'cyan-ground', TEXT],
  ['cyan', 'cyan-ground', TEXT],
  ['text', 'cyan-ground', TEXT],
  ['on-amber', 'amber', TEXT],
  ['on-amber', 'amber-hover', TEXT],
  ['on-amber', 'amber-soft', TEXT],
  // Non-text: the focus ring and chart marks.
  ...GROUNDS.map((bg): [string, string, number] => ['amber', bg, LARGE_OR_UI]),
  ['cyan', 'surface', LARGE_OR_UI],
];

/** `fg` at `alpha` over `bg` (an element with opacity), as a hex colour. */
function blend(fg: string, bg: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5]
    .map((i) =>
      Math.round(ch(fg, i) * alpha + ch(bg, i) * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** Colours written directly in the stylesheets (not tokens), on their grounds. */
const LITERALS: [string, string, string, number][] = [
  ['heard pick chip (songs.css)', '#7fa9b3', token('cyan-ground'), TEXT],
  ['bar tile, played (songs.css)', '#7fa9b3', token('surface-sunken'), TEXT],
  [
    'chord lane, past (practice.css, 80%)',
    blend('#7fa9b3', token('surface-sunken'), 0.8),
    token('surface-sunken'),
    LARGE_OR_UI,
  ],
  ['result bar, needs work (songs.css)', '#ffc2cc', token('ground'), TEXT],
  ['tick on cyan (practice.css)', '#0e2a30', token('cyan'), LARGE_OR_UI],
  ['mic banner (songs.css)', '#d5e4ee', '#1b2530', TEXT],
  [
    'locked song row (80%)',
    blend(token('muted'), token('surface-sunken'), 0.8),
    token('surface-sunken'),
    TEXT,
  ],
];

describe('stylesheet colours: contrast (WCAG AA)', () => {
  it.each(LITERALS)('%s', (_name, fg, bg, min) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
  });
});

describe('design tokens: contrast (WCAG AA)', () => {
  it('computes contrast the WCAG way', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it.each(PAIRS)('%s on %s is at least %s:1', (fg, bg, min) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(min);
  });
});
