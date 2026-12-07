// The hidden "Record test takes" screen (Ctrl+Shift+R, or the link on Progress). It walks
// the owner through each chord played clean, with one string muted, and with an extra
// string ringing, on the current input, and saves labelled WAVs (32-bit float, mono) and a
// manifest.json in <userData>/test-takes/<session>/. The chord detection harness runs on
// that folder: FRETWORK_FIXTURES_DIR=<folder> npm run test:detect.

import { useEffect, useMemo, useRef, useState } from 'react';
import { hrefFor } from '../app/routes';
import { inputManager } from '../audio/input-manager';
import { useInputStatus } from '../audio/useInput';
import { encodeWavFloat32 } from '../audio/wav';
import { BarHeader } from '../components/BarHeader';
import { ChordBox } from '../components/ChordBox';
import { TAKE_S, type TakePlan, instruction, takePlan } from '../practice/takes';

function sessionName(kind: string, preset: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${kind}-${preset}`;
}

interface SavedTake extends TakePlan {
  seconds: number;
}

export function RecordTakesScreen() {
  const status = useInputStatus();
  const plan = useMemo(() => takePlan(), []);
  const [preset, setPreset] = useState<'clean' | 'drive'>('clean');
  const [session, setSession] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [recording, setRecording] = useState<number | null>(null); // seconds left
  const [saved, setSaved] = useState<SavedTake[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const kind = status.kind === 'mic' ? 'mic' : 'usb-amp';
  const take = plan[index];

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearInterval(timer.current);
      if (inputManager.openInfo) void inputManager.stopRecording();
    },
    [],
  );

  async function begin() {
    const name = sessionName(kind === 'mic' ? 'mic' : 'amp', kind === 'mic' ? 'mic' : preset);
    setSession(name);
    try {
      setFolder(await window.fretwork.takes.folder(name));
    } catch (e) {
      setError(String(e));
    }
  }

  async function writeManifest(name: string, takes: SavedTake[], sampleRate: number) {
    await window.fretwork.takes.saveManifest(name, {
      version: 1,
      app: 'Fretwork',
      createdAt: new Date().toISOString(),
      input: {
        kind,
        label: status.name ?? inputManager.openInfo?.label ?? '',
        preset: kind === 'mic' ? null : preset,
      },
      sampleRate,
      format: 'WAV, 32-bit float, mono',
      takes: takes.map((t) => ({
        file: t.file,
        chord: t.chord,
        fault: t.fault,
        string: t.string,
        seconds: t.seconds,
      })),
    });
  }

  function record() {
    if (!session || !take || !inputManager.startRecording()) {
      setError('The input is not open. Check Setup, then try again.');
      return;
    }
    setError(null);
    let left = TAKE_S;
    setRecording(left);
    timer.current = window.setInterval(() => {
      left -= 1;
      setRecording(left);
      if (left <= 0) void finish();
    }, 1000);
  }

  async function finish() {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setRecording(null);
    const rec = await inputManager.stopRecording();
    if (!rec || !session || !take) {
      setError('Nothing was recorded: the input closed. Try again.');
      return;
    }
    try {
      await window.fretwork.takes.saveWav(
        session,
        take.file,
        encodeWavFloat32(rec.samples, rec.sampleRate),
      );
      const entry: SavedTake = {
        ...take,
        seconds: Math.round((rec.samples.length / rec.sampleRate) * 10) / 10,
      };
      const all = [...saved.filter((s) => s.file !== take.file), entry];
      setSaved(all);
      await writeManifest(session, all, rec.sampleRate);
      setIndex((i) => Math.min(plan.length, i + 1));
    } catch (e) {
      setError(String(e));
    }
  }

  const ready = status.phase === 'ready';

  return (
    <div className="screen">
      <BarHeader back="results" backLabel="Back to progress" title="Record test takes" />
      <main className="takes">
        <p className="takes__intro">
          For checking the chord detection on your own guitar. Each take records about {TAKE_S}{' '}
          seconds: strum about eight times, one strum every two seconds, and let each one ring.
        </p>

        {!ready && (
          <p className="setup-message" role="alert">
            No input is open. <a href={hrefFor('setup')}>Set up the amp or a microphone</a> first.
          </p>
        )}

        {ready && !session && (
          <div className="takes__start">
            <p>
              Input: <strong>{status.name}</strong>
            </p>
            {kind === 'usb-amp' && (
              <div className="phones">
                <span className="phones__question">Which amp preset is on?</span>
                <div className="phones__buttons">
                  {(['clean', 'drive'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="toggle-button"
                      aria-pressed={preset === p}
                      onClick={() => setPreset(p)}
                    >
                      {p === 'clean' ? 'Clean' : 'Drive (distortion)'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button type="button" className="primary-button" onClick={() => void begin()}>
              Start a set of takes
            </button>
          </div>
        )}

        {session && take && (
          <section className="takes__card" aria-label="Current take">
            <span className="eyebrow">
              Take {index + 1} of {plan.length}
            </span>
            <h2 className="takes__title">{instruction(take)}</h2>
            <ChordBox chord={take.chord} />
            <div className="takes__actions">
              {recording === null ? (
                <>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={record}
                    disabled={!ready}
                  >
                    Record
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setIndex((i) => i + 1)}
                  >
                    Skip this take
                  </button>
                  {index > 0 && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setIndex((i) => i - 1)}
                    >
                      Back one take
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="takes__recording" role="status">
                    Recording… {recording} s left
                  </span>
                  <button type="button" className="text-button" onClick={() => void finish()}>
                    Stop now
                  </button>
                </>
              )}
            </div>
          </section>
        )}

        {session && !take && (
          <p className="takes__done" role="status">
            All takes done. Thank you!
          </p>
        )}

        {error && (
          <p className="setup-message" role="alert">
            {error}
          </p>
        )}

        {folder && (
          <p className="takes__folder">
            Saved in: <code data-testid="takes-folder">{folder}</code> ({saved.length}{' '}
            {saved.length === 1 ? 'take' : 'takes'})
          </p>
        )}
      </main>
    </div>
  );
}
