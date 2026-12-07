// The chord lane: one horizontal row of chord names, read left to right. The chord just
// played, the one to play now (big, amber), a small finger diagram of the next one, and the
// ones after. The click's beats fill in under the current chord, so the lane moves with the
// beat. No string lines and no fret numbers: the players can't read tab (owner decision,
// M3 validation), so nothing here may look like a tab staff.

import type { ChordName } from '../music/chords';
import { ChordBox } from './ChordBox';
import { CheckIcon } from './icons';

export interface ChordLaneProps {
  past: ChordName | null;
  now: ChordName;
  next: readonly ChordName[];
  /** The last strum of the current chord was clean. */
  clean?: boolean;
  /** The beat of the bar just played (0-based), while the click runs. */
  beat?: number | null;
  beatsPerBar?: number;
}

export function ChordLane({
  past,
  now,
  next,
  clean = false,
  beat = null,
  beatsPerBar = 4,
}: ChordLaneProps) {
  const [first, ...later] = next;
  const label = `Chord lane. Now: ${now}. Coming up: ${next.slice(0, 3).join(', ')}.`;
  return (
    <section className="lane-wrap" aria-label="Chord lane">
      <div className="lane" role="img" aria-label={label} data-testid="chord-lane">
        <span className="lane__past">{past ?? ''}</span>
        <span className="lane__now" data-clean={clean}>
          <span className="lane__now-name">
            {now}
            {clean && (
              <span className="lane__clean" aria-hidden="true">
                <CheckIcon />
              </span>
            )}
          </span>
          <span className="lane__beats" aria-hidden="true">
            {Array.from({ length: beatsPerBar }, (_, k) => (
              <span key={k} data-on={beat !== null && k <= beat % beatsPerBar} />
            ))}
          </span>
        </span>
        {first && (
          <span className="lane__next">
            <span className="lane__next-label">Next</span>
            <span className="lane__next-name">{first}</span>
            <ChordBox chord={first} size="small" />
          </span>
        )}
        <span className="lane__later">
          {later.slice(0, 3).map((c, k) => (
            <span key={k}>{c}</span>
          ))}
        </span>
      </div>
    </section>
  );
}
