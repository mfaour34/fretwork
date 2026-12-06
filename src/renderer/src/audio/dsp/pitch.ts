// Single-note pitch (plan 5.1): pitchy (McLeod) on 2048-sample frames, a clarity gate,
// a level gate, and an octave check for the thickest strings. Ready for M3.

import { PitchDetector } from 'pitchy';
import { goertzelDb, hzToNote } from './stats';

export const FRAME_SIZE = 2048;
/** pitchy's clarity (0..1) needed before a pitch counts (plan 5.1). */
export const DEFAULT_CLARITY_GATE = 0.9;
/** The frame must be this far above the noise floor (plan 5.1). */
export const ABOVE_FLOOR_DB = 12;
/** Guitar range with some room: below the thickest string, above fret 20 of the thinnest. */
export const MIN_HZ = 60;
export const MAX_HZ = 1400;

export interface PitchReading {
  hz: number;
  clarity: number;
  midi: number;
  /** Distance from `midi`, -50..50. */
  cents: number;
  /** True when the octave check moved the detector's answer down an octave. */
  octaveCorrected: boolean;
}

/**
 * The octave check for the thickest strings. A note's fundamental can be weaker than its
 * 2nd harmonic (spike 1: by 4-10 dB on the thickest string), and then McLeod can answer an
 * octave too high. A real note at `hz` has nothing at hz/2 or 3hz/2; a low note whose
 * 2nd harmonic was taken for the pitch has its fundamental and 3rd harmonic there.
 * Applies when hz/2 falls on the two thickest strings' range (75-125 Hz, E2 to B2).
 */
export function octaveCheck(frame: ArrayLike<number>, sampleRate: number, hz: number): number {
  const half = hz / 2;
  if (half < 75 || half > 125) return hz;
  const at = goertzelDb(frame, sampleRate, hz);
  const sub =
    10 *
    Math.log10(
      10 ** (goertzelDb(frame, sampleRate, half) / 10) +
        10 ** (goertzelDb(frame, sampleRate, 1.5 * hz) / 10),
    );
  return sub - at > -10 ? half : hz;
}

export class PitchTracker {
  private readonly detector = PitchDetector.forFloat32Array(FRAME_SIZE);

  // pitchy's own volume gate is off by default; the level gate in read() is relative to
  // the input's noise floor instead.
  constructor(
    private readonly sampleRate: number,
    private readonly clarityGate = DEFAULT_CLARITY_GATE,
  ) {}

  /**
   * The pitch of one frame, or null when it is not clear enough (an "unsure" frame).
   * `rmsDb` and `floorDb` are the frame's level and the input's noise floor.
   */
  read(frame: Float32Array, rmsDb: number, floorDb: number): PitchReading | null {
    if (frame.length !== FRAME_SIZE) throw new Error(`Pitch frames are ${FRAME_SIZE} samples`);
    if (!(rmsDb >= floorDb + ABOVE_FLOOR_DB)) return null;
    const [found, clarity] = this.detector.findPitch(frame, this.sampleRate);
    if (!(clarity >= this.clarityGate) || !(found >= MIN_HZ && found <= MAX_HZ)) return null;
    const hz = octaveCheck(frame, this.sampleRate, found);
    const { midi, cents } = hzToNote(hz);
    return { hz, clarity, midi, cents, octaveCorrected: hz !== found };
  }
}
