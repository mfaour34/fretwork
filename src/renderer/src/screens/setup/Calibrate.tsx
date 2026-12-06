// Setup step 3: "Play the thickest string on each click". Eight clicks on the capture
// clock; the plucks give this input's latency and jitter (dsp/calibration.ts).

import { useEffect, useRef, useState } from 'react';
import type { InputProfile } from '../../../../shared/model';
import {
  CALIBRATION_BPM,
  CALIBRATION_CLICKS,
  COUNT_IN_CLICKS,
  type CalibrationOutcome,
  MAX_JITTER_MS,
  MIN_MATCHED,
  calibrate,
  clickTimes,
  matchToClicks,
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

/** One kind sentence for a run that didn't work. */
function retryMessage(outcome: CalibrationOutcome): string {
  if (outcome.ok) return '';
  if (outcome.reason === 'too-few') {
    return outcome.matched === 0
      ? "We didn't hear the plucks. Check the level on the last step, then try again."
      : `We heard ${outcome.matched} of ${CALIBRATION_CLICKS} plucks on the click. That's fine, it takes a go or two. Try again, one pluck right on each click.`;
  }
  return 'Your plucks were a little uneven. Try again and keep them steady, it doesn’t need to be perfect.';
}

export function Calibrate({ device, kind, output, noiseFloorDb, onSaved }: CalibrateProps) {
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
    const beatS = 60 / CALIBRATION_BPM;
    const clicks = clickTimes(ctx.currentTime + 0.6);
    const onsets: number[] = [];
    clicks.forEach(
      (t, k) => void scheduleClick(t, { accent: k % 4 === 0, quiet: k < COUNT_IN_CLICKS }),
    );
    setRun({ state: 'running', current: -1, matched: [], listening: true });

    const unlisten = inputManager.listen((events) => {
      let changed = false;
      for (const e of events) {
        if (e.type === 'onset') {
          onsets.push(e.frame / sampleRate);
          changed = true;
        }
      }
      if (changed) {
        const { matches } = matchToClicks(onsets, clicks, { beatS, from: COUNT_IN_CLICKS });
        const matched = matches.map((m) => m.k - COUNT_IN_CLICKS);
        setRun((r) => (r.state === 'running' ? { ...r, matched } : r));
      }
    });
    const timer = window.setInterval(() => {
      const now = ctx.currentTime;
      const current = clicks.filter((t) => t <= now).length - 1 - COUNT_IN_CLICKS;
      setRun((r) => (r.state === 'running' ? { ...r, current, listening: current < 0 } : r));
      if (now > clicks[clicks.length - 1]! + 0.6) {
        stop();
        const outcome = calibrate(onsets, clicks, { maxJitterMs: MAX_JITTER_MS[kind] });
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

  async function save(outcome: CalibrationOutcome & { ok: true }) {
    const info = inputManager.openInfo;
    const profile: InputProfile = {
      deviceId: device.deviceId,
      label: device.label,
      kind,
      sampleRate: info?.sampleRate ?? 48000,
      channels: info?.channels ?? 1,
      latencyMs: Math.round(outcome.latencyMs * 10) / 10,
      jitterMs: Math.round(outcome.jitterMs * 10) / 10,
      noiseFloorDb: Math.round((noiseFloorDb ?? -90) * 10) / 10,
      clarityGate: DEFAULT_CLARITY_GATE,
      timingWindowMs: kind === 'usb-amp' ? 80 : 120,
      output,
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

  const matched =
    run.state === 'running' ? run.matched : run.state === 'done' ? run.outcome.matchedClicks : [];
  const current = run.state === 'running' ? run.current : -1;
  const done = run.state === 'done' ? run.outcome : null;
  const gone = status.phase !== 'ready';

  return (
    <div className="setup-step setup-step--narrow">
      <h1 className="setup-title">Play the thickest string on each click</h1>
      <p className="setup-sub">Eight clicks. This makes your timing score fair.</p>
      <ThickestString />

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
          ? run.listening
            ? 'Listen: four clicks, then play'
            : 'Play on each click'
          : done && !done.ok
            ? retryMessage(done)
            : done?.ok
              ? `Done: ${done.matched} of ${CALIBRATION_CLICKS} plucks heard.`
              : `Short, sharp plucks work best. At least ${MIN_MATCHED} of the ${CALIBRATION_CLICKS} need to land on the click.`}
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
      </div>
    </div>
  );
}
