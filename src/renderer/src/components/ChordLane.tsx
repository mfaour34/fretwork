// The chord lane from ChordDrill.dc.html: the chord just played, the one to play now (at
// the amber line) and the ones coming up, each with its fret number per string. The
// thinnest string is drawn at the top, as the strings look from above the guitar.

import { CHORDS, type ChordName, fretsLabel, playedStrings } from '../music/chords';
import { CheckIcon } from './icons';

export interface ChordLaneProps {
  past: ChordName | null;
  now: ChordName;
  next: readonly ChordName[];
  /** The string not heard in the last strum of the current chord (drawn rose). */
  missString?: number | null;
  /** The last strum of the current chord was clean. */
  clean?: boolean;
}

const LANE_TOP = 56;
const STRING_GAP = 30;
const NAMES = ['E', 'A', 'D', 'G', 'B', 'E'];
const yOf = (s: number) => LANE_TOP + (5 - s) * STRING_GAP;

export function ChordLane({ past, now, next, missString = null, clean = false }: ChordLaneProps) {
  const columns: { name: ChordName; x: number; when: 'past' | 'now' | 'next' }[] = [];
  if (past) columns.push({ name: past, x: 6, when: 'past' });
  columns.push({ name: now, x: 24, when: 'now' });
  next.slice(0, 4).forEach((n, k) => columns.push({ name: n, x: 42 + k * 18, when: 'next' }));
  const label = `Chord lane with the fret to press on each string. Now: ${now}, frets ${fretsLabel(CHORDS[now].frets)} from the thickest string to the thinnest. Coming up: ${next.slice(0, 3).join(', ')}.`;

  return (
    <section className="lane-wrap" aria-label="Chord lane">
      <div className="lane" role="img" aria-label={label} data-testid="chord-lane">
        {NAMES.map((n, s) => (
          <span key={s}>
            <span className="lane__string" style={{ top: yOf(s), height: s < 3 ? 2 : 1 }} />
            <span className="lane__string-name" style={{ top: yOf(s) - 16 }}>
              {n}
            </span>
          </span>
        ))}
        <span className="lane__now-line" />
        {columns.map((col, k) => {
          const c = CHORDS[col.name];
          const played = playedStrings(c.frets);
          const low = played[0] ?? 0;
          return (
            <span key={`${col.name}-${k}`} data-when={col.when}>
              <span className="lane__name" data-when={col.when} style={{ left: `${col.x}%` }}>
                {col.name}
              </span>
              <span
                className="lane__bar"
                data-when={col.when}
                style={{ left: `${col.x}%`, top: yOf(5), height: yOf(low) - yOf(5) }}
              />
              {c.frets.map((f, s) => {
                const state =
                  f === null
                    ? 'muted'
                    : col.when === 'past'
                      ? 'past'
                      : col.when === 'now'
                        ? s === missString
                          ? 'miss'
                          : clean
                            ? 'clean'
                            : 'now'
                        : 'next';
                return (
                  <span
                    key={s}
                    className="lane__mark"
                    data-state={state}
                    style={{ left: `${col.x}%`, top: yOf(s) }}
                  >
                    {f === null ? '×' : f}
                  </span>
                );
              })}
            </span>
          );
        })}
        {clean && (
          <span className="lane__clean" aria-hidden="true">
            <CheckIcon />
          </span>
        )}
      </div>
    </section>
  );
}
