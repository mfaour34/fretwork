// The backing band for play along (plan M4): the song's other tracks played by alphaTab's
// synthesizer (AlphaSynth, with the Sonivox SoundFont that ships with alphaTab), the
// player's own part muted. Nothing alphaTab draws is used: no AlphaTabApi, no rendering.
//
// Clock rule (plan 2): the synth's samples are played on the capture AudioContext, buffer
// after buffer, from a capture-clock time we choose. Sample k of the synth's output plays at
// start + k / sampleRate, and the synth's song time moves on by k / sampleRate × speed, so
// the backing sits exactly on the clock the scoring uses (spike 3's line fit through
// position reports isn't needed). A buffer that comes late is started part-way through
// rather than pushing everything after it later.

import * as alphaTab from '@coderline/alphatab';
// Inlined into this lazily loaded chunk, so the packaged app (file://) needs no fetch.
import soundFontUrl from '@coderline/alphatab/soundfont/sonivox.sf2?url&inline';
import { captureContext } from './engine';

type Score = alphaTab.model.Score;

/** How far ahead buffers are scheduled (s). */
const LOOKAHEAD_S = 0.3;
const PUMP_MS = 20;

class Emitter {
  private fns = new Set<() => void>();
  on(fn: () => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  off(fn: () => void): void {
    this.fns.delete(fn);
  }
  trigger(): void {
    for (const fn of [...this.fns]) fn();
  }
}

class EmitterOfT<T> {
  private fns = new Set<(arg: T) => void>();
  on(fn: (arg: T) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  off(fn: (arg: T) => void): void {
    this.fns.delete(fn);
  }
  trigger(arg: T): void {
    for (const fn of [...this.fns]) fn(arg);
  }
}

/** alphaTab's ISynthOutput, playing on the capture AudioContext from a chosen time. */
class CaptureClockOutput implements alphaTab.synth.ISynthOutput {
  readonly ready = new Emitter();
  readonly samplesPlayed = new EmitterOfT<number>();
  readonly sampleRequest = new Emitter();
  private readonly ctx: AudioContext;
  readonly gain: GainNode;
  private timer: number | null = null;
  private nextTime = 0;
  private startAt = 0;
  private sources: { node: AudioBufferSourceNode; end: number; frames: number }[] = [];

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  /** The capture-clock time the next play() starts at. */
  setStartTime(time: number): void {
    this.startAt = time;
  }

  open(): void {
    this.ready.trigger();
  }

  activate(): void {}

  play(): void {
    this.nextTime = Math.max(this.startAt, this.ctx.currentTime + 0.05);
    if (this.timer === null) this.timer = window.setInterval(() => this.pump(), PUMP_MS);
    this.pump();
  }

  pause(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.resetSamples();
  }

  destroy(): void {
    this.pause();
    this.gain.disconnect();
  }

  addSamples(samples: Float32Array): void {
    const frames = samples.length / 2;
    if (!frames) return;
    const buffer = this.ctx.createBuffer(2, frames, this.ctx.sampleRate);
    const l = buffer.getChannelData(0);
    const r = buffer.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      l[i] = samples[2 * i]!;
      r[i] = samples[2 * i + 1]!;
    }
    const node = this.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this.gain);
    const now = this.ctx.currentTime;
    const late = now - this.nextTime;
    const duration = frames / this.ctx.sampleRate;
    if (late < duration) node.start(Math.max(this.nextTime, now), Math.max(0, late));
    this.sources.push({ node, end: this.nextTime + duration, frames });
    this.nextTime += duration;
  }

  resetSamples(): void {
    for (const s of this.sources) {
      try {
        s.node.stop();
      } catch {
        // never started
      }
      s.node.disconnect();
    }
    this.sources = [];
  }

  private pump(): void {
    const now = this.ctx.currentTime;
    // Report what has been played (the synth moves its song position on).
    let played = 0;
    while (this.sources.length && this.sources[0]!.end <= now) {
      const s = this.sources.shift()!;
      played += s.frames;
      s.node.disconnect();
    }
    if (played) this.samplesPlayed.trigger(played);
    let guard = 0;
    while (this.timer !== null && this.nextTime < now + LOOKAHEAD_S && guard++ < 200) {
      const before = this.nextTime;
      this.sampleRequest.trigger();
      if (this.nextTime === before) break; // the synth had nothing more
    }
  }

  async enumerateOutputDevices(): Promise<alphaTab.synth.ISynthOutputDevice[]> {
    return [];
  }

  async setOutputDevice(): Promise<void> {}

  async getOutputDevice(): Promise<alphaTab.synth.ISynthOutputDevice | null> {
    return null;
  }
}

/**
 * The SoundFont's bytes, decoded from the data: URL the bundle carries (the page's content
 * security policy allows no fetch of data: URLs, and file:// can't be fetched either).
 */
function soundFontBytes(): Uint8Array {
  const url: string = soundFontUrl;
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The MIDI channels a track plays on. */
function channelsOf(score: Score, trackIndex: number): number[] {
  const t = score.tracks[trackIndex];
  if (!t) return [];
  return [...new Set([t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel])];
}

/** Does the song have anything to play besides the player's part? */
export function hasBacking(score: Score, trackIndex: number): boolean {
  return score.tracks.some(
    (t) =>
      t.index !== trackIndex &&
      t.staves.some((s) =>
        s.bars.some((b) => b.voices.some((v) => v.beats.some((bt) => !bt.isRest))),
      ),
  );
}

export class BackingPlayer {
  private readonly synth: alphaTab.synth.AlphaSynth;
  private readonly output: CaptureClockOutput;
  private volume = 0.6;

  private constructor(synth: alphaTab.synth.AlphaSynth, output: CaptureClockOutput) {
    this.synth = synth;
    this.output = output;
  }

  /** Loads the SoundFont and the song; the player's track is muted. */
  static async create(score: Score, trackIndex: number): Promise<BackingPlayer> {
    const ctx = await captureContext();
    const output = new CaptureClockOutput(ctx);
    const synth = new alphaTab.synth.AlphaSynth(output, 500);
    const settings = new alphaTab.Settings();
    const midiFile = new alphaTab.midi.MidiFile();
    const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile);
    new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
    const loaded = new Promise<void>((resolve, reject) => {
      synth.readyForPlayback.on(() => resolve());
      synth.soundFontLoadFailed.on((e) => reject(e));
      synth.midiLoadFailed.on((e) => reject(e));
    });
    synth.loadSoundFont(soundFontBytes(), false);
    synth.loadMidiFile(midiFile);
    await loaded;
    synth.metronomeVolume = 0;
    synth.countInVolume = 0;
    for (const ch of channelsOf(score, trackIndex)) synth.setChannelMute(ch, true);
    const player = new BackingPlayer(synth, output);
    player.setVolume(player.volume);
    return player;
  }

  /** 0..1 */
  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.output.gain.gain.value = this.volume;
  }

  /** Plays from song time `fromMs` at `speed`, its first sample at capture time `at`. */
  start(fromMs: number, speed: number, at: number): void {
    this.synth.stop();
    this.synth.playbackSpeed = speed;
    this.synth.timePosition = fromMs;
    this.output.setStartTime(at);
    this.synth.play();
  }

  stop(): void {
    this.synth.stop();
  }

  destroy(): void {
    this.synth.destroy();
    this.output.destroy();
  }
}
