// Results (design/Results.dc.html), right after a song practice: the score (and how it moved
// since the first pass), each bar's state, one coaching tip, "practise the weak bars slower"
// and "finish for today". Reached from the top navigation ("Progress") with no practice to
// show, it is the Progress screen (ProgressScreen.tsx, M5).

import { useState } from 'react';
import { hashParams, hrefFor } from '../app/routes';
import { ProgressScreen } from './ProgressScreen';
import { playOptionsHref } from '../practice/play-options';
import { slowerSpeed, songReport } from '../practice/song-results';
import { lastSession } from '../practice/song-session-store';

export function ResultsScreen() {
  const [session] = useState(() => lastSession(hashParams(window.location.hash).get('song')));
  if (!session) return <ProgressScreen />;
  const report = songReport(session);
  if (!report.played) {
    return (
      <div className="screen">
        <main className="results" data-testid="song-results">
          <div className="results__intro">
            <span className="results__meta">{session.title}</span>
            <h1>Nothing was played this time</h1>
          </div>
          <div className="results__actions">
            <a
              href={playOptionsHref({
                link: {
                  songId: session.songId,
                  trackIndex: session.trackIndex,
                  difficulty: session.difficulty,
                },
                mode: session.mode,
                range: session.range,
                speed: session.speed,
              })}
              className="results__primary"
            >
              Back to the song
            </a>
            <a href={hrefFor('home')} className="results__secondary">
              Finish for today
            </a>
          </div>
        </main>
      </div>
    );
  }
  const weak = report.weak;
  const weakLabel = weak
    ? (() => {
        const a = session.barChords[weak.from];
        const b = session.barChords[weak.to];
        if (a && b && a !== b) return `${a} to ${b}`;
        return weak.from === weak.to
          ? `bar ${weak.from + 1}`
          : `bars ${weak.from + 1}-${weak.to + 1}`;
      })()
    : null;
  const link = {
    songId: session.songId,
    trackIndex: session.trackIndex,
    difficulty: session.difficulty,
  };
  const again = playOptionsHref({
    link,
    mode: session.mode,
    range: weak ?? session.range,
    speed: slowerSpeed(session.speed),
    loop: true,
  });
  const meta = [
    session.title,
    session.part,
    `${session.minutes} minute${session.minutes === 1 ? '' : 's'}`,
  ].filter(Boolean);
  const workBars = report.bars.filter((b) => b.state === 'work').map((b) => b.chord);

  return (
    <div className="screen">
      <main className="results" data-testid="song-results">
        <div className="results__intro">
          <span className="results__meta">{meta.join(' · ')}</span>
          <h1>{report.headline}</h1>
        </div>

        <div className="results__score">
          <span className="results__number" data-testid="results-score">
            {report.score}%
          </span>
          <span className="results__sub">
            {session.mode === 'wait' ? 'notes heard at the first try' : 'notes played right'}
            {report.firstScore !== null && report.firstScore !== report.score
              ? ` · ${report.score > report.firstScore ? 'up' : 'down'} from ${report.firstScore}% at the start`
              : ''}
          </span>
        </div>

        <div
          className="results__bars"
          role="img"
          aria-label={
            workBars.length
              ? `${report.bars.length - workBars.length} bars clean; ${workBars.length} need work`
              : 'Every bar clean'
          }
          data-testid="results-bars"
        >
          {report.bars.slice(0, 24).map((b) => (
            <span key={b.seq} className="result-bar" data-state={b.state}>
              <span className="result-bar__chord">{b.chord}</span>
              <span className="result-bar__label">{b.label}</span>
            </span>
          ))}
        </div>

        {report.tip && (
          <div className="results__tip" data-testid="results-tip">
            <span className="results__tip-icon" aria-hidden="true">
              !
            </span>
            <span className="results__tip-body">
              <span className="results__tip-title">{report.tip.title}</span>
              <span className="results__tip-text">{report.tip.text}</span>
            </span>
          </div>
        )}

        <div className="results__actions">
          <a href={again} className="results__primary" data-testid="practise-slower">
            {weakLabel ? `Practise ${weakLabel} slower` : 'Play it again, a little slower'}
          </a>
          <a href={hrefFor('home')} className="results__secondary">
            Finish for today
          </a>
        </div>
      </main>
    </div>
  );
}
