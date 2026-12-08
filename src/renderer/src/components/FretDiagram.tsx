// A finger diagram for songs (design/Play.dc.html): the same picture as the chord box (the
// thickest string on the left, the nut at the top, a dot with the finger number for each
// fretted string, ○ open, × not played), for any shape a song uses, with the string to pick
// now highlighted in orange, named under the box, and marked "Pick ▲". One note on its own
// is the same picture with a single dot. Never tab: no numbers on lines.

import { baseFret } from '../music/chords';
import { STRING_SHORT, stringShortName } from '../music/strings';
import type { DiagramShape } from '../practice/song-view';

export interface FretDiagramProps {
  shape: DiagramShape;
  /** The string to pick now, highlighted. */
  pick?: number | null;
  size?: 'large' | 'small';
  label: string;
}

const BRAND = 'var(--color-brand)';
const FINGER = 'var(--color-finger)';
const STRING_W_LARGE = [5, 4, 3.5, 3, 2.5, 2];
const STRING_W_SMALL = [3, 2.5, 2, 2, 1.5, 1.5];

export function FretDiagram({ shape, pick = null, size = 'large', label }: FretDiagramProps) {
  const large = size === 'large';
  const gap = large ? 40 : 20;
  const left = large ? 40 : 14;
  const top = large ? 40 : 18;
  const rowH = large ? 58 : 33;
  const base = baseFret(shape.frets);
  const width = left * 2 + gap * 5;
  const height = top + rowH * 4 + (large ? 74 : 8);
  const sx = (i: number) => left + i * gap;
  const thick = large ? STRING_W_LARGE : STRING_W_SMALL;
  return (
    <svg
      className={`fret-diagram fret-diagram--${size}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      data-testid={large ? 'song-diagram' : 'next-diagram'}
    >
      {large &&
        [1, 2, 3, 4].map((k) => (
          <text key={k} x={2} y={top + (k - 0.5) * rowH + 4} className="fret-diagram__fretnum">
            {base + k - 1}
          </text>
        ))}
      <rect
        x={left - (large ? 24 : 10)}
        y={top - (large ? 8 : 5)}
        width={gap * 5 + (large ? 48 : 20)}
        height={rowH * 4 + (large ? 14 : 9)}
        rx={large ? 12 : 6}
        fill="var(--color-wood)"
      />
      <rect
        x={left}
        y={base > 1 ? top - 1 : top - (large ? 8 : 5)}
        width={gap * 5}
        height={base > 1 ? 2 : large ? 8 : 5}
        rx={2}
        fill={base > 1 ? 'var(--color-fret)' : 'var(--color-text)'}
      />
      {[1, 2, 3, 4].map((k) => (
        <rect
          key={k}
          x={left}
          y={top + k * rowH}
          width={gap * 5}
          height={large ? 2 : 1}
          fill="var(--color-fret)"
        />
      ))}
      {shape.frets.map((f, i) => {
        const w = i === pick ? thick[i]! + 3 : thick[i]!;
        return (
          <rect
            key={i}
            x={sx(i) - w / 2}
            y={top}
            width={w}
            height={rowH * 4}
            rx={1}
            fill={
              i === pick ? BRAND : f === null ? 'var(--color-string-off)' : 'var(--color-string)'
            }
          />
        );
      })}
      {shape.frets.map((f, i) => {
        const mark = f === null ? '×' : f === 0 ? '○' : '';
        return mark ? (
          <text
            key={i}
            x={sx(i)}
            y={top - (large ? 16 : 7)}
            textAnchor="middle"
            className="fret-diagram__mark"
            fill={
              f === null
                ? 'var(--color-dim)'
                : i === pick
                  ? 'var(--color-brand-text)'
                  : 'var(--color-text-soft)'
            }
          >
            {mark}
          </text>
        ) : null;
      })}
      {shape.frets.map((f, i) => {
        if (f === null || f === 0) return null;
        const y = top + (f - base + 0.5) * rowH;
        const r = large ? 19 : 10;
        const finger = shape.fingers[i];
        return (
          <g key={i}>
            <circle
              cx={sx(i)}
              cy={y}
              r={r - 1.5}
              fill={FINGER}
              stroke={i === pick ? BRAND : FINGER}
              strokeWidth={3}
            />
            {finger ? (
              <text
                x={sx(i)}
                y={y + (large ? 6 : 4)}
                textAnchor="middle"
                className="fret-diagram__finger"
                fill="var(--color-on-finger)"
              >
                {finger}
              </text>
            ) : null}
          </g>
        );
      })}
      {large &&
        STRING_SHORT.map((n, i) => (
          <text
            key={i}
            x={sx(i)}
            y={top + rowH * 4 + 26}
            textAnchor="middle"
            className="fret-diagram__name"
            data-pick={i === pick}
          >
            {n}
          </text>
        ))}
      {large && pick !== null && (
        <g aria-hidden="true">
          <rect
            x={sx(pick) - 30}
            y={top + rowH * 4 + 40}
            width={60}
            height={24}
            rx={12}
            fill={BRAND}
          />
          <text
            x={sx(pick)}
            y={top + rowH * 4 + 57}
            textAnchor="middle"
            className="fret-diagram__pick"
          >
            Pick ▲
          </text>
        </g>
      )}
      {large && base > 1 && (
        <title>{`Starts at fret ${base}. ${pick !== null ? `Pick ${stringShortName(pick)}.` : ''}`}</title>
      )}
    </svg>
  );
}

/** A tiny picture of the six strings with some highlighted (pick-order chips, bar ticks). */
export function StringsPicture({ strings, tone }: { strings: number[]; tone: string }) {
  return (
    <svg className="strings-picture" width={40} height={30} viewBox="0 0 40 30" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const on = strings.includes(i);
        const w = on ? 3.5 : [2, 1.8, 1.5, 1.2, 1, 1][i]!;
        return (
          <rect
            key={i}
            x={2 + i * 7 - w / 2 + 1}
            y={0}
            width={w}
            height={30}
            rx={1}
            fill={on ? tone : 'var(--color-line-control)'}
          />
        );
      })}
    </svg>
  );
}
