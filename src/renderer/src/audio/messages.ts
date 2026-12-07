// Messages between the main thread, the capture worklet and the detection worker.

import type { ChordTargetOptions, DetectorEvent } from './dsp/detector';
import type { NoteTargetSet } from './dsp/note-tracker';

/** Main thread → worker, once. The port receives the worklet's blocks. */
export interface WorkerInit {
  type: 'init';
  sampleRate: number;
  clarityGate?: number;
  port: MessagePort;
}

/** Main thread → worker, any time after init. */
export type WorkerControl =
  /** Judge strums against this chord (M3), or stop (null). */
  | { type: 'chord-target'; target: ChordTargetOptions | null }
  /** Judge single notes against these targets (M4 songs), or stop (null). */
  | { type: 'note-targets'; set: NoteTargetSet | null }
  /** Start or stop keeping the raw samples (the hidden "Record test takes" screen). */
  | { type: 'record'; on: boolean };

/** Worklet → worker: 512 samples (fewer after a skipped render quantum). */
export interface CaptureBlock {
  /** Capture clock frame of samples[0]. */
  frame: number;
  samples: Float32Array;
}

/** Worker → main thread. */
export type WorkerMessage =
  | { type: 'events'; events: DetectorEvent[] }
  | { type: 'error'; message: string }
  /** The samples kept since recording started (sent when it stops). */
  | { type: 'recording'; samples: Float32Array; sampleRate: number; startFrame: number };
