// Setup step 2: "Strum all six strings". A level bar, and only the problems.

import { useCallback, useState } from 'react';
import type { StrumResult } from '../../audio/dsp/chord-tracker';
import { OPEN_STRINGS_TARGET } from '../../music/targets';
import { useStrums } from '../../practice/useStrums';
import type { InputProfile } from '../../../../shared/model';
import type { DetectorEvent } from '../../audio/dsp/detector';
import { type InputCandidate, type InputKind, friendlyName } from '../../audio/dsp/devices';
import { type StopTail, reverbVerdict } from '../../audio/dsp/stop-tail';
import {
  METER_GOOD_FROM,
  METER_GOOD_TO,
  type Problem,
  findProblems,
  lowEWeak,
  meterPercent,
} from '../../audio/problems';
import { useDetectorEvents, useInputLevel, useInputStatus } from '../../audio/useInput';

export type Output = InputProfile['output'];

export interface LevelCheckProps {
  device: InputCandidate;
  kind: InputKind;
  candidates: InputCandidate[];
  output: Output;
  onOutput: (output: Output) => void;
  onSwitch: (device: InputCandidate) => void;
  onUseMic: () => void;
  onNext: (noiseFloorDb: number | null) => void;
}

export function LevelCheck({
  device,
  kind,
  candidates,
  output,
  onOutput,
  onSwitch,
  onUseMic,
  onNext,
}: LevelCheckProps) {
  const status = useInputStatus();
  const level = useInputLevel();
  const [strumPeaks, setStrumPeaks] = useState<number[]>([]);
  const [tails, setTails] = useState<StopTail[]>([]);
  const [choosing, setChoosing] = useState(false);
  // The weak low E check: every strum of the open strings is judged string by string.
  const [openStrums, setOpenStrums] = useState<StrumResult[]>([]);
  const onStrum = useCallback(
    (s: StrumResult) => setOpenStrums((list) => [...list, s].slice(-6)),
    [],
  );
  useStrums(status.phase === 'ready' ? OPEN_STRINGS_TARGET : null, onStrum);

  const onEvents = useCallback((events: DetectorEvent[]) => {
    const peaks = events.filter((e) => e.type === 'onset').map((e) => e.peakDb);
    const newTails = events.flatMap((e) => (e.type === 'tail' ? [e.tail] : []));
    if (peaks.length) setStrumPeaks((p) => [...p, ...peaks].slice(-8));
    if (newTails.length) setTails((t) => [...t, ...newTails].slice(-6));
  }, []);
  useDetectorEvents(onEvents);

  const problems: Problem[] = findProblems({
    kind,
    recentStrumPeaksDb: strumPeaks,
    settledFloorDb: level.settledFloorDb,
    recentlyClipped: level.clipping,
    reverb: reverbVerdict(tails),
    processingOn: status.processingOn,
    weakLowE: lowEWeak(openStrums),
  });

  const name = status.name ?? friendlyName(device.label);
  const open = status.phase === 'ready';
  const gone = status.phase === 'unplugged' || status.phase === 'missing';
  const failed = status.phase === 'error' || status.phase === 'blocked';
  const fill = meterPercent(level.heldDb);
  const inGood = fill >= METER_GOOD_FROM && fill <= METER_GOOD_TO;

  return (
    <div className="setup-step setup-step--narrow">
      <h1 className="setup-title">Strum all six strings</h1>
      <p className="setup-sub">
        Strum, let it ring for a moment, then stop the strings with your palm. Do it a few times.
      </p>

      <div className="level-card" data-testid="level-card">
        <span className="level-card__top">
          <span className="level-card__name">{name}</span>
          <span className="level-card__state" data-hearing={open && level.hearing}>
            {!open
              ? gone
                ? 'Not connected'
                : failed
                  ? 'Not working'
                  : 'Opening…'
              : level.hearing
                ? 'Hearing your guitar'
                : 'Waiting for a strum'}
          </span>
        </span>
        <span
          className="level-bar"
          role="img"
          aria-label={
            !Number.isFinite(level.heldDb)
              ? 'No sound yet'
              : inGood
                ? 'Level in the good range'
                : fill < METER_GOOD_FROM
                  ? 'Level too quiet'
                  : 'Level too loud'
          }
        >
          <span
            className="level-bar__zone"
            style={{ left: `${METER_GOOD_FROM}%`, width: `${METER_GOOD_TO - METER_GOOD_FROM}%` }}
          />
          <span
            className={
              Number.isFinite(level.heldDb) && !inGood && fill >= METER_GOOD_FROM
                ? 'level-bar__fill level-bar__fill--loud'
                : 'level-bar__fill'
            }
            style={{ width: `${fill}%` }}
          />
        </span>
        <span className="level-card__scale">
          <span>Too quiet</span>
          <span>Good</span>
          <span>Too loud</span>
        </span>
      </div>

      {failed && (
        <p className="setup-message" role="alert">
          {status.phase === 'blocked'
            ? 'Windows is blocking audio input. In Settings, open Privacy & security, then Microphone, and turn on "Let desktop apps access your microphone".'
            : (status.error ?? 'This input could not be opened.')}{' '}
          You can choose another input below.
        </p>
      )}

      {gone && (
        <div className="issue" role="alert">
          <span className="issue__mark" aria-hidden="true">
            !
          </span>
          <span className="issue__body">
            <span className="issue__title">
              {kind === 'usb-amp' ? 'The amp was unplugged' : 'The microphone was unplugged'}
            </span>
            <span className="issue__text">
              Plug it back in and it will carry on by itself
              {kind === 'usb-amp' ? ', or use the microphone instead.' : '.'}
            </span>
            {kind === 'usb-amp' && (
              <button type="button" className="issue__button" onClick={onUseMic}>
                Use the microphone
              </button>
            )}
          </span>
        </div>
      )}

      {open &&
        problems.map((p) => (
          <div className="issue" key={p.id} data-testid={`problem-${p.id}`}>
            <span className="issue__mark" aria-hidden="true">
              !
            </span>
            <span className="issue__body">
              <span className="issue__title">{p.title}</span>
              <span className="issue__text">{p.text}</span>
            </span>
          </div>
        ))}

      {kind === 'mic' && (
        <div className="phones">
          <span className="phones__question">Will you wear headphones?</span>
          <div className="phones__buttons">
            <button
              type="button"
              className="toggle-button"
              aria-pressed={output === 'headphones'}
              onClick={() => onOutput('headphones')}
            >
              Yes
            </button>
            <button
              type="button"
              className="toggle-button"
              aria-pressed={output === 'speakers'}
              onClick={() => onOutput('speakers')}
            >
              No, use speakers
            </button>
          </div>
          <span className="phones__hint">
            {output === 'headphones'
              ? 'Backing tracks will play in your headphones.'
              : 'The backing will play quieter so the mic can hear you.'}
          </span>
        </div>
      )}

      {choosing && (
        <ul className="input-list" aria-label="Inputs">
          {candidates.map((c) => (
            <li key={c.deviceId}>
              <button
                type="button"
                className="input-list__item"
                aria-current={c.deviceId === device.deviceId}
                onClick={() => {
                  setChoosing(false);
                  setStrumPeaks([]);
                  setTails([]);
                  setOpenStrums([]);
                  onSwitch(c);
                }}
              >
                {friendlyName(c.label)}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="setup-actions">
        <button type="button" className="text-button" onClick={() => setChoosing((v) => !v)}>
          Not your guitar? Choose another input
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => onNext(level.settledFloorDb)}
          disabled={!open}
        >
          Continue
        </button>
      </div>
    </div>
  );
}
