// Setup step 1: "How is your guitar connected?" Amp, microphone, or "just strum".

import { useEffect, useRef, useState } from 'react';
import { type AutoDetectPhase, autoDetect } from '../../audio/auto-detect';
import { type InputCandidate, type InputKind } from '../../audio/dsp/devices';
import { inputManager } from '../../audio/input-manager';
import { AmpIcon, MicIcon } from '../../components/icons';
import { AmpHelp } from './AmpHelp';

type View = 'choose' | 'busy' | 'no-amp' | 'no-mic' | 'detecting' | 'not-heard' | 'blocked';

export interface ChooseInputProps {
  /** Start straight in microphone mode (from "Use the microphone"). */
  startWithMic: boolean;
  onChosen: (device: InputCandidate, kind: InputKind, all: InputCandidate[]) => void;
}

function kindOf(c: InputCandidate): InputKind {
  return c.role === 'usb-amp' ? 'usb-amp' : 'mic';
}

/** The saved device if it is in the list, else the first one. */
function preferSaved(list: InputCandidate[]): InputCandidate | undefined {
  const saved = inputManager.savedProfile;
  return list.find((c) => c.deviceId === saved?.deviceId) ?? list[0];
}

const PHASE_TEXT: Record<AutoDetectPhase, string> = {
  opening: 'Getting ready…',
  still: 'Keep still for a moment…',
  strum: 'Strum now',
};

export function ChooseInput({ startWithMic, onChosen }: ChooseInputProps) {
  const [view, setView] = useState<View>('choose');
  const [phase, setPhase] = useState<AutoDetectPhase>('opening');
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function candidates(): Promise<InputCandidate[] | null> {
    try {
      return await inputManager.listInputs();
    } catch {
      setView('blocked');
      return null;
    }
  }

  async function choose(device: InputCandidate, kind: InputKind, all: InputCandidate[]) {
    setView('busy');
    if (await inputManager.tryInput(device, kind)) {
      onChosen(device, kind, all);
    } else {
      setProblem(inputManager.getStatus().error ?? "That input couldn't be opened.");
      setView('choose');
    }
  }

  async function pickAmp() {
    setProblem(null);
    setView('busy');
    const all = await candidates();
    if (!all) return;
    const amp = preferSaved(all.filter((c) => c.role === 'usb-amp'));
    if (!amp) setView('no-amp');
    else await choose(amp, 'usb-amp', all);
  }

  async function pickMic() {
    setProblem(null);
    setView('busy');
    const all = await candidates();
    if (!all) return;
    const mic =
      preferSaved(all.filter((c) => c.role === 'mic')) ?? all.find((c) => c.role !== 'usb-amp');
    if (!mic) setView('no-mic');
    else await choose(mic, 'mic', all);
  }

  async function detect() {
    setProblem(null);
    setView('busy');
    const all = await candidates();
    if (!all) return;
    if (!all.length) {
      setView('no-mic');
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    inputManager.release();
    setView('detecting');
    const found = await autoDetect(all, setPhase, controller.signal);
    if (controller.signal.aborted) {
      setView('choose');
      void inputManager.stopTrying();
      return;
    }
    if (found) await choose(found, kindOf(found), all);
    else setView('not-heard');
  }

  // "Use the microphone" from the unplugged-amp alert.
  const started = useRef(false);
  useEffect(() => {
    if (!startWithMic || started.current) return;
    started.current = true;
    void pickMic();
    // pickMic only reads stable things; run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startWithMic]);

  if (view === 'no-amp') {
    return (
      <div className="setup-step setup-step--narrow">
        <AmpHelp onCheckAgain={() => void pickAmp()} onUseMic={() => void pickMic()} busy={false} />
      </div>
    );
  }

  if (view === 'detecting') {
    return (
      <div className="setup-step setup-step--narrow" aria-live="polite">
        <h1 className="setup-title">{PHASE_TEXT[phase]}</h1>
        <p className="setup-sub">
          {phase === 'strum'
            ? 'Strum all six strings, firmly, a few times.'
            : 'The app is listening to every input to find your guitar.'}
        </p>
        <span className="listening-dot" data-on={phase === 'strum'} aria-hidden="true" />
        <button type="button" className="text-button" onClick={() => abort.current?.abort()}>
          Cancel
        </button>
      </div>
    );
  }

  const message =
    view === 'not-heard'
      ? "We didn't hear your guitar. Check the cable and the volume knobs, then try again."
      : view === 'no-mic'
        ? 'No microphone was found. Plug one in, or use the amp with a USB cable.'
        : view === 'blocked'
          ? 'Windows is blocking audio input. In Settings, open Privacy & security, then Microphone, and turn on "Let desktop apps access your microphone".'
          : problem;

  return (
    <div className="setup-step">
      <h1 className="setup-title setup-title--large">How is your guitar connected?</h1>
      <div className="choice-grid">
        <button
          type="button"
          className="choice-card"
          onClick={() => void pickAmp()}
          disabled={view === 'busy'}
        >
          <AmpIcon />
          <span className="choice-card__title">Amp with a USB cable</span>
          <span className="choice-card__detail">Best for electric guitar</span>
        </button>
        <button
          type="button"
          className="choice-card"
          onClick={() => void pickMic()}
          disabled={view === 'busy'}
        >
          <MicIcon />
          <span className="choice-card__title">Microphone</span>
          <span className="choice-card__detail">For acoustic guitar or an amp in the room</span>
        </button>
      </div>
      {message && (
        <p className="setup-message" role="alert">
          {message}
        </p>
      )}
      <button
        type="button"
        className="text-button text-button--brand"
        onClick={() => void detect()}
        disabled={view === 'busy'}
      >
        Not sure? Just strum and the app will find it
      </button>
    </div>
  );
}
