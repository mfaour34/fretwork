import { describe, expect, it } from 'vitest';
import type { ChordProgressDoc } from '../../../shared/store-types';
import {
  addPracticeTime,
  chordSeries,
  dayAndMonth,
  lastDays,
  localDay,
  minutesByDay,
  minutesToday,
  recordChordBest,
  songBests,
  weekSummary,
  weekdayOf,
} from './practice-log';
import { bestOf, emptyProgress, normaliseProgress, recordOneMinute } from './progress';

// Local times, so the tests mean the same in any time zone.
const NOW = new Date(2026, 11, 7, 19, 30);

describe('days', () => {
  it('names the local calendar day', () => {
    expect(localDay(NOW)).toBe('2026-12-07');
    expect(localDay(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
    expect(weekdayOf('2026-12-07')).toBe('Mon');
    expect(dayAndMonth('2026-12-07')).toBe('7 December');
  });

  it('lists the last days, oldest first, across a month end', () => {
    expect(lastDays(new Date(2026, 2, 2, 9), 4)).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
  });
});

describe('practice time', () => {
  it('adds seconds per day and kind, and keeps the days in order', () => {
    let doc = addPracticeTime(emptyProgress(), '2026-12-07', 'drill', 90.4);
    doc = addPracticeTime(doc, '2026-12-07', 'drill', 30);
    doc = addPracticeTime(doc, '2026-12-07', 'song', 60);
    doc = addPracticeTime(doc, '2026-12-05', 'oneMinute', 60);
    expect(doc.practice).toEqual([
      { day: '2026-12-05', seconds: { oneMinute: 60 } },
      { day: '2026-12-07', seconds: { drill: 120, song: 60 } },
    ]);
  });

  it('ignores nothing, less than a second, and bad numbers', () => {
    const doc = emptyProgress();
    expect(addPracticeTime(doc, '2026-12-07', 'drill', 0)).toBe(doc);
    expect(addPracticeTime(doc, '2026-12-07', 'drill', 0.4)).toBe(doc);
    expect(addPracticeTime(doc, '2026-12-07', 'drill', Number.NaN)).toBe(doc);
  });

  it('gives minutes for each of the last 14 days, empty days included', () => {
    let doc = addPracticeTime(emptyProgress(), '2026-12-07', 'drill', 8 * 60 + 20);
    doc = addPracticeTime(doc, '2026-12-07', 'song', 6 * 60);
    doc = addPracticeTime(doc, '2026-12-03', 'oneMinute', 20);
    doc = addPracticeTime(doc, '2026-11-01', 'drill', 600); // too long ago
    const days = minutesByDay(doc, NOW, 14);
    expect(days).toHaveLength(14);
    expect(days[0]!.day).toBe('2026-11-24');
    const today = days[13]!;
    expect(today).toMatchObject({ day: '2026-12-07', minutes: 14, isToday: true });
    expect(today.byKind).toEqual({ drill: 500, oneMinute: 0, song: 360 });
    // Under a minute still shows as 1, so a short practice is never lost.
    expect(days.find((d) => d.day === '2026-12-03')!.minutes).toBe(1);
    expect(days.filter((d) => d.minutes > 0)).toHaveLength(2);
    expect(minutesToday(doc, NOW)).toBe(14);
    expect(minutesToday(emptyProgress(), NOW)).toBe(0);
  });

  it('sums the week and counts the days in a row', () => {
    let doc = emptyProgress();
    for (const day of ['2026-12-04', '2026-12-05', '2026-12-06']) {
      doc = addPracticeTime(doc, day, 'drill', 600);
    }
    doc = addPracticeTime(doc, '2026-11-20', 'drill', 600);
    // Nothing today yet: the run up to yesterday still counts.
    expect(weekSummary(doc, NOW)).toEqual({ minutes: 30, days: 3, streak: 3 });
    doc = addPracticeTime(doc, '2026-12-07', 'song', 300);
    expect(weekSummary(doc, NOW)).toEqual({ minutes: 35, days: 4, streak: 4 });
    expect(weekSummary(emptyProgress(), NOW)).toEqual({ minutes: 0, days: 0, streak: 0 });
  });

  it('survives the trip through normaliseProgress (the file loads as it was saved)', () => {
    const doc = addPracticeTime(emptyProgress(), '2026-12-07', 'drill', 60);
    expect(normaliseProgress(doc).practice).toEqual(doc.practice);
    const old = { schemaVersion: 1, chords: [] } as ChordProgressDoc;
    expect(normaliseProgress(old).practice).toBeUndefined();
    expect(minutesByDay(normaliseProgress(old), NOW).every((d) => d.minutes === 0)).toBe(true);
  });
});

describe('chord bests over time', () => {
  it("keeps each chord's best count per day", () => {
    let doc = recordChordBest(emptyProgress(), '2026-12-06', 'A', 12);
    doc = recordChordBest(doc, '2026-12-07', 'A', 15);
    doc = recordChordBest(doc, '2026-12-07', 'A', 11); // lower: kept at 15
    doc = recordChordBest(doc, '2026-12-07', 'A', 0);
    expect(doc.chordBests).toEqual([
      { day: '2026-12-06', chord: 'A', best: 12 },
      { day: '2026-12-07', chord: 'A', best: 15 },
    ]);
  });

  it('one-minute changes record the day for both chords', () => {
    let doc = recordOneMinute(emptyProgress(), 'A', 'D', 14, new Date(2026, 11, 6, 18));
    doc = recordOneMinute(doc, 'A', 'D', 19, NOW);
    doc = recordOneMinute(doc, 'D', 'E', 9, NOW);
    const series = chordSeries(doc, ['A', 'D', 'E', 'G'], (n) => bestOf(doc, n as 'A'));
    expect(series.map((s) => s.chord)).toEqual(['A', 'D', 'E']);
    expect(series[0]!.points.map((p) => [p.day, p.best])).toEqual([
      ['2026-12-06', 14],
      ['2026-12-07', 19],
    ]);
    expect(series[1]!.points.map((p) => p.best)).toEqual([14, 19]);
    expect(series[2]).toMatchObject({ best: 9, points: [{ best: 9 }] });
    expect(normaliseProgress(doc).chordBests).toEqual(doc.chordBests);
  });

  it('shows a best from before the chart started (an M3 file) without points', () => {
    const doc: ChordProgressDoc = {
      schemaVersion: 1,
      chords: [{ name: 'A', bestPerMinute: 34, cleanRate: 0.9, state: 'learning' }],
    };
    expect(chordSeries(doc, ['A', 'D'], (n) => bestOf(doc, n as 'A'))).toEqual([
      { chord: 'A', points: [], best: 34 },
    ]);
  });
});

describe('song bests', () => {
  it('lists the songs played, the latest first, with titles', () => {
    const doc: ChordProgressDoc = {
      ...emptyProgress(),
      songs: [
        {
          id: 'ode-to-joy',
          lastPlayedAt: '2026-12-05T10:00:00Z',
          bestScore: 80,
          lastScore: 70,
          plays: 3,
          completed: true,
        },
        { id: 'mine-1', title: 'My song', lastPlayedAt: '2026-12-07T10:00:00Z' },
      ],
    };
    expect(songBests(doc, (id) => (id === 'ode-to-joy' ? 'Ode to Joy' : '?'))).toEqual([
      {
        id: 'mine-1',
        title: 'My song',
        best: null,
        last: null,
        plays: 1,
        completed: false,
        lastPlayedAt: '2026-12-07T10:00:00Z',
      },
      {
        id: 'ode-to-joy',
        title: 'Ode to Joy',
        best: 80,
        last: 70,
        plays: 3,
        completed: true,
        lastPlayedAt: '2026-12-05T10:00:00Z',
      },
    ]);
  });
});
