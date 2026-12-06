// Messages between the main thread, the capture worklet and the detection worker.

import type { DetectorEvent } from './dsp/detector';

/** Main thread → worker, once. The port receives the worklet's blocks. */
export interface WorkerInit {
  type: 'init';
  sampleRate: number;
  clarityGate?: number;
  port: MessagePort;
}

/** Worklet → worker: 512 samples (fewer after a skipped render quantum). */
export interface CaptureBlock {
  /** Capture clock frame of samples[0]. */
  frame: number;
  samples: Float32Array;
}

/** Worker → main thread. */
export type WorkerMessage =
  { type: 'events'; events: DetectorEvent[] } | { type: 'error'; message: string };
