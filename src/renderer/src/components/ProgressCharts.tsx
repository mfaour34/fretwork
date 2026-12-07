// The Progress screen's charts (M5): plain SVG, no chart library. Each chart has a short
// spoken summary (aria-label) and a hidden table with the numbers for screen readers.

import { MASTERED_PER_MINUTE, UNLOCK_PER_MINUTE } from '../practice/progress';
import { PLAN_MINUTES } from '../practice/day-plan';
import {
  type ChordSeries,
  type DayMinutes,
  dayAndMonth,
  minutesText,
  weekdayOf,
} from '../practice/practice-log';

/** Rounds a chart's top up to a tidy number. */
function niceMax(value: number, step: number): number {
  return Math.max(step, Math.ceil(value / step) * step);
}

// ---------------------------------------------------------------- minutes per day

const MW = 880;
const MH = 230;
const M_TOP = 26;
const M_BOTTOM = 46;
const M_LEFT = 8;
const M_RIGHT = 70;

export function MinutesChart({ days }: { days: DayMinutes[] }) {
  const top = niceMax(Math.max(PLAN_MINUTES, ...days.map((d) => d.minutes)), 5);
  const plotH = MH - M_TOP - M_BOTTOM;
  const slot = (MW - M_LEFT - M_RIGHT) / days.length;
  const barW = Math.min(36, slot * 0.6);
  const y = (m: number) => M_TOP + plotH - (m / top) * plotH;
  const practised = days.filter((d) => d.seconds > 0);
  const total = practised.reduce((s, d) => s + d.minutes, 0);
  const summary = practised.length
    ? `Practice minutes, the last ${days.length} days: ${minutesText(total)} on ${practised.length} day${practised.length === 1 ? '' : 's'}.`
    : `No practice in the last ${days.length} days.`;
  return (
    <figure className="chart" data-testid="minutes-chart">
      <svg
        viewBox={`0 0 ${MW} ${MH}`}
        className="chart__svg"
        role="img"
        aria-label={summary}
        preserveAspectRatio="xMidYMid meet"
      >
        {/* The day's plan, as a goal line. */}
        <line
          x1={M_LEFT}
          x2={MW - M_RIGHT}
          y1={y(PLAN_MINUTES)}
          y2={y(PLAN_MINUTES)}
          className="chart__goal"
        />
        <text x={MW - M_RIGHT + 8} y={y(PLAN_MINUTES) + 5} className="chart__goal-label">
          {PLAN_MINUTES} min
        </text>
        <line x1={M_LEFT} x2={MW - M_RIGHT} y1={y(0)} y2={y(0)} className="chart__axis" />
        {days.map((d, k) => {
          const cx = M_LEFT + slot * (k + 0.5);
          const h = y(0) - y(d.minutes);
          return (
            <g key={d.day} data-today={d.isToday}>
              {d.seconds > 0 ? (
                <>
                  <rect
                    x={cx - barW / 2}
                    y={y(0) - Math.max(h, 3)}
                    width={barW}
                    height={Math.max(h, 3)}
                    rx={6}
                    className="chart__bar"
                  />
                  <text x={cx} y={y(0) - Math.max(h, 3) - 8} className="chart__value">
                    {d.minutes}
                  </text>
                </>
              ) : (
                <circle cx={cx} cy={y(0) - 4} r={3} className="chart__empty" />
              )}
              <text x={cx} y={MH - 26} className="chart__day">
                {d.isToday ? 'Today' : weekdayOf(d.day)}
              </text>
              <text x={cx} y={MH - 8} className="chart__date">
                {dayAndMonth(d.day).split(' ')[0]}
              </text>
            </g>
          );
        })}
      </svg>
      <table className="visually-hidden">
        <caption>Practice minutes per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Minutes</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <td>
                {weekdayOf(d.day)} {dayAndMonth(d.day)}
              </td>
              <td>{d.minutes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

// ---------------------------------------------------------------- a chord's best over time

const CW = 880;
const CH = 260;
const C_TOP = 24;
const C_BOTTOM = 34;
const C_LEFT = 16;
const C_RIGHT = 190;
/** Points shown (the most recent days practised). */
export const CHORD_POINTS = 12;

export function ChordChart({ series }: { series: ChordSeries }) {
  const points = series.points.slice(-CHORD_POINTS);
  const top = niceMax(Math.max(MASTERED_PER_MINUTE + 5, ...points.map((p) => p.best)), 10);
  const plotH = CH - C_TOP - C_BOTTOM;
  const plotW = CW - C_LEFT - C_RIGHT;
  const y = (v: number) => C_TOP + plotH - (v / top) * plotH;
  const x = (k: number) =>
    points.length <= 1
      ? C_LEFT + plotW / 2
      : C_LEFT + 24 + (k * (plotW - 48)) / (points.length - 1);
  const path = points.map((p, k) => `${k ? 'L' : 'M'}${x(k)},${y(p.best)}`).join(' ');
  const last = points[points.length - 1];
  const summary = points.length
    ? `${series.chord}: best one-minute changes on ${points.length} day${points.length === 1 ? '' : 's'}, from ${points[0]!.best} to ${last!.best}. Best ever ${series.best}.`
    : `${series.chord}: best ever ${series.best}.`;
  const refs = [
    { v: UNLOCK_PER_MINUTE, label: `${UNLOCK_PER_MINUTE}: next chord opens` },
    { v: MASTERED_PER_MINUTE, label: `${MASTERED_PER_MINUTE}: mastered` },
  ];
  return (
    <figure className="chart" data-testid="chord-chart">
      <svg
        viewBox={`0 0 ${CW} ${CH}`}
        className="chart__svg"
        role="img"
        aria-label={summary}
        preserveAspectRatio="xMidYMid meet"
      >
        {refs.map((r) => (
          <g key={r.v}>
            <line x1={C_LEFT} x2={CW - C_RIGHT} y1={y(r.v)} y2={y(r.v)} className="chart__goal" />
            <text x={CW - C_RIGHT + 10} y={y(r.v) + 5} className="chart__goal-label">
              {r.label}
            </text>
          </g>
        ))}
        <line x1={C_LEFT} x2={CW - C_RIGHT} y1={y(0)} y2={y(0)} className="chart__axis" />
        {points.length > 1 && <path d={path} className="chart__line" />}
        {points.map((p, k) => (
          <g key={p.day}>
            <circle cx={x(k)} cy={y(p.best)} r={6} className="chart__dot" />
            <text x={x(k)} y={y(p.best) - 12} className="chart__value">
              {p.best}
            </text>
            <text x={x(k)} y={CH - 8} className="chart__date">
              {dayAndMonth(p.day).replace(/(\w{3})\w*$/, '$1')}
            </text>
          </g>
        ))}
      </svg>
      <table className="visually-hidden">
        <caption>Best one-minute changes with {series.chord}, per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Best</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.day}>
              <td>{dayAndMonth(p.day)}</td>
              <td>{p.best}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
