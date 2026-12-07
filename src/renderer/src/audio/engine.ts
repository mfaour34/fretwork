// The audio engine: one capture AudioContext for the whole app, and the pipeline for an
// open input (stream → capture worklet → detection worker).
//
// Clock rule (plan 2): this context's currentTime is the master clock. The worklet stamps
// every block with its frame number, the worker reports onsets as frames, and the
// calibration clicks are scheduled on the same context, so all times share one clock.

import workletUrl from './capture.worklet.ts?worker&url';
import DetectWorker from './detect.worker.ts?worker';
import { type AudioConstraints, guitarConstraints, processingStillOn } from './constraints';
import type { ChordTargetOptions, DetectorEvent } from './dsp/detector';
import type { WorkerControl, WorkerInit, WorkerMessage } from './messages';
import type { NoteTargetSet } from './dsp/note-tracker';

const PROCESSOR = 'fretwork-capture';

let context: AudioContext | null = null;
let workletLoaded: Promise<void> | null = null;

/**
 * The detection is tuned at 48 kHz (the LT25's rate and most Windows devices'), so capture
 * runs at 48 kHz whatever the device's own rate: Chromium resamples a 44.1 kHz input
 * (M3 validation round 3: voice rejection let more speech through at 44.1 kHz). Every
 * consumer reads the rate from the context (worker init, calibration, the take recorder).
 * If a platform refuses the rate, the device's own rate still works: the detection is
 * tested at 44.1 kHz too.
 */
const CAPTURE_RATE = 48000;

function newCaptureContext(): AudioContext {
  try {
    return new AudioContext({ latencyHint: 'interactive', sampleRate: CAPTURE_RATE });
  } catch (error) {
    console.warn('[audio] 48 kHz capture refused; using the device rate', error);
    return new AudioContext({ latencyHint: 'interactive' });
  }
}

/** The capture AudioContext (the master clock), created on first use. */
export async function captureContext(): Promise<AudioContext> {
  if (!context) context = newCaptureContext();
  if (context.state === 'suspended') await context.resume().catch(() => undefined);
  if (!workletLoaded) {
    workletLoaded = context.audioWorklet.addModule(workletUrl).catch((error: unknown) => {
      workletLoaded = null;
      throw error;
    });
  }
  await workletLoaded;
  return context;
}

export type EventListener = (events: DetectorEvent[]) => void;

export interface InputPipeline {
  deviceId: string;
  label: string;
  sampleRate: number;
  channels: number;
  /** Speech processing that getSettings() says is still on (should be none). */
  processingOn: string[];
  /** Reads getSettings() again; returns the speech processing that is on now. */
  recheckProcessing(): string[];
  /** Called with each batch of detector events. Returns an unsubscribe function. */
  listen(fn: EventListener): () => void;
  /** Called once if the device goes away (unplugged, disabled). */
  onEnded(fn: () => void): void;
  /** Judge strums against a chord (M3), or stop (null). */
  setChordTarget(target: ChordTargetOptions | null): void;
  /** Judge single notes against these targets (M4 songs), or stop (null). */
  setNoteTargets(set: NoteTargetSet | null): void;
  /** Keep the raw samples until stopRecording() (the hidden "Record test takes" screen). */
  startRecording(): void;
  stopRecording(): Promise<Recording>;
  close(): void;
}

export interface Recording {
  samples: Float32Array;
  sampleRate: number;
  /** Capture-clock frame of samples[0]. */
  startFrame: number;
}

/** Opens a device with speech processing off and starts detection on it. */
export async function openInput(
  deviceId: string,
  { clarityGate }: { clarityGate?: number } = {},
): Promise<InputPipeline> {
  const ctx = await captureContext();
  const constraints: AudioConstraints = guitarConstraints(deviceId);
  const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
  const track = stream.getAudioTracks()[0];
  if (!track) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('The input gave no audio track');
  }
  const settings = track.getSettings() as MediaTrackSettings & Record<string, unknown>;
  const processingOn = processingStillOn(settings);
  if (processingOn.length) {
    console.warn('[audio] speech processing still on for', track.label, processingOn, settings);
  }

  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, PROCESSOR, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });
  // The worklet only runs while connected to the destination; this keeps it silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(node);
  node.connect(mute);
  mute.connect(ctx.destination);

  const worker = new DetectWorker();
  const channel = new MessageChannel();
  const init: WorkerInit = {
    type: 'init',
    sampleRate: ctx.sampleRate,
    clarityGate,
    port: channel.port2,
  };
  worker.postMessage(init, [channel.port2]);
  node.port.postMessage({ type: 'port', port: channel.port1 }, [channel.port1]);

  const listeners = new Set<EventListener>();
  let recordingDone: ((r: Recording) => void) | null = null;
  worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
    const msg = e.data;
    if (msg.type === 'events') for (const fn of listeners) fn(msg.events);
    else if (msg.type === 'recording') {
      recordingDone?.({
        samples: msg.samples,
        sampleRate: msg.sampleRate,
        startFrame: msg.startFrame,
      });
      recordingDone = null;
    } else console.error('[audio] detection worker:', msg.message);
  };
  const control = (msg: WorkerControl) => worker.postMessage(msg);
  worker.onerror = (e) => console.error('[audio] detection worker failed:', e.message);

  let closed = false;
  const endedFns: (() => void)[] = [];
  track.addEventListener('ended', () => {
    if (closed) return;
    for (const fn of endedFns) fn();
  });

  return {
    deviceId,
    label: track.label,
    sampleRate: ctx.sampleRate,
    channels: typeof settings.channelCount === 'number' ? settings.channelCount : 1,
    processingOn,
    recheckProcessing() {
      if (closed) return [];
      return processingStillOn(track.getSettings() as Record<string, unknown>);
    },
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onEnded(fn) {
      endedFns.push(fn);
    },
    setChordTarget(target) {
      if (!closed) control({ type: 'chord-target', target });
    },
    setNoteTargets(set) {
      if (!closed) control({ type: 'note-targets', set });
    },
    startRecording() {
      if (!closed) control({ type: 'record', on: true });
    },
    stopRecording() {
      return new Promise<Recording>((resolve, reject) => {
        if (closed) {
          reject(new Error('The input was closed'));
          return;
        }
        recordingDone = resolve;
        control({ type: 'record', on: false });
      });
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      stream.getTracks().forEach((t) => t.stop());
      source.disconnect();
      node.port.postMessage({ type: 'port', port: null });
      node.disconnect();
      mute.disconnect();
      worker.terminate();
    },
  };
}

/** The capture clock now, in seconds (0 before the context exists). */
export function clockNow(): number {
  return context?.currentTime ?? 0;
}

/** Schedules a short click at `time` (capture-clock seconds) on the capture context. */
export async function scheduleClick(time: number, { accent = false, quiet = false } = {}) {
  const ctx = await captureContext();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 2000 : 1500;
  const level = quiet ? 0.25 : 0.7;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(level, time + 0.0005);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
  osc.connect(gain).connect(ctx.destination);
  osc.start(time);
  osc.stop(time + 0.04);
  osc.onended = () => gain.disconnect();
}
