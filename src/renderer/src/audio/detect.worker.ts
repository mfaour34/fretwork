// Detection worker: runs the Detector (dsp/detector.ts) on the blocks the capture worklet
// sends, and posts level, onset, tail and strum events to the main thread. It also keeps
// the raw samples while the hidden "Record test takes" screen records.

import { Detector, type DetectorEvent } from './dsp/detector';
import type { CaptureBlock, WorkerControl, WorkerInit, WorkerMessage } from './messages';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerInit | WorkerControl>) => void) | null;
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void;
};

/** Recordings stop growing at this length (s). */
const MAX_RECORDING_S = 120;

let detector: Detector | null = null;
let rate = 48000;
let recording: { blocks: Float32Array[]; length: number; startFrame: number | null } | null = null;

function stopRecording(): void {
  if (!recording) return;
  const out = new Float32Array(recording.length);
  let at = 0;
  for (const b of recording.blocks) {
    out.set(b, at);
    at += b.length;
  }
  const startFrame = recording.startFrame ?? 0;
  recording = null;
  scope.postMessage({ type: 'recording', samples: out, sampleRate: rate, startFrame }, [
    out.buffer,
  ]);
}

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg?.type === 'chord-target') {
    detector?.setChordTarget(msg.target);
    return;
  }
  if (msg?.type === 'note-targets') {
    detector?.setNoteTargets(msg.set);
    return;
  }
  if (msg?.type === 'record') {
    if (msg.on) recording = { blocks: [], length: 0, startFrame: null };
    else stopRecording();
    return;
  }
  if (msg?.type !== 'init') return;
  const { sampleRate, clarityGate, port } = msg;
  rate = sampleRate;
  const d = new Detector({ sampleRate, clarityGate });
  detector = d;
  port.onmessage = (m: MessageEvent<CaptureBlock>) => {
    if (recording && recording.length < MAX_RECORDING_S * sampleRate) {
      recording.startFrame ??= m.data.frame;
      recording.blocks.push(m.data.samples.slice());
      recording.length += m.data.samples.length;
    }
    let events: DetectorEvent[];
    try {
      events = d.push(m.data.samples, m.data.frame);
    } catch (error) {
      scope.postMessage({ type: 'error', message: String(error) });
      return;
    }
    if (events.length) scope.postMessage({ type: 'events', events });
  };
};
