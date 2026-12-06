// Setup step 2 shows only problems. These are the checks and their wording. Pure.

import type { InputKind } from './dsp/devices';
import type { ReverbVerdict } from './dsp/stop-tail';

/** A hard strum below this peak is too quiet (plan M2: warn below -40 dB peak). */
export const LOW_PEAK_DB = -40;
/** A noise floor (hop RMS) above this is a noisy room or input. */
export const NOISY_FLOOR_DB: Record<InputKind, number> = { 'usb-amp': -60, mic: -50 };

export interface SetupSignal {
  kind: InputKind;
  /** Peaks of the most recent strums (onsets), dBFS, newest last. */
  recentStrumPeaksDb: readonly number[];
  /** The lowest noise floor seen since the input opened, dBFS; null at first. */
  quietestFloorDb: number | null;
  /** Clipped samples in the last few seconds. */
  recentlyClipped: boolean;
  reverb: ReverbVerdict;
  /** Speech processing that is still on, by name ("echo cancellation"). */
  processingOn: readonly string[];
}

export type ProblemId = 'processing' | 'clipping' | 'quiet' | 'noise' | 'reverb';

export interface Problem {
  id: ProblemId;
  title: string;
  text: string;
}

/** Strums looked at for the level check: the level changes with each preset, so recent only. */
const RECENT_STRUMS = 4;

/**
 * Onsets this far below the loudest one around them are a brush or a knock on the guitar,
 * not a strum (M2 validation: the reverb take has two such touches, 32 dB below its notes,
 * before the first note).
 */
export const FAINT_BELOW_DB = 30;

/** Leaves out the faint ones: more than FAINT_BELOW_DB below the loudest in the list. */
export function dropFaint<T>(items: readonly T[], peakDb: (item: T) => number): T[] {
  if (!items.length) return [];
  const loudest = Math.max(...items.map(peakDb));
  return items.filter((i) => peakDb(i) >= loudest - FAINT_BELOW_DB);
}

/** Strums needed before the level is judged. */
const MIN_STRUMS = 3;

/**
 * The loudest of the most recent strums (faint touches left out), or null before three
 * strums. Only recent ones count, so the check follows a preset change either way.
 */
export function recentLoudestDb(peaks: readonly number[]): number | null {
  const strums = dropFaint(peaks, (p) => p);
  if (strums.length < MIN_STRUMS) return null;
  return Math.max(...strums.slice(-RECENT_STRUMS));
}

export function findProblems(s: SetupSignal): Problem[] {
  const amp = s.kind === 'usb-amp';
  const out: Problem[] = [];
  if (s.processingOn.length) {
    out.push({
      id: 'processing',
      title: 'Windows is changing the sound',
      text: `${capitalise(s.processingOn.join(' and '))} is still on for this input, so some notes may be missed. In Windows sound settings, turn off Audio enhancements for it, or choose another input.`,
    });
  }
  if (s.recentlyClipped) {
    out.push({
      id: 'clipping',
      title: 'Too loud: the sound is distorting',
      text: amp
        ? "Lower USB GAIN a little in the amp's Settings menu."
        : 'Move the microphone a little further from the guitar.',
    });
  }
  const loudest = recentLoudestDb(s.recentStrumPeaksDb);
  if (loudest !== null && loudest < LOW_PEAK_DB && !s.recentlyClipped) {
    out.push(
      amp
        ? {
            id: 'quiet',
            title: 'The amp is too quiet over USB',
            text: 'On the amp, open the Settings menu and raise USB GAIN until a hard strum reaches the green zone.',
          }
        : {
            id: 'quiet',
            title: 'Your guitar sounds quiet',
            text: "Move the microphone closer: about 30 cm from the guitar, or from the amp's speaker.",
          },
    );
  }
  if (s.quietestFloorDb !== null && s.quietestFloorDb > NOISY_FLOOR_DB[s.kind]) {
    out.push(
      amp
        ? {
            id: 'noise',
            title: 'Some hum or hiss on the amp',
            text: 'Try a preset with less gain, and check the guitar cable is pushed all the way in.',
          }
        : {
            id: 'noise',
            title: 'Some background noise',
            text: 'Move the mic about 30 cm from the guitar, or turn off the fan.',
          },
    );
  }
  if (s.reverb === 'heavy') {
    out.push({
      id: 'reverb',
      title: amp ? 'Your amp preset has reverb' : 'There is a lot of echo',
      text: amp
        ? 'Pick a clean preset with effects off. Scoring is more accurate.'
        : 'If you play through an amp, pick a clean preset with effects off. Scoring is more accurate.',
    });
  }
  return out;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Position on the Setup level bar, 0-100. The bar's green zone in Setup.dc.html runs from
 * 55% to 80%; here that is -40 dB (the quiet warning) to -6 dB (close to clipping).
 */
export function meterPercent(db: number): number {
  if (!(db > -80)) return 0;
  if (db < -40) return ((db + 80) / 40) * 55;
  if (db < -6) return 55 + ((db + 40) / 34) * 25;
  return Math.min(100, 80 + ((db + 6) / 6) * 20);
}

export const METER_GOOD_FROM = 55;
export const METER_GOOD_TO = 80;
