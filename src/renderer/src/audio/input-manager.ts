// The input manager: which input this PC uses, opening and closing it, and what happens
// when devices come and go. One instance for the whole app (`inputManager`); React reads
// it through the hooks in useInput.ts.

import type { InputProfile } from '../../../shared/model';
import type { DevicesDoc } from '../../../shared/store-types';
import type { ChordTarget } from './dsp/chord-tracker';
import type { NoteTargetSet } from './dsp/note-tracker';
import type { DetectorEvent } from './dsp/detector';
import {
  type DeviceRecord,
  type InputCandidate,
  type InputKind,
  findSavedDevice,
  friendlyName,
  inputCandidates,
} from './dsp/devices';
import { type EventListener, type InputPipeline, type Recording, openInput } from './engine';
import { LOW_PEAK_DB, recentLoudestDb } from './problems';
import { INITIAL_STATUS, type InputStatus } from './status';

export interface LiveLevel {
  /** Peak of the latest ~43 ms, dBFS. */
  peakDb: number;
  /** Peak held for half a second, then falling (for the level bar). */
  heldDb: number;
  /** Running noise floor, dBFS. */
  floorDb: number;
  /**
   * The noise floor once it has had time to settle (4 s after opening), dBFS; null before.
   * The floor itself no longer climbs while strings ring (dsp/level.ts), so the current
   * value is used: a latched minimum kept an early, not-yet-learned -98 dB for good.
   */
  settledFloorDb: number | null;
  /** Something well above the floor in the last half second. */
  hearing: boolean;
  /** Clipped samples in the last 3 seconds. */
  clipping: boolean;
}

export const SILENT_LEVEL: LiveLevel = {
  peakDb: -Infinity,
  heldDb: -Infinity,
  floorDb: NaN,
  settledFloorDb: null,
  hearing: false,
  clipping: false,
};

/** The level bar holds a peak this long... */
export const HOLD_MS = 500;
/** ...then lets it fall this fast (dB per second). */
export const FALL_DB_PER_S = 15;

export interface HeldPeak {
  /** The peak being held, dBFS. */
  db: number;
  /** When it was reached (ms, performance.now()). */
  at: number;
}

/**
 * Peak hold for the level bar. The shown level is the held peak for HOLD_MS, then falls at
 * FALL_DB_PER_S from the held peak and its time; a louder peak replaces it.
 */
export function holdPeak(
  held: HeldPeak,
  peakDb: number,
  now: number,
): { held: HeldPeak; shownDb: number } {
  const age = now - held.at;
  const shown = age <= HOLD_MS ? held.db : held.db - (FALL_DB_PER_S * (age - HOLD_MS)) / 1000;
  if (!(peakDb < shown)) return { held: { db: peakDb, at: now }, shownDb: peakDb };
  return { held, shownDb: shown };
}

/** The input profile in use for a device: the one saved last (devices.json keeps one per output). */
export function savedProfileFor(doc: DevicesDoc, deviceId: string): InputProfile | null {
  const matches = doc.inputs.filter((i) => i.deviceId === deviceId);
  return matches[matches.length - 1] ?? null;
}

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error
    ? String((error as { name: unknown }).name)
    : '';
}

async function audioInputs(): Promise<DeviceRecord[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}

export class InputManager {
  private status: InputStatus = INITIAL_STATUS;
  private level: LiveLevel = SILENT_LEVEL;
  private readonly statusListeners = new Set<() => void>();
  private readonly levelListeners = new Set<() => void>();
  private readonly eventListeners = new Set<EventListener>();
  private pipeline: InputPipeline | null = null;
  private unlisten: (() => void) | null = null;
  private doc: DevicesDoc | null = null;
  private started = false;
  private generation = 0;
  // Level tracking
  private strumPeaks: number[] = [];
  private held: HeldPeak = { db: -Infinity, at: 0 };
  private hearingUntil = 0;
  private clipUntil = 0;
  private openedAt = 0;
  private chordTarget: ChordTarget | null = null;
  private noteTargets: NoteTargetSet | null = null;

  // ---------------------------------------------------------------- subscriptions

  getStatus = (): InputStatus => this.status;
  getLevel = (): LiveLevel => this.level;

  subscribeStatus = (fn: () => void): (() => void) => {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  };

  subscribeLevel = (fn: () => void): (() => void) => {
    this.levelListeners.add(fn);
    return () => this.levelListeners.delete(fn);
  };

  /** Detector events (levels, onsets, tails) of whichever input is open. */
  listen(fn: EventListener): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  /**
   * Judge strums against this chord (M3) on whichever input is open, now and after it is
   * reopened; null stops it. Strum results arrive as 'strum' events through listen().
   */
  setChordTarget(target: ChordTarget | null): void {
    this.chordTarget = target;
    this.applyChordTarget();
  }

  /**
   * Judge single notes against these targets (M4 songs) on whichever input is open, now and
   * after it is reopened; null stops it. Results arrive as 'note' events through listen().
   */
  setNoteTargets(set: NoteTargetSet | null): void {
    this.noteTargets = set;
    this.applyNoteTargets();
  }

  private applyNoteTargets(): void {
    const kind = this.status.kind === 'mic' ? 'mic' : 'usb-amp';
    this.pipeline?.setNoteTargets(this.noteTargets ? { ...this.noteTargets, kind } : null);
  }

  private applyChordTarget(): void {
    const kind = this.status.kind === 'mic' ? 'mic' : 'usb-amp';
    this.pipeline?.setChordTarget(this.chordTarget ? { ...this.chordTarget, kind } : null);
  }

  /** Starts keeping the raw samples of the open input (the "Record test takes" screen). */
  startRecording(): boolean {
    if (!this.pipeline) return false;
    this.pipeline.startRecording();
    return true;
  }

  /** The samples since startRecording(), or null if the input closed meanwhile. */
  async stopRecording(): Promise<Recording | null> {
    const p = this.pipeline;
    if (!p) return null;
    return p.stopRecording().catch(() => null);
  }

  /** Sample rate and channel count of the open input, if any. */
  get openInfo(): { sampleRate: number; channels: number; label: string } | null {
    const p = this.pipeline;
    return p ? { sampleRate: p.sampleRate, channels: p.channels, label: p.label } : null;
  }

  /** The saved profile for the selected input, if any. */
  get savedProfile(): InputProfile | null {
    const doc = this.doc;
    return doc?.selectedDeviceId ? savedProfileFor(doc, doc.selectedDeviceId) : null;
  }

  private setStatus(patch: Partial<InputStatus>): void {
    const next = { ...this.status, ...patch };
    const changed = (Object.keys(patch) as (keyof InputStatus)[]).some(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(this.status[k]),
    );
    if (!changed) return;
    this.status = next;
    for (const fn of this.statusListeners) fn();
  }

  private setLevel(level: LiveLevel): void {
    this.level = level;
    for (const fn of this.levelListeners) fn();
  }

  // ---------------------------------------------------------------- start-up

  /** Opens the input saved on this PC and starts watching for devices coming and going. */
  start(): void {
    if (this.started) return;
    this.started = true;
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.onDeviceChange());
    void this.openSaved();
  }

  private async loadDoc(): Promise<DevicesDoc> {
    this.doc = await window.fretwork.store.readGlobal('devices');
    return this.doc;
  }

  /** Opens the selected input from devices.json. */
  async openSaved(): Promise<void> {
    const gen = ++this.generation;
    this.closePipeline();
    let doc: DevicesDoc;
    try {
      doc = await this.loadDoc();
    } catch (error) {
      if (gen === this.generation) this.setStatus({ phase: 'error', error: String(error) });
      return;
    }
    if (gen !== this.generation) return;
    const profile = this.savedProfile;
    if (!doc.selectedDeviceId || !profile) {
      this.setStatus({ ...INITIAL_STATUS, phase: 'not-set-up' });
      return;
    }
    this.setStatus({
      ...INITIAL_STATUS,
      phase: 'opening',
      kind: profile.kind,
      deviceId: profile.deviceId,
      name: friendlyName(profile.label),
    });
    const devices = await audioInputs().catch(() => [] as DeviceRecord[]);
    if (gen !== this.generation) return;
    this.updateMicAvailable(devices);
    const device = findSavedDevice(profile, devices);
    if (!device) {
      this.setStatus({ phase: 'missing' });
      return;
    }
    await this.open(device.deviceId, profile.kind, profile.clarityGate, gen, false);
  }

  // ---------------------------------------------------------------- opening and closing

  private async open(
    deviceId: string,
    kind: InputKind,
    clarityGate: number | undefined,
    gen: number,
    trying: boolean,
  ): Promise<boolean> {
    this.closePipeline();
    this.setStatus({ phase: 'opening', kind, deviceId, trying, error: null, tooQuiet: false });
    let pipeline: InputPipeline;
    try {
      pipeline = await openInput(deviceId, { clarityGate });
    } catch (error) {
      if (gen !== this.generation) return false;
      // Unplugged while it was opening: say so, and reopen when it comes back.
      const devices = await audioInputs().catch(() => [] as DeviceRecord[]);
      if (gen !== this.generation) return false;
      if (!devices.some((d) => d.deviceId === deviceId)) {
        this.setStatus({ phase: 'unplugged' });
        return false;
      }
      const name = errorName(error);
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        this.setStatus({ phase: 'blocked' });
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        this.setStatus({ phase: 'missing' });
      } else if (name === 'NotReadableError' || name === 'AbortError') {
        this.setStatus({
          phase: 'error',
          error: 'Windows could not open this input. Another app may be using it.',
        });
      } else {
        console.warn('[audio] could not open input', error);
        this.setStatus({ phase: 'error', error: 'This input could not be opened.' });
      }
      return false;
    }
    if (gen !== this.generation) {
      pipeline.close();
      return false;
    }
    this.pipeline = pipeline;
    this.strumPeaks = [];
    this.held = { db: -Infinity, at: 0 };
    this.openedAt = performance.now();
    this.setLevel(SILENT_LEVEL);
    this.unlisten = pipeline.listen((events) => this.onEvents(events, pipeline));
    pipeline.onEnded(() => {
      if (this.pipeline === pipeline) this.handleGone();
    });
    this.setStatus({
      phase: 'ready',
      name: friendlyName(pipeline.label),
      processingOn: pipeline.processingOn,
    });
    this.applyChordTarget();
    this.applyNoteTargets();
    return true;
  }

  private closePipeline(): void {
    this.unlisten?.();
    this.unlisten = null;
    this.pipeline?.close();
    this.pipeline = null;
    this.setLevel(SILENT_LEVEL);
  }

  /** The open input went away: pause (close it) and say so. */
  private handleGone(): void {
    this.generation++;
    this.closePipeline();
    this.setStatus({ phase: 'unplugged', tooQuiet: false });
  }

  // ---------------------------------------------------------------- Setup

  /**
   * The inputs to offer. Device names need the microphone permission, so ask once first
   * if Windows hasn't granted it yet.
   */
  async listInputs(): Promise<InputCandidate[]> {
    let devices = await audioInputs();
    if (!devices.length || devices.some((d) => !d.label)) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
      } catch (error) {
        const name = errorName(error);
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          this.setStatus({ phase: 'blocked' });
          throw error;
        }
        // NotFoundError: no inputs at all; fall through to an empty list.
      }
      devices = await audioInputs();
    }
    this.updateMicAvailable(devices);
    return inputCandidates(devices);
  }

  /** Setup: open an input that is not saved yet. */
  async tryInput(candidate: InputCandidate, kind: InputKind): Promise<boolean> {
    const gen = ++this.generation;
    const ok = await this.open(candidate.deviceId, kind, undefined, gen, true);
    if (ok) this.setStatus({ name: friendlyName(candidate.label) });
    return ok;
  }

  /** Setup's "just strum" opens every input itself: close the current one first. */
  release(): void {
    this.generation++;
    this.closePipeline();
    this.setStatus({ phase: 'opening', trying: true });
  }

  /** Setup finished: keep this input (and its calibration) as the one for this PC. */
  async save(profile: InputProfile): Promise<void> {
    await window.fretwork.devices.saveInput(profile);
    this.doc = await window.fretwork.devices.select(profile.deviceId);
    this.setStatus({ trying: false, kind: profile.kind });
  }

  /** Setup left without saving: go back to the saved input. */
  async stopTrying(): Promise<void> {
    if (this.status.trying || this.status.phase !== 'ready') await this.openSaved();
  }

  /** "Use the microphone": switch to a saved microphone, if one is plugged in. */
  async useMic(): Promise<boolean> {
    const doc = this.doc ?? (await this.loadDoc());
    const devices = await audioInputs().catch(() => [] as DeviceRecord[]);
    const mics = doc.inputs.filter((i) => i.kind === 'mic').reverse();
    const mic = mics.find((m) => findSavedDevice(m, devices));
    if (!mic) return false;
    this.doc = await window.fretwork.devices.select(mic.deviceId);
    await this.openSaved();
    return true;
  }

  // ---------------------------------------------------------------- devices coming and going

  private updateMicAvailable(devices: readonly DeviceRecord[]): void {
    const mics = this.doc?.inputs.filter((i) => i.kind === 'mic') ?? [];
    this.setStatus({ micAvailable: mics.some((m) => findSavedDevice(m, devices) !== null) });
  }

  private async onDeviceChange(): Promise<void> {
    const devices = await audioInputs().catch(() => [] as DeviceRecord[]);
    this.updateMicAvailable(devices);
    const open = this.pipeline;
    if (open) {
      if (!devices.some((d) => d.deviceId === open.deviceId)) {
        this.handleGone();
        return;
      }
      // Windows may switch on processing when devices change (a headset plugged in, a
      // driver update): read the settings again and warn.
      const processingOn = open.recheckProcessing();
      if (processingOn.length) {
        console.warn('[audio] speech processing is on after a device change:', processingOn);
      }
      this.setStatus({ processingOn });
      return;
    }
    const { phase, trying, deviceId, kind } = this.status;
    // 'error' too: a device lost while it was opening ends there (M2 validation).
    if (phase !== 'unplugged' && phase !== 'missing' && phase !== 'error') return;
    if (trying && deviceId && kind) {
      // Setup's input came back: reopen it.
      const back = devices.find((d) => d.deviceId === deviceId);
      if (back) await this.open(back.deviceId, kind, undefined, ++this.generation, true);
      return;
    }
    const profile = this.savedProfile;
    if (profile && findSavedDevice(profile, devices)) await this.openSaved();
  }

  // ---------------------------------------------------------------- detector events

  private onEvents(events: DetectorEvent[], pipeline: InputPipeline): void {
    if (this.pipeline !== pipeline) return;
    const now = performance.now();
    let level = this.level;
    for (const e of events) {
      if (e.type === 'level') {
        if (e.clipped > 0) this.clipUntil = now + 3000;
        if (e.rmsDb > e.floorDb + 12) this.hearingUntil = now + 500;
        const hold = holdPeak(this.held, e.peakDb, now);
        this.held = hold.held;
        const heldDb = hold.shownDb;
        // The floor starts at -100 dB and takes a few seconds to learn the input.
        const settled = now - this.openedAt > 4000;
        const settledFloor = settled && Number.isFinite(e.floorDb) ? e.floorDb : null;
        level = {
          peakDb: e.peakDb,
          heldDb,
          floorDb: e.floorDb,
          settledFloorDb: settledFloor,
          hearing: now < this.hearingUntil,
          clipping: now < this.clipUntil,
        };
      } else if (e.type === 'onset') {
        this.strumPeaks = [...this.strumPeaks.slice(-7), e.peakDb];
        const loudest = recentLoudestDb(this.strumPeaks);
        this.setStatus({ tooQuiet: loudest !== null && loudest < LOW_PEAK_DB });
      }
    }
    if (level !== this.level) this.setLevel(level);
    for (const fn of this.eventListeners) fn(events);
  }
}

export const inputManager = new InputManager();
