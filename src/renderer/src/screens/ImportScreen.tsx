// Songs (design/Import.dc.html). Two views:
//  - #/import            the song list: add a Guitar Pro file, your songs, our lessons
//  - #/import?song=<id>  one song's summary: which part, how much of it, tuning and capo,
//                        then "Start playing" opens Play with the song, track and level.
// Imported files and bundled lessons both go through songs/library.ts → convertScore.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ImportedSongMeta } from '../../../shared/songs';
import { useEscape } from '../app/keyboard';
import { hashParams, hrefFor } from '../app/routes';
import { useProfile } from '../app/profile-context';
import { BackLink } from '../components/BackLink';
import { LESSONS } from '../music/songs';
import {
  type Score,
  convertScore,
  loadScore,
  pickDefaultTrack,
  songErrorMessage,
} from '../songs/convert';
import { loadSongScore } from '../songs/library';
import { importSongHref, isSongId, playHref } from '../songs/play-link';
import { DEFAULT_LEVEL, LEVELS, backingSentence, songFacts } from '../songs/summary';
import type { ConvertedSong, Difficulty } from '../songs/types';
import '../songs/import.css';

export function ImportScreen() {
  const [songId] = useState(() => hashParams(window.location.hash).get('song'));
  return isSongId(songId) ? <SongSummary songId={songId} /> : <SongList />;
}

// ---- the list -----------------------------------------------------------------------

function displayName(meta: ImportedSongMeta): string {
  return meta.fileName.replace(/\.(gp[345x]?)$/i, '');
}

function SongList() {
  const { profile } = useProfile();
  const profileId = profile?.id ?? null;
  const [songs, setSongs] = useState<ImportedSongMeta[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const keepSong = useCallback(() => setRemoving(null), []);
  useEscape(removing !== null, keepSong);

  const listSongs = useCallback(
    (): Promise<ImportedSongMeta[]> =>
      profileId ? window.fretwork.songs.list(profileId).catch(() => []) : Promise.resolve([]),
    [profileId],
  );
  const refresh = async (): Promise<void> => setSongs(await listSongs());

  useEffect(() => {
    let live = true;
    void listSongs().then((list) => {
      if (live) setSongs(list);
    });
    return () => {
      live = false;
    };
  }, [listSongs]);

  const add = async (): Promise<void> => {
    if (!profileId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.fretwork.songs.import(profileId);
      if (!result.ok) {
        if (!result.canceled) setError(result.error);
        return;
      }
      // Check the file can be played before keeping it.
      try {
        const bytes = await window.fretwork.songs.read(profileId, result.song.id);
        const score = loadScore(bytes);
        convertScore(score, { trackIndex: pickDefaultTrack(score) });
      } catch (e) {
        await window.fretwork.songs.delete(profileId, result.song.id).catch(() => undefined);
        setError(songErrorMessage(e));
        return;
      }
      window.location.hash = importSongHref(result.song.id);
    } catch {
      setError("The song couldn't be added. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string): Promise<void> => {
    if (!profileId) return;
    setRemoving(null);
    await window.fretwork.songs.delete(profileId, id).catch(() => undefined);
    await refresh();
  };

  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="home">Home</BackLink>
        </div>
        <div className="song-flow">
          <div className="song-head">
            <h1>Songs</h1>
            <span className="song-head__sub">
              Add a Guitar Pro file you have, or pick one of our lessons.
            </span>
          </div>

          <section className="song-section" aria-labelledby="add-song">
            <h2 id="add-song">Add a song</h2>
            <div>
              <button
                type="button"
                className="primary-button primary-button--large"
                onClick={() => void add()}
                disabled={busy || !profileId}
              >
                {busy ? 'Reading the file…' : 'Add a Guitar Pro file'}
              </button>
            </div>
            {error && (
              <p className="song-error" role="alert">
                {error}
              </p>
            )}
            <span className="song-section__note">
              Files ending in .gp, .gp5, .gpx, .gp4 or .gp3, such as the ones you can download from
              your Songsterr or Ultimate Guitar account.
            </span>
          </section>

          {songs && songs.length > 0 && (
            <section className="song-section" aria-labelledby="your-songs">
              <h2 id="your-songs">Your songs</h2>
              <ul className="song-list">
                {songs.map((s) => (
                  <li key={s.id} className="song-list__item">
                    <a className="song-list__open" href={importSongHref(s.id)}>
                      <span className="song-list__title">{displayName(s)}</span>
                      <span className="song-list__detail">
                        Added {new Date(s.importedAt).toLocaleDateString()}
                      </span>
                    </a>
                    {removing === s.id ? (
                      <>
                        <span className="song-list__detail">Remove it?</span>
                        <button
                          type="button"
                          className="text-button text-button--brand"
                          onClick={() => void remove(s.id)}
                        >
                          Yes, remove
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setRemoving(null)}
                          autoFocus
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setRemoving(s.id)}
                        aria-label={`Remove ${displayName(s)}`}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="song-section" aria-labelledby="our-lessons">
            <h2 id="our-lessons">Our lessons</h2>
            <ul className="song-list">
              {LESSONS.map((l) => (
                <li key={l.id} className="song-list__item">
                  <a className="song-list__open" href={importSongHref(l.id)}>
                    <span className="song-list__title">{l.title}</span>
                    <span className="song-list__detail">
                      {l.chords.join(', ')} · {l.note}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

// ---- one song -----------------------------------------------------------------------

type Loaded =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; score: Score; source: 'bundled' | 'imported'; defaultTrack: number };

function SongSummary({ songId }: { songId: string }) {
  const { profile } = useProfile();
  const profileId = profile?.id ?? null;
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [track, setTrack] = useState<number | null>(null);
  const [level, setLevel] = useState<Difficulty>(DEFAULT_LEVEL);

  useEffect(() => {
    let live = true;
    const bundled = LESSONS.some((l) => l.id === songId);
    if (!bundled && !profileId) return;
    loadSongScore(songId, profileId)
      .then(({ score, source }) => {
        if (!live) return;
        const defaultTrack = pickDefaultTrack(score);
        if (defaultTrack < 0) {
          setLoaded({ state: 'error', message: songErrorMessage(new Error()) });
          return;
        }
        setLoaded({ state: 'ready', score, source, defaultTrack });
      })
      .catch((e: unknown) => {
        if (live) setLoaded({ state: 'error', message: songErrorMessage(e) });
      });
    return () => {
      live = false;
    };
  }, [songId, profileId]);

  const result = useMemo((): { song: ConvertedSong } | { error: string } | null => {
    if (loaded.state !== 'ready') return null;
    try {
      const song = convertScore(loaded.score, {
        id: songId,
        source: loaded.source,
        trackIndex: track ?? loaded.defaultTrack,
      });
      const lesson = LESSONS.find((l) => l.id === songId);
      if (lesson) {
        song.title = lesson.title;
        song.artist = lesson.artist;
      }
      return { song };
    } catch (e) {
      return { error: songErrorMessage(e) };
    }
  }, [loaded, track, songId]);

  const error =
    loaded.state === 'error' ? loaded.message : result && 'error' in result ? result.error : null;
  const song = result && 'song' in result ? result.song : null;

  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="import">Songs</BackLink>
        </div>
        <div className="song-flow">
          {error ? (
            <div className="song-head">
              <h1>This song can&apos;t be played</h1>
              <p className="song-error" role="alert">
                {error}
              </p>
              <a href={hrefFor('import')}>Back to your songs</a>
            </div>
          ) : !song ? (
            <div className="song-head">
              <h1>Reading the song…</h1>
            </div>
          ) : (
            <SummaryBody song={song} level={level} onTrack={setTrack} onLevel={setLevel} />
          )}
        </div>
      </div>
    </div>
  );
}

function SummaryBody({
  song,
  level,
  onTrack,
  onLevel,
}: {
  song: ConvertedSong;
  level: Difficulty;
  onTrack: (index: number) => void;
  onLevel: (level: Difficulty) => void;
}) {
  const playable = song.tracks.filter((t) => t.playable);
  const backing = backingSentence(song.tracks, song.trackIndex);
  const facts = songFacts(song);
  return (
    <>
      <div className="song-head">
        <h1>{song.title}</h1>
        <span className="song-head__sub">
          {song.artist ? `${song.artist}. ` : ''}
          {song.source === 'bundled' ? 'One of our lessons.' : 'Guitar Pro file read.'} Two quick
          choices and you can play.
        </span>
      </div>

      <section className="song-section">
        <h2 id="part-label">Which part will you play?</h2>
        <div className="song-options" role="radiogroup" aria-labelledby="part-label">
          {playable.map((t) => (
            <button
              key={t.index}
              type="button"
              role="radio"
              aria-checked={t.index === song.trackIndex}
              className="song-option"
              onClick={() => onTrack(t.index)}
            >
              <span className="song-option__name">{t.name}</span>
              <span className="song-option__detail">{t.detail}</span>
            </button>
          ))}
        </div>
        {backing && <span className="song-section__note">{backing}</span>}
      </section>

      <section className="song-section">
        <h2 id="level-label">How much of it?</h2>
        <div className="song-options" role="radiogroup" aria-labelledby="level-label">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={l.id === level}
              className="song-option song-option--small"
              onClick={() => onLevel(l.id)}
            >
              <span className="song-option__name">{l.name}</span>
              <span className="song-option__detail">{l.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <div className={`song-facts${facts.attention ? ' song-facts--attention' : ''}`}>
        <span className="song-facts__mark" aria-hidden="true">
          {facts.attention ? '!' : '✓'}
        </span>
        <span className="song-facts__body">
          <span className="song-facts__title">{facts.title}</span>
          <span className="song-facts__text">{facts.text}</span>
        </span>
      </div>

      <div className="song-go">
        <span className="song-go__note">Starts slow, in Wait for me mode.</span>
        <a
          className="song-go__button"
          href={playHref({ songId: song.id, trackIndex: song.trackIndex, difficulty: level })}
        >
          Start playing
        </a>
      </div>
    </>
  );
}
