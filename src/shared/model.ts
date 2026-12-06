// Core data model, from section 3 of guitar-app-implementation-plan.md.
// Shared by the main process, the preload and the renderer.

/** 0 = low E (the thickest string) … 5 = high E (the thinnest string). */
export type StringIndex = 0 | 1 | 2 | 3 | 4 | 5;

export interface ChordShape {
  /** "Am" */
  name: string;
  /** null = muted, 0 = open; low E → high E. */
  frets: (number | null)[];
  /** 1 = index … 4 = pinky. */
  fingers: (number | null)[];
  tips: {
    /** Likeliest finger fault per string. */
    stringMissed: Record<StringIndex, string>;
    extraString: string;
    soundsLike: { name: string; fix: string; string: StringIndex }[];
  };
}

export interface ExpectedEvent {
  id: string;
  /** From the start of the unrolled song. */
  timeMs: number;
  durationMs: number;
  kind: 'note' | 'chord';
  notes: { string: StringIndex; fret: number; midi: number }[];
  /** false for ties, hammer-ons, pull-offs, slides. */
  attack: boolean;
  /** false for dead notes. */
  scorePitch: boolean;
  /** Bar index. */
  bar: number;
  /** Which time through repeats. */
  pass: number;
}

export interface InputProfile {
  deviceId: string;
  label: string;
  kind: 'usb-amp' | 'mic';
  sampleRate: number;
  channels: number;
  /** From calibration. */
  latencyMs: number;
  jitterMs: number;
  /** From setup. */
  noiseFloorDb: number;
  clarityGate: number;
  /** ±80 USB, ±120 mic to start. */
  timingWindowMs: number;
  /** The LT25 is input-only over USB (spike 1). */
  output: 'headphones' | 'speakers';
}

export interface ChordProgress {
  name: string;
  bestPerMinute: number;
  cleanRate: number;
  state: 'new' | 'learning' | 'mastered' | 'locked';
}
