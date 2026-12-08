// The finger diagram ("Put your fingers here"), as in ChordDrill.dc.html and
// OneMinute.dc.html: strings top to bottom from the nut, the thickest string on the left,
// a dot with the finger number for each fretted string, ○ for open and × for unplayed
// strings, and each string's state after a strum (green heard, rose "?" not heard, rose "!"
// extra). Shapes that don't start at the nut show their starting fret.

import type { StringView } from '../practice/drill';
import { CHORDS, type ChordName, baseFret, fretsLabel } from '../music/chords';
import { STRING_SHORT, stringShortName } from '../music/strings';

export interface ChordBoxProps {
  chord: ChordName;
  /** Each string's state after the last strum; omit for a plain diagram. */
  strings?: readonly StringView[];
  /** A finger to highlight (the anchor or guide finger for changes). */
  guideFinger?: number | null;
  size?: 'large' | 'medium' | 'small';
  /** Extra words for the label read aloud. */
  note?: string;
}

const GOOD = 'var(--color-good)';
const MISS = 'var(--color-miss)';
const FINGER = 'var(--color-finger)';

export function ChordBox({
  chord,
  strings,
  guideFinger = null,
  size = 'large',
  note,
}: ChordBoxProps) {
  const c = CHORDS[chord];
  const base = baseFret(c.frets);
  const large = size === 'large';
  const gap = large ? 36 : 32;
  const left = large ? 30 : 20;
  const top = large ? 36 : 24;
  const fretGap = 50;
  const width = left * 2 + gap * 5;
  const height = top + fretGap * 4 + (large ? 30 : 14);
  const sx = (i: number) => left + i * gap;
  const status = (i: number): StringView => strings?.[i] ?? (c.frets[i] === null ? 'off' : 'todo');
  const bad = (v: StringView) => v === 'miss' || v === 'extra';

  const label =
    `${c.fullName} chord diagram${base > 1 ? `, starting at fret ${base}` : ''}: frets ${fretsLabel(c.frets)} from the thickest string to the thinnest.` +
    (strings
      ? ' ' +
        strings
          .map((v, i) =>
            v === 'miss'
              ? `${stringShortName(i)} not heard`
              : v === 'extra'
                ? `${stringShortName(i)} rang but shouldn't`
                : null,
          )
          .filter(Boolean)
          .join('. ')
      : '') +
    (note ? ` ${note}` : '');

  return (
    <svg
      className={`chord-box chord-box--${size}`}
      width={width}
      height={height}
      viewBox={`-4 ${large ? -4 : -14} ${width + 8} ${height + (large ? 8 : 18)}`}
      role={size === 'small' ? undefined : 'img'}
      aria-label={size === 'small' ? undefined : label}
      aria-hidden={size === 'small' ? true : undefined}
      data-testid={size === 'small' ? undefined : 'chord-box'}
    >
      {/* Fret numbers on the left (large only) */}
      {large &&
        [1, 2, 3, 4].map((k) => (
          <text key={k} x={1} y={top + (k - 0.5) * fretGap + 4} className="chord-box__fretnum">
            {base + k - 1}
          </text>
        ))}
      {/* A light wood board behind the strings */}
      <rect
        x={left - (large ? 18 : 16)}
        y={top - 5}
        width={gap * 5 + (large ? 36 : 32)}
        height={fretGap * 4 + 11}
        rx={large ? 12 : 10}
        fill="var(--color-wood)"
      />
      {/* Nut, or a plain line when the shape starts higher up */}
      <rect
        x={left}
        y={base > 1 ? top - 1 : top - 5}
        width={gap * 5}
        height={base > 1 ? 2 : 7}
        rx={2}
        fill={base > 1 ? 'var(--color-fret)' : 'var(--color-text)'}
      />
      {[1, 2, 3, 4].map((k) => (
        <rect
          key={k}
          x={left}
          y={top + k * fretGap}
          width={gap * 5}
          height={2}
          fill="var(--color-fret)"
        />
      ))}
      {c.frets.map((f, i) => {
        const v = status(i);
        return (
          <rect
            key={i}
            x={sx(i) - (bad(v) ? 2 : 1)}
            y={top}
            width={bad(v) ? 4 : 2}
            height={fretGap * 4}
            fill={
              bad(v)
                ? MISS
                : v === 'ok'
                  ? GOOD
                  : f === null
                    ? 'var(--color-string-off)'
                    : 'var(--color-string)'
            }
          />
        );
      })}
      {/* Marks above the nut */}
      {c.frets.map((f, i) => {
        const v = status(i);
        const mark =
          v === 'miss' ? '?' : v === 'extra' ? '!' : f === null ? '×' : f === 0 ? '○' : '';
        const color = bad(v)
          ? MISS
          : f === null
            ? 'var(--color-dim)'
            : v === 'ok'
              ? 'var(--color-good-text)'
              : 'var(--color-text-soft)';
        return mark ? (
          <text
            key={i}
            x={sx(i)}
            y={top - 12}
            textAnchor="middle"
            className="chord-box__mark"
            fill={color}
          >
            {mark}
          </text>
        ) : null;
      })}
      {/* Finger dots */}
      {c.frets.map((f, i) => {
        if (f === null || f === 0) return null;
        const v = status(i);
        const miss = v === 'miss';
        const guide = guideFinger !== null && c.fingers[i] === guideFinger;
        const y = top + (f - base + 0.5) * fretGap;
        const r = large ? 16 : 15;
        return (
          <g key={i}>
            <circle
              cx={sx(i)}
              cy={y}
              r={r - 1.5}
              fill={miss ? 'var(--color-surface)' : guide ? 'var(--color-text)' : FINGER}
              stroke={miss ? MISS : guide ? 'var(--color-brand)' : FINGER}
              strokeWidth={3}
            />
            <text
              x={sx(i)}
              y={y + 5}
              textAnchor="middle"
              className="chord-box__finger"
              fill={miss ? 'var(--color-miss-text)' : 'var(--color-on-finger)'}
            >
              {c.fingers[i]}
            </text>
          </g>
        );
      })}
      {large &&
        STRING_SHORT.map((n, i) => (
          <text
            key={i}
            x={sx(i)}
            y={top + fretGap * 4 + 22}
            textAnchor="middle"
            className="chord-box__name"
          >
            {n}
          </text>
        ))}
    </svg>
  );
}
