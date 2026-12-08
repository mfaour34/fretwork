// M5 accessibility, Calm theme: the design tokens' text and focus colours meet WCAG AA
// contrast on the grounds they are used on (4.5:1 for text, 3:1 for large text and for
// focus rings, chart marks and other non-text parts).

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

/** Every ground text sits on: the page, cards, sunken areas and the tinted panels. */
const GROUNDS = [
  'ground',
  'surface',
  'surface-sunken',
  'surface-raised',
  'peach',
  'sage',
  'brand-ground',
  'good-ground',
];

/** [foreground, background, minimum]: every text colour on every ground it can sit on. */
const PAIRS: [string, string, number][] = [
  ...[
    'text',
    'text-soft',
    'muted',
    'dim',
    'brand-text',
    'brand-ink',
    'good-text',
    'miss',
    'miss-text',
  ].flatMap((fg) => GROUNDS.map((bg): [string, string, number] => [fg, bg, TEXT])),
  ['miss-text', 'miss-ground', TEXT],
  ['text', 'miss-ground', TEXT],
  // Text on fills: the orange buttons and cards, the finger dots, the board.
  ['on-brand', 'brand', TEXT],
  ['on-brand', 'brand-hover', TEXT],
  ['on-finger', 'finger', TEXT],
  ['on-finger', 'text', TEXT],
  ['text-soft', 'wood', TEXT],
  // Non-text: the focus ring on every ground and (dark) on the orange cards, ticks on green,
  // chart marks, hit and miss marks, and the dots and strings on the board.
  ...GROUNDS.map((bg): [string, string, number] => ['brand-text', bg, LARGE_OR_UI]),
  ['text', 'brand', LARGE_OR_UI],
  ['on-good', 'good', LARGE_OR_UI],
  ['good', 'surface', LARGE_OR_UI],
  ['good', 'ground', LARGE_OR_UI],
  ['good', 'brand-ground', LARGE_OR_UI],
  ['miss', 'surface', LARGE_OR_UI],
  ['miss', 'good-ground', LARGE_OR_UI],
  ['finger', 'wood', LARGE_OR_UI],
  ['string', 'wood', LARGE_OR_UI],
  ['good', 'wood', LARGE_OR_UI],
  ['miss', 'wood', LARGE_OR_UI],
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

/** Text drawn at less than full opacity (the element and its ground fade together). */
const FADED: [string, string, string, number][] = [
  [
    'chord lane, past (practice.css, 80%)',
    blend(token('good-text'), token('surface'), 0.8),
    token('surface'),
    LARGE_OR_UI,
  ],
];

describe('faded text: contrast (WCAG AA)', () => {
  it.each(FADED)('%s', (_name, fg, bg, min) => {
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

  // Product rule: a hit and a miss differ in lightness as well as hue and shape (filled
  // green vs hollow rose with an X or "?").
  it('hit and miss differ in lightness', () => {
    expect(contrast(token('good'), token('miss'))).toBeGreaterThanOrEqual(1.4);
  });
});
