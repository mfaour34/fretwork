import { describe, expect, it } from 'vitest';
import { PLAN_MINUTES, dayPlan, listWords, planIntro } from './day-plan';
import { emptyProgress, recordOneMinute, recordSession, todaysPlan } from './progress';

const NOW = new Date(2026, 11, 7, 10);

function masteredADE() {
  let doc = recordOneMinute(emptyProgress(), 'A', 'D', 60, NOW);
  doc = recordOneMinute(doc, 'D', 'E', 60, NOW);
  return doc;
}

describe("today's plan in minutes", () => {
  it('a new player: chords and one-minute changes fill the 15 minutes; the song comes later', () => {
    const plan = dayPlan(todaysPlan(emptyProgress(), NOW));
    expect(plan.minutes).toBe(PLAN_MINUTES);
    expect(plan.steps.map((s) => [s.kind, s.minutes])).toEqual([
      ['drill', 12],
      ['one-minute', 3],
    ]);
    expect(plan.steps[0]).toMatchObject({
      title: 'Chords: A to D',
      detail: '12 min · repeat until clean',
      href: '#/chord-drill?set=A,D',
    });
    expect(plan.steps[1]).toMatchObject({
      title: 'One-minute changes: A and D',
      detail: '3 min · 3 tries, count your clean changes',
      href: '#/one-minute?pair=A,D',
    });
    expect(plan.later).toMatch(/^Next song: .+, once you master .+\.$/);
  });

  it('with a song ready: chords 8, one-minute changes 1, the song 6', () => {
    const plan = dayPlan(todaysPlan(masteredADE(), NOW));
    expect(plan.minutes).toBe(PLAN_MINUTES);
    expect(plan.steps.map((s) => [s.kind, s.minutes])).toEqual([
      ['drill', 8],
      ['one-minute', 1],
      ['song', 6],
    ]);
    const song = plan.steps[2]!;
    expect(song.title).toMatch(/^Song: /);
    expect(song.detail).toMatch(/^6 min · (a lesson in the app|bring your Guitar Pro file)$/);
    expect(song.href).toMatch(/^#\/(play\?lesson=[a-z-]+|import)$/);
    expect(plan.later).toBeNull();
  });

  it('follows the weakest chord and the slowest pair', () => {
    let doc = recordOneMinute(emptyProgress(), 'A', 'D', 31, NOW);
    doc = recordOneMinute(doc, 'D', 'E', 25, NOW);
    doc = recordSession(
      doc,
      {
        counts: { A: { strums: 30, clean: 3 }, D: { strums: 20, clean: 18 } },
        changes: { 'D|E': [2500] },
      },
      NOW,
    );
    const plan = dayPlan(todaysPlan(doc, NOW));
    expect(plan.steps[0]!.title).toBe('Chords: A, then D to E');
    expect(plan.steps[0]!.href).toBe('#/chord-drill?set=A,D,E');
    expect(plan.steps[1]!.title).toBe('One-minute changes: D and E');
  });

  it('every plan adds up to about 15 minutes', () => {
    for (const doc of [emptyProgress(), masteredADE()]) {
      const plan = dayPlan(todaysPlan(doc, NOW));
      expect(plan.steps.reduce((s, x) => s + x.minutes, 0)).toBe(PLAN_MINUTES);
      for (const s of plan.steps) expect(s.detail.startsWith(`${s.minutes} min · `)).toBe(true);
    }
  });
});

describe('words', () => {
  it('lists chords in plain English', () => {
    expect(listWords(['G'])).toBe('G');
    expect(listWords(['G', 'D'])).toBe('G and D');
    expect(listWords(['G', 'D', 'C'])).toBe('G, D and C');
  });

  it("Home's line counts today's minutes", () => {
    expect(planIntro(0)).toBe("Today's practice takes about 15 minutes.");
    expect(planIntro(6)).toBe("Today's practice takes about 15 minutes. You've done 6 so far.");
    expect(planIntro(16)).toBe(
      "You've practised 16 minutes today. Well done: anything more is a bonus.",
    );
  });
});
