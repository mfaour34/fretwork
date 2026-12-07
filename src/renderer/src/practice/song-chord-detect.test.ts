// A different chord in song wait mode (M4 carry-over, `npm run test:detect`): on the mic,
// D for G, G for C and C for Em used to count as clean, because a song gave the chord tracker
// no "sounds like" candidates and most strings were "unsure". With the song's other chords
// as candidates they are "That sounded like …"; the right chords still count.

import { describe, expect, it } from 'vitest';
import { Detector } from '../audio/dsp/detector';
import type { StrumResult } from '../audio/dsp/chord-tracker';
import { CHORDS, type ChordName } from '../music/chords';
import { OPEN_MIDI } from '../music/strings';
import { matchStrums, synthTake } from '../../../test-utils/chord-harness';
import { type SongStep, initialWait, stepKind, strumCounts, waitReducer } from './song-practice';
import { chordTargetOf, songChordCandidates } from './song-view';

const SR = 48000;
const SONG: ChordName[] = ['G', 'C', 'D', 'Em'];

function chordStep(name: ChordName, index = 0): SongStep {
  const notes = CHORDS[name].frets.flatMap((f, s) =>
    f === null ? [] : [{ string: s, fret: f, midi: OPEN_MIDI[s]! + f }],
  );
  const event = {
    id: `c${index}`,
    timeMs: index * 2000,
    durationMs: 2000,
    kind: 'chord',
    notes,
    attack: true,
    scorePitch: true,
    bar: index,
    pass: 1,
    seq: index,
    chordName: name,
  } as unknown as SongStep['event'];
  return { event, index, seq: index, kind: stepKind(event) };
}

const songSteps = SONG.map((c, i) => chordStep(c, i));

/** Strums of `played` judged for the song's `expected` chord, as the Play screen asks. */
function judge(expected: ChordName, played: ChordName, seed: number): (StrumResult | null)[] {
  const step = chordStep(expected);
  const target = chordTargetOf(step, 0, undefined, songChordCandidates(step, songSteps));
  const { x, times } = synthTake({ chord: played, fault: 'clean' }, 'mic', { strums: 2, seed });
  const d = new Detector({ sampleRate: SR, levelEveryHops: 8 });
  d.setChordTarget({ ...target, kind: 'mic' });
  const out: StrumResult[] = [];
  const tail = new Float32Array(SR);
  const all = new Float32Array(x.length + tail.length);
  all.set(x);
  for (let s = 0; s < all.length; s += 128)
    for (const e of d.push(all.subarray(s, Math.min(all.length, s + 128)), s))
      if (e.type === 'strum') out.push(e.strum);
  return matchStrums(out, times, SR);
}

describe('another of the song’s chords on the mic does not move wait mode on', () => {
  it('D for G, G for C, C for Em: "That sounded like …", not counted', () => {
    const pairs: [ChordName, ChordName][] = [
      ['G', 'D'],
      ['C', 'G'],
      ['Em', 'C'],
    ];
    let strums = 0;
    let counted = 0;
    const said = new Set<string>();
    for (const [want, played] of pairs) {
      for (const seed of [1, 2]) {
        for (const r of judge(want, played, seed)) {
          expect(r, `${want} <- ${played}`).not.toBeNull();
          strums++;
          const s = waitReducer(initialWait([chordStep(want)]), { type: 'strum', strum: r! });
          if (strumCounts(r!)) counted++;
          else expect(s.at).toBe(0);
          if (s.feedback) said.add(s.feedback.title);
        }
      }
    }
    // Before: 9 of 21 such strums moved on in the validator's probe. Now at most one of 12
    // here (C for Em can still be "clean" when the A string sounds C3 and the chroma
    // match fails in one half of the stretch).
    expect(counted).toBeLessThanOrEqual(1);
    expect(strums).toBe(12);
    expect([...said].filter((t) => t.startsWith('That sounded like')).sort()).toEqual([
      'That sounded like C',
      'That sounded like D',
      'That sounded like G',
    ]);
  });

  it.each(SONG)('%s played when shown still counts', (chord) => {
    for (const seed of [1, 2]) {
      for (const r of judge(chord, chord, seed)) {
        expect(r, chord).not.toBeNull();
        expect(strumCounts(r!), `${chord}: ${r!.verdict} ${r!.strings.join(',')}`).toBe(true);
      }
    }
  });
});
