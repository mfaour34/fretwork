// The anchor or guide finger for a change between two shapes (plan M3, changes): a finger
// that stays put (anchor) or slides along its string (guide). Power-chord moves are "keep
// the shape, slide the hand" (plan section 3).

import { CHORDS, type ChordName } from './chords';
import { fingerName, stringName } from './strings';

export interface GuideFinger {
  kind: 'anchor' | 'guide' | 'shape' | 'none';
  /** The finger (1-4) to highlight, if any. */
  finger: number | null;
  /** One sentence for the player. */
  text: string;
}

interface Placement {
  string: number;
  fret: number;
}

function placements(name: ChordName): Map<number, Placement> {
  const c = CHORDS[name];
  const out = new Map<number, Placement>();
  c.fingers.forEach((f, s) => {
    const fret = c.frets[s];
    if (f && fret) out.set(f, { string: s, fret });
  });
  return out;
}

export function guideFinger(from: ChordName, to: ChordName): GuideFinger {
  const a = placements(from);
  const b = placements(to);
  // The same shape moved: every finger keeps its distance to the others.
  if (a.size > 1 && a.size === b.size) {
    const [f0] = a.keys();
    const pa = a.get(f0!)!;
    const pb = b.get(f0!);
    if (pb) {
      const ds = pb.string - pa.string;
      const df = pb.fret - pa.fret;
      const same = [...a].every(([f, p]) => {
        const q = b.get(f);
        return q && q.string - p.string === ds && q.fret - p.fret === df;
      });
      if (same && (ds !== 0 || df !== 0)) {
        let text: string;
        if (ds === 0)
          text = `Keep the shape and slide your hand from fret ${pa.fret} to fret ${pb.fret}.`;
        else if (df === 0)
          text = `Keep the shape and move it one string ${ds > 0 ? 'thinner' : 'thicker'}${Math.abs(ds) > 1 ? ` (${Math.abs(ds)} strings)` : ''}.`;
        else
          text = `Keep the shape: move it one string ${ds > 0 ? 'thinner' : 'thicker'} and slide from fret ${pa.fret} to fret ${pb.fret}.`;
        return { kind: 'shape', finger: 1, text };
      }
    }
  }
  for (const [f, p] of a) {
    const q = b.get(f);
    if (q && q.string === p.string && q.fret === p.fret)
      return {
        kind: 'anchor',
        finger: f,
        text: `Anchor finger: keep your ${fingerName(f)} on ${stringName(p.string)}, fret ${p.fret}. Don't lift it.`,
      };
  }
  for (const [f, p] of a) {
    const q = b.get(f);
    if (q && q.string === p.string)
      return {
        kind: 'guide',
        finger: f,
        text: `Guide finger: your ${fingerName(f)} slides along ${stringName(p.string)}, fret ${p.fret} to fret ${q.fret}. Don't lift it.`,
      };
  }
  return {
    kind: 'none',
    finger: null,
    text: 'No finger can stay: lift all your fingers together and land them as one shape.',
  };
}
