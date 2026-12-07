// Setup step 3: latency calibration on eight clicks scheduled on the capture clock
// (dsp/calibration.ts). Amp, or mic with headphones: "Play the thickest string on each
// click". Mic with speakers: the mic would hear the clicks anyway, so the player stays
// quiet and the clicks themselves are measured (loopback), without the player's timing.

import { useEffect, useRef, useState } from 'react';
import type { InputProfile } from '../../../../shared/model';
import {
  CALIBRATION_CLICKS,
  COUNT_IN_CLICKS,
  type CalibrationOutcome,
  MAX_JITTER_MS,
  LAG_MAX_S,
  MIN_MATCHED,
  UNCALIBRATED_EXTRA_WINDOW_MS,
  UNCALIBRATED_LATENCY_MS,
  calibrate,
  clickTimes,
  matchClicks,
  retryMessage,
} from '../../audio/dsp/calibration';
import type { InputCandidate, InputKind } from '../../audio/dsp/devices';
import { DEFAULT_CLARITY_GATE } from '../../audio/dsp/pitch';
import { captureContext, scheduleClick } from '../../audio/engine';
import { inputManager } from '../../audio/input-manager';
import { useInputStatus } from '../../audio/useInput';
import { ThickestString } from './ThickestString';

type Run =
  | { state: 'idle' }
  | { state: 'running'; current: number; matched: number[]; listening: boolean }
  | { state: 'done'; outcome: CalibrationOutcome };

export interface CalibrateProps {
  device: InputCandidate;
  kind: InputKind;
  output: InputProfile['output'];
  noiseFloorDb: number | null;
  onSaved: () => void;
}

export function Calibrate({ device, kind, output, noiseFloorDb, onSaved }: CalibrateProps) {
  const loopback = kind === 'mic' && output === 'speakers';
  // Loopback hears every click, the count-in too.
  const countIn = loopback ? 0 : COUNT_IN_CLICKS;
  const status = useInputStatus();
  const [run, setRun] = useState<Run>({ state: 'idle' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => () => cancel.current?.(), []);

  async function start() {
    cancel.current?.();
    setSaveError(null);
    const ctx = await captureContext();
    const sampleRate = inputManager.openInfo?.sampleRate ?? ctx.sampleRate;
    const clicks = clickTimes(ctx.currentTime + 0.6);
    const sounds: number[] = [];
    clicks.forEach(
      (t, k) =>
        void scheduleClick(t, { accent: k % 4 === 0, quiet: !loopback && k < COUNT_IN_CLICKS }),
    );
    setRun({ state: 'running', current: -1, matched: [], listening: true });

    const unlisten = inputManager.listen((events) => {
      let changed = false;
      for (const e of events) {
        if (e.type === (loopback ? 'transient' : 'onset')) {
          sounds.push(e.frame / sampleRate);
          changed = true;
        }
      }
      if (changed) {
        const matches = matchClicks(sounds, clicks, { from: countIn });
        const matched = matches.map((m) => m.k - COUNT_IN_CLICKS);
        setRun((r) => (r.state === 'running' ? { ...r, matched } : r));
      }
    });
    const timer = window.setInterval(() => {
      const now = ctx.currentTime;
      const current = clicks.filter((t) => t <= now).length - 1 - COUNT_IN_CLICKS;
      setRun((r) => (r.state === 'running' ? { ...r, current, listening: current < 0 } : r));
      // The last sound may arrive LAG_MAX_S after its click; onsets are reported ~160 ms later.
      if (now > clicks[clicks.length - 1]! + LAG_MAX_S + 0.3) {
        stop();
        const outcome = loopback
          ? calibrate(sounds, clicks, {
              countIn: 0,
              minMatched: CALIBRATION_CLICKS,
              maxJitterMs: MAX_JITTER_MS.loopback,
            })
          : calibrate(sounds, clicks, { maxJitterMs: MAX_JITTER_MS[kind] });
        setRun({ state: 'done', outcome });
      }
    }, 50);
    const stop = () => {
      window.clearInterval(timer);
      unlisten();
      cancel.current = null;
    };
    cancel.current = stop;
  }

  /** Saves a measured run, or (null) a skipped one with a typical delay and a wider window. */
  async function save(outcome: (CalibrationOutcome & { ok: true }) | null) {
    cancel.current?.();
    const info = inputManager.openInfo;
    const baseWindow = kind === 'usb-amp' ? 80 : 120;
    const profile: InputProfile = {
      deviceId: device.deviceId,
      label: device.label,
      kind,
      sampleRate: info?.sampleRate ?? 48000,
      channels: info?.channels ?? 1,
      latencyMs: outcome ? Math.round(outcome.latencyMs * 10) / 10 : UNCALIBRATED_LATENCY_MS,
      jitterMs: outcome ? Math.round(outcome.jitterMs * 10) / 10 : 0,
      noiseFloorDb: Math.round((noiseFloorDb ?? -90) * 10) / 10,
      clarityGate: DEFAULT_CLARITY_GATE,
      timingWindowMs: outcome ? baseWindow : baseWindow + UNCALIBRATED_EXTRA_WINDOW_MS,
      output,
      calibrated: outcome !== null,
    };
    setSaving(true);
    try {
      await inputManager.save(profile);
      onSaved();
    } catch (error) {
      setSaveError(`Couldn't save: ${error instanceof Error ? error.message : String(error)}`);
      setSaving(false);
    }
  }

  // Circles show the eight clicks after the count-in.
  const matched = (
    run.state === 'running' ? run.matched : run.state === 'done' ? run.outcome.matchedClicks : []
  ).map((k) => k - (COUNT_IN_CLICKS - countIn));
  const current = run.state === 'running' ? run.current : -1;
  const done = run.state === 'done' ? run.outcome : null;
  const gone = status.phase !== 'ready';

  return (
    <div className="setup-step setup-step--narrow">
      {loopback ? (
        <>
          <h1 className="setup-title">Stay quiet while the app listens to the clicks</h1>
          <p className="setup-sub">
            The microphone measures how long the clicks take to come back from the speakers. This
            makes your timing score fair.
          </p>
        </>
      ) : (
        <>
          <h1 className="setup-title">Play the thickest string on each click</h1>
          <p className="setup-sub">Eight clicks. This makes your timing score fair.</p>
          <ThickestString />
        </>
      )}

      <div
        className="click-dots"
        role="img"
        aria-label={`${matched.length} of ${CALIBRATION_CLICKS} clicks done`}
        data-testid="click-dots"
      >
        {Array.from({ length: CALIBRATION_CLICKS }, (_, i) => (
          <span
            key={i}
            className="click-dot"
            data-matched={matched.includes(i)}
            data-current={i === current}
          />
        ))}
      </div>

      <p className="setup-status" aria-live="polite">
        {run.state === 'running'
          ? loopback
            ? 'Listening… keep quiet'
            : run.listening
              ? 'Listen: four clicks, then play'
              : 'Play on each click'
          : done && !done.ok
            ? retryMessage(done, { loopback })
            : done?.ok
              ? loopback
                ? 'Done: the microphone heard every click.'
                : `Done: ${done.matched} of ${CALIBRATION_CLICKS} plucks heard.`
              : loopback
                ? 'Turn the speakers to a normal level. The clicks play once.'
                : `One click a second. Pluck firmly on each one and let it ring. ${MIN_MATCHED} of the ${CALIBRATION_CLICKS} are enough.`}
      </p>

      {gone && (
        <p className="setup-message" role="alert">
          The input is not connected. Plug it back in, or go back a step.
        </p>
      )}
      {saveError && (
        <p className="setup-message" role="alert">
          {saveError}
        </p>
      )}

      <div className="setup-actions">
        {done?.ok ? (
          <button
            type="button"
            className="primary-button primary-button--large"
            onClick={() => void save(done)}
            disabled={saving}
          >
            Save and start
          </button>
        ) : (
          <button
            type="button"
            className="primary-button primary-button--large"
            onClick={() => void start()}
            disabled={run.state === 'running' || gone}
          >
            {done ? 'Try again' : 'Start the clicks'}
          </button>
        )}
        {!done?.ok && (
          <button
            type="button"
            className="text-button"
            onClick={() => void save(null)}
            disabled={saving}
            data-testid="skip-calibration"
          >
            Skip for now
          </button>
        )}
      </div>
      {!done?.ok && (
        <p className="setup-sub">
          Skipping is fine: practice and songs work without it. Only the play-along timing score is
          a little less exact. You can do this later from Setup.
        </p>
      )}
    </div>
  );
}
