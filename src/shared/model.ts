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
  /** false when the player skipped the click calibration (a typical delay is assumed). */
  calibrated?: boolean;
}

export interface ChordProgress {
  name: string;
  /** Best one-minute changes count in any pair with this chord. */
  bestPerMinute: number;
  /** Share of recent strums that were clean (0..1, a running average). */
  cleanRate: number;
  state: 'new' | 'learning' | 'mastered' | 'locked';
  /** Strums judged (M3). */
  strums?: number;
  /** When the player last practised it (ISO time). */
  lastPracticedAt?: string;
}

/** One-minute changes between two chords (M3). */
export interface PairProgress {
  /** The two chords, in the order they were practised. */
  a: string;
  b: string;
  /** Best count of clean changes in a minute. */
  best: number;
  /** The last few counts, oldest first (at most 6). */
  tries: number[];
  /** Average time to change (ms), from the drill; null until measured. */
  changeMs: number | null;
}
