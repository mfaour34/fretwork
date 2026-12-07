import { describe, expect, it } from 'vitest';
import { CHORDS } from '../music/chords';
import { instruction, takePlan } from './takes';

describe('the test-take plan', () => {
  it('each chord clean, with its usual string muted, and with an extra string where one exists', () => {
    const plan = takePlan();
    expect(plan.filter((t) => t.fault === 'clean')).toHaveLength(12);
    expect(plan.filter((t) => t.fault === 'missing')).toHaveLength(12);
    // E, Em and G play all six strings.
    expect(plan.filter((t) => t.fault === 'extra').map((t) => t.chord)).toEqual([
      'A',
      'D',
      'Am',
      'Dm',
      'C',
      'F5',
      'Bb5',
      'Ab5',
      'Db5',
    ]);
    for (const t of plan) {
      if (t.fault === 'extra') expect(CHORDS[t.chord].frets[t.string!]).toBeNull();
      if (t.fault === 'missing') expect(CHORDS[t.chord].frets[t.string!]).not.toBeNull();
    }
    expect(new Set(plan.map((t) => t.file)).size).toBe(plan.length);
  });

  it('names strings by thickness', () => {
    const [clean, missing, extra] = takePlan();
    expect(instruction(clean!)).toBe('Play A as cleanly as you can.');
    expect(instruction(missing!)).toBe(
      "Play A, but rest a fingertip lightly on the thinnest string (high E) so it doesn't ring.",
    );
    expect(instruction(extra!)).toBe(
      'Play A, and let the thickest string (low E) ring too: strum it with the others.',
    );
  });
});
