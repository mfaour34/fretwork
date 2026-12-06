// The input's state as the app shows it, and the Ready pill's wording. Pure.

import type { InputKind } from './dsp/devices';

export type InputPhase =
  /** Reading devices.json and opening the saved input. */
  | 'starting'
  /** No input chosen on this PC yet. */
  | 'not-set-up'
  | 'opening'
  | 'ready'
  /** The saved input is not among the devices (switched off, disabled in Windows). */
  | 'missing'
  /** The open input went away. Detection is paused until it comes back. */
  | 'unplugged'
  /** The microphone permission was refused. */
  | 'blocked'
  | 'error';

export interface InputStatus {
  phase: InputPhase;
  kind: InputKind | null;
  deviceId: string | null;
  /** Friendly device name ("Mustang LT25 (USB)"). */
  name: string | null;
  /** Speech processing still on, by name. */
  processingOn: string[];
  /** Recent strums peak below -40 dB. */
  tooQuiet: boolean;
  /** Setup is trying an input that is not saved yet. */
  trying: boolean;
  /** A saved, calibrated input exists for the microphone and is plugged in. */
  micAvailable: boolean;
  error: string | null;
}

export const INITIAL_STATUS: InputStatus = {
  phase: 'starting',
  kind: null,
  deviceId: null,
  name: null,
  processingOn: [],
  tooQuiet: false,
  trying: false,
  micAvailable: false,
  error: null,
};

export type PillTone = 'ready' | 'attention' | 'checking';

export interface PillView {
  tone: PillTone;
  label: string;
}

function short(kind: InputKind | null): string {
  return kind === 'mic' ? 'Mic' : 'Amp';
}

/** What the Ready pill on Home says. No tuning state: the app has no tuner. */
export function pillView(s: InputStatus): PillView {
  switch (s.phase) {
    case 'starting':
    case 'opening':
      return { tone: 'checking', label: 'Checking input…' };
    case 'not-set-up':
      return { tone: 'attention', label: 'Set up your input' };
    case 'missing':
      return { tone: 'attention', label: `${short(s.kind)} not found` };
    case 'unplugged':
      return { tone: 'attention', label: `${short(s.kind)} unplugged` };
    case 'blocked':
      return { tone: 'attention', label: 'Microphone access blocked' };
    case 'error':
      return { tone: 'attention', label: 'Input problem' };
    case 'ready':
      if (s.processingOn.length)
        return { tone: 'attention', label: `Check ${short(s.kind)} settings` };
      if (s.tooQuiet) return { tone: 'attention', label: `${short(s.kind)} too quiet` };
      return { tone: 'ready', label: `Ready · ${short(s.kind)}` };
  }
}

/** One plain sentence for the alert under the top bar, or null when nothing is wrong. */
export function alertText(s: InputStatus): string | null {
  switch (s.phase) {
    case 'unplugged':
      return s.kind === 'usb-amp'
        ? 'The amp was unplugged, so listening is paused. Plug it back in, or use the microphone.'
        : 'The microphone was unplugged, so listening is paused. Plug it back in, or set up another input.';
    case 'missing':
      return s.kind === 'usb-amp'
        ? "The amp isn't connected. Switch it on and plug in the USB cable, or use the microphone."
        : "The microphone isn't connected. Plug it in, or set up another input.";
    case 'blocked':
      return 'Windows is blocking audio input. In Settings, open Privacy & security, then Microphone, and turn on "Let desktop apps access your microphone". Then open Setup.';
    default:
      return null;
  }
}
