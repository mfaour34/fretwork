// Progress (plan M5), the top navigation's "Progress": practice minutes per day (the last
// 14 days), each chord's best one-minute changes over time, song bests, and "Your data"
// (backups). Only real data: each part has an encouraging empty state until there is some.
// Reached at #/results without a song practice to show (ResultsScreen).

import { useState } from 'react';
import { hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import { BackupPanel } from '../components/BackupPanel';
import { ChordChart, MinutesChart } from '../components/ProgressCharts';
import { TopNav } from '../components/TopNav';
import { CHORD_PATH } from '../music/chords';
import { LESSONS } from '../music/songs';
import {
  chordSeries,
  minutesByDay,
  minutesText,
  songBests,
  weekSummary,
} from '../practice/practice-log';
import { bestOf, emptyProgress } from '../practice/progress';
import { useProgress } from '../practice/useProgress';

const DAYS_SHOWN = 14;

function titleOf(id: string): string {
  return LESSONS.find((l) => l.id === id)?.title ?? 'A song';
}

/** "This week: 47 minutes on 4 days. 3 days in a row." */
function weekLine(w: { minutes: number; days: number; streak: number }): string {
  if (!w.days) return 'Nothing this week yet. Today is a good day to start.';
  const parts = [
    `This week: ${minutesText(w.minutes)} on ${w.days} day${w.days === 1 ? '' : 's'}.`,
  ];
  if (w.streak >= 2) parts.push(`${w.streak} days in a row.`);
  return parts.join(' ');
}

export function ProgressScreen() {
  const { profile } = useProfile();
  const { doc } = useProgress();
  const progress = doc ?? emptyProgress();
  const now = new Date();
  const days = minutesByDay(progress, now, DAYS_SHOWN);
  const anyMinutes = (progress.practice ?? []).length > 0;
  const week = weekSummary(progress, now);
  const series = chordSeries(progress, CHORD_PATH, (name) =>
    bestOf(progress, name as (typeof CHORD_PATH)[number]),
  );
  const songs = songBests(progress, titleOf);
  const [chosen, setChosen] = useState<string | null>(null);
  // The chord shown: the one picked, else the one practised most recently.
  const latest = [...series].sort((a, b) =>
    (b.points[b.points.length - 1]?.day ?? '').localeCompare(
      a.points[a.points.length - 1]?.day ?? '',
    ),
  )[0];
  const shown = series.find((s) => s.chord === chosen) ?? latest ?? null;

  return (
    <div className="screen">
      <TopNav current="results" />
      <main className="progress" data-testid="progress">
        <div className="progress__intro">
          <h1>Progress</h1>
          <p className="progress__week" data-testid="week-summary">
            {doc ? weekLine(week) : ''}
          </p>
        </div>

        <section className="progress-card" aria-labelledby="minutes-title">
          <div className="progress-card__head">
            <h2 id="minutes-title">Practice minutes</h2>
            <span className="progress-card__note">the last {DAYS_SHOWN} days</span>
          </div>
          {anyMinutes ? (
            <MinutesChart days={days} />
          ) : (
            <p className="progress-card__empty">
              Your minutes show here after your first practice.{' '}
              <a href={hrefFor('home')}>Start today&apos;s plan</a>: it takes about 15 minutes.
            </p>
          )}
        </section>

        <section className="progress-card" aria-labelledby="chords-title">
          <div className="progress-card__head">
            <h2 id="chords-title">Chord changes</h2>
            <span className="progress-card__note">your best one-minute changes each day</span>
          </div>
          {shown ? (
            <>
              {series.length > 1 && (
                <div role="radiogroup" aria-label="Chord" className="segmented progress__chords">
                  {series.map((s) => (
                    <button
                      key={s.chord}
                      type="button"
                      role="radio"
                      aria-checked={s.chord === shown.chord}
                      tabIndex={s.chord === shown.chord ? 0 : -1}
                      onClick={() => setChosen(s.chord)}
                    >
                      {s.chord}
                    </button>
                  ))}
                </div>
              )}
              <p className="progress__best" data-testid="chord-best">
                {shown.chord}: your best is <strong>{shown.best}</strong> clean changes a minute.
              </p>
              {shown.points.length ? (
                <ChordChart series={shown} />
              ) : (
                <p className="progress-card__empty">
                  That best is from before the chart started. Your next one-minute changes with{' '}
                  {shown.chord} show here.
                </p>
              )}
            </>
          ) : (
            <p className="progress-card__empty">
              Try one-minute changes and your counts show here, day by day.{' '}
              <a href={hrefFor('one-minute')}>One-minute changes</a>
            </p>
          )}
        </section>

        <section className="progress-card" aria-labelledby="songs-title">
          <div className="progress-card__head">
            <h2 id="songs-title">Songs</h2>
            <span className="progress-card__note">your best score in each</span>
          </div>
          {songs.length ? (
            <ul className="song-bests" data-testid="songs-played">
              {songs.map((s) => (
                <li key={s.id} className="song-bests__item">
                  <span className="song-bests__title">{s.title}</span>
                  <span className="song-bests__meter" aria-hidden="true">
                    <span style={{ width: `${s.best ?? 0}%` }} />
                  </span>
                  <span className="song-bests__meta">
                    {s.best !== null ? `best ${s.best}%` : 'played'}
                    {` · played ${s.plays === 1 ? 'once' : `${s.plays} times`}`}
                    {s.completed ? ' · played to the end' : ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="progress-card__empty">
              No songs played yet. Pick one on the <a href={hrefFor('import')}>Songs page</a>.
            </p>
          )}
        </section>

        {profile && <BackupPanel profile={profile} />}
      </main>
    </div>
  );
}
