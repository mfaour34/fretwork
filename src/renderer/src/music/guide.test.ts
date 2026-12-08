import { describe, expect, it } from 'vitest';
import { guideFinger } from './guide';
import { TuningWatch, tuningHint } from './tuning';
import { extraText, strumFeedback } from './feedback';

describe('anchor and guide fingers', () => {
  it('A to D: the 1st finger stays on the 3rd thinnest string (A is 2-1-3, as JustinGuitar)', () => {
    const g = guideFinger('A', 'D');
    expect(g).toMatchObject({ kind: 'anchor', finger: 1 });
    expect(g.text).toBe(
      "Anchor finger: keep your 1st finger on the 3rd thinnest string (G), fret 2. Don't lift it.",
    );
    expect(guideFinger('D', 'A')).toMatchObject({ kind: 'anchor', finger: 1 });
  });

  it('A to E: the 1st finger slides along the 3rd thinnest string', () => {
    const g = guideFinger('A', 'E');
    expect(g).toMatchObject({ kind: 'guide', finger: 1 });
    expect(g.text).toBe(
      "Guide finger: your 1st finger slides along the 3rd thinnest string (G), fret 2 to fret 1. Don't lift it.",
    );
    expect(guideFinger('E', 'A')).toMatchObject({ kind: 'guide', finger: 1 });
  });

  it('a finger stays put', () => {
    // C and Am share the 1st and 2nd fingers; the 2nd is named first.
    expect(guideFinger('C', 'Am')).toMatchObject({ kind: 'anchor', finger: 2 });
    expect(guideFinger('Am', 'C')).toMatchObject({ kind: 'anchor', finger: 2 });
    expect(guideFinger('Em', 'E')).toMatchObject({ kind: 'anchor', finger: 2 });
    expect(guideFinger('A', 'Am')).toMatchObject({ kind: 'anchor', finger: 2 });
    expect(guideFinger('D', 'Dm')).toMatchObject({ kind: 'anchor', finger: 3 });
  });

  it('power chords keep the shape', () => {
    expect(guideFinger('F5', 'Ab5').text).toBe(
      'Keep the shape and slide your hand from fret 1 to fret 4.',
    );
    expect(guideFinger('F5', 'Bb5').text).toBe('Keep the shape and move it one string thinner.');
    expect(guideFinger('Bb5', 'Ab5').kind).toBe('shape');
  });

  it('no shared finger: lift them together', () => {
    expect(guideFinger('G', 'C').kind).toBe('none');
    expect(guideFinger('Dm', 'Am').kind).toBe('none');
    expect(guideFinger('D', 'E')).toMatchObject({ kind: 'guide', finger: 1 });
  });
});

describe('the out-of-tune hint', () => {
  it('names the string by thickness and suggests a phone tuner', () => {
    expect(tuningHint(5)).toBe(
      'Your thinnest string (high E) sounds out of tune. A free tuner app on your phone can fix it.',
    );
  });

  it('needs the same string far off, the same way, over many strums', () => {
    const w = new TuningWatch();
    for (let k = 0; k < 7; k++) w.add([null, null, null, null, 52, 3]);
    expect(w.outOfTune()).toBeNull();
    w.add([null, null, null, null, 48, -4]);
    expect(w.outOfTune()).toBe(4);
  });

  it('ignores a string that is only sometimes off, or within the tolerance', () => {
    const w = new TuningWatch();
    for (let k = 0; k < 20; k++) w.add([30, k % 2 ? 50 : -50, k % 3 ? 5 : 45, null, null, null]);
    expect(w.outOfTune()).toBeNull();
  });
});

describe('feedback sentences', () => {
  const base = { driven: false, strings: [] as never[], faultString: null, soundsLike: null };
  it('follow the priority rule and never say "wrong"', () => {
    expect(
      strumFeedback('A', { ...base, verdict: 'sounds-like', soundsLike: 'A minor' }),
    ).toMatchObject({
      title: 'That sounded like A minor',
      text: 'Check your 3rd finger is on the 2nd thinnest string (B), fret 2, not fret 1.',
    });
    expect(strumFeedback('A', { ...base, verdict: 'not-heard', faultString: 5 })).toMatchObject({
      title: 'Didn’t hear the thinnest string (high E)',
    });
    expect(strumFeedback('A', { ...base, verdict: 'clean' }, 'on').text).toBe(
      'All strings heard, on the beat. Keep going.',
    );
    expect(strumFeedback('D', { ...base, verdict: 'sounds-like', soundsLike: 'A' }).text).toMatch(
      /Change to D/,
    );
    expect(strumFeedback('A', { ...base, verdict: 'unsure' }).tone).toBe('neutral');
  });

  it('extra strings: which side of the shape rang', () => {
    expect(extraText('A', 0)).toBe(
      'The thickest string (low E) rang. Start your strum from the 2nd thickest string (A).',
    );
    expect(extraText('Bb5', 0)).toMatch(/^The thickest string \(low E\) rang\. Touch it lightly/);
    expect(extraText('Bb5', 4)).toMatch(/thinner strings rang/);
    expect(extraText('F5', 3)).toMatch(/thinner strings rang/);
  });
});
