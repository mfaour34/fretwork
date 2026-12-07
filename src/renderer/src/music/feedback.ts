// One sentence of feedback per strum (plan 5.2 step 6), in the priority order the detector
// already applied: sounds like another chord, then a string not heard, then an extra
// string, then clean. "Not heard" and "unsure", never "wrong".

import type { StrumResult } from '../audio/dsp/chord-tracker';
import { CHORDS, type ChordName, playedStrings } from './chords';
import { stringName, stringNameCapital } from './strings';

export type Tone = 'clean' | 'fault' | 'neutral';

export interface Feedback {
  title: string;
  text: string;
  tone: Tone;
  /** The mark in the round badge: ✓ clean, ? not heard / sounds like, ! extra, … unsure. */
  icon: string;
}

/** How the strum sat against the click, in "on the beat" mode. */
export type Timing = 'on' | 'early' | 'late' | null;

export type StrumLike = Pick<
  StrumResult,
  'verdict' | 'faultString' | 'soundsLike' | 'driven' | 'strings'
>;

/** The sentence about an extra string, by which side of the shape it rang on. */
export function extraText(name: ChordName, s: number): string {
  const chord = CHORDS[name];
  const played = playedStrings(chord.frets);
  const thicker = s < played[0]!;
  if (chord.kind === 'power') {
    return thicker
      ? `${stringNameCapital(s)} rang. Touch it lightly with the tip of your index finger to mute it.`
      : 'The thinner strings rang. Let your index finger rest lightly across them to mute them.';
  }
  return thicker
    ? chord.tips.extraString
    : `${stringNameCapital(s)} rang. Stop your strum before it.`;
}

export function strumFeedback(name: ChordName, r: StrumLike, timing: Timing = null): Feedback {
  const chord = CHORDS[name];
  if (r.verdict === 'sounds-like' && r.soundsLike) {
    const like = chord.tips.soundsLike.find((n) => n.name === r.soundsLike);
    return {
      title: `That sounded like ${r.soundsLike}`,
      text: like?.fix ?? `Change to ${name}: put your fingers where the picture shows.`,
      tone: 'fault',
      icon: '?',
    };
  }
  if (r.verdict === 'not-heard' && r.faultString !== null) {
    return {
      title: `Didn’t hear ${stringName(r.faultString)}`,
      text: chord.tips.stringMissed[r.faultString as 0] ?? '',
      tone: 'fault',
      icon: '?',
    };
  }
  if (r.verdict === 'extra' && r.faultString !== null) {
    return {
      title: 'Extra string rang',
      text: extraText(name, r.faultString),
      tone: 'fault',
      icon: '!',
    };
  }
  if (r.verdict === 'clean') {
    const text =
      timing === 'on'
        ? 'All strings heard, on the beat. Keep going.'
        : timing === 'late'
          ? 'All strings heard, a little late. Get ready for the next click sooner.'
          : timing === 'early'
            ? 'All strings heard, a little early. Wait for the click.'
            : 'All strings heard. Keep going.';
    return { title: `Clean ${name}`, text, tone: 'clean', icon: '✓' };
  }
  return {
    title: 'Not sure about that one',
    text: r.driven
      ? 'Your amp preset has a lot of drive, so strums are harder to hear. A clean preset works best for practice.'
      : 'Strum again and let the strings ring.',
    tone: 'neutral',
    icon: '…',
  };
}
