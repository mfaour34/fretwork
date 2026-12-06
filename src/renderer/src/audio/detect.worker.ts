// Detection worker: runs the Detector (dsp/detector.ts) on the blocks the capture worklet
// sends, and posts level, onset and tail events to the main thread.

import { Detector, type DetectorEvent } from './dsp/detector';
import type { CaptureBlock, WorkerInit, WorkerMessage } from './messages';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerInit>) => void) | null;
  postMessage(message: WorkerMessage): void;
};

scope.onmessage = (e) => {
  if (e.data?.type !== 'init') return;
  const { sampleRate, clarityGate, port } = e.data;
  const detector = new Detector({ sampleRate, clarityGate });
  port.onmessage = (m: MessageEvent<CaptureBlock>) => {
    let events: DetectorEvent[];
    try {
      events = detector.push(m.data.samples, m.data.frame);
    } catch (error) {
      scope.postMessage({ type: 'error', message: String(error) });
      return;
    }
    if (events.length) scope.postMessage({ type: 'events', events });
  };
};
