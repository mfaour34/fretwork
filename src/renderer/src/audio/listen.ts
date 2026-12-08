// The guitar in Listen: the player's part (practice/song-listen.ts listenNotes) played by
// alphaTab's synth with a General MIDI guitar, on the capture clock like the backing band
// (backing.ts ClockSynth), so the two start together and stay together at any speed.
// Loaded lazily with the SoundFont.

import { ClockSynth } from './backing';
import { listenMidi } from './listen-midi';
import type { ListenNote } from '../practice/song-listen';

export class ListenPlayer {
  private readonly clock: ClockSynth;

  private constructor(clock: ClockSynth) {
    this.clock = clock;
  }

  static async create(notes: readonly ListenNote[], program: number): Promise<ListenPlayer> {
    const clock = await ClockSynth.create(listenMidi(notes, program));
    const player = new ListenPlayer(clock);
    player.setVolume(0.9);
    return player;
  }

  /** New notes (other bars): replaces what the guitar plays. */
  load(notes: readonly ListenNote[], program: number): void {
    this.clock.synth.loadMidiFile(listenMidi(notes, program));
  }

  /** 0..1 */
  setVolume(volume: number): void {
    this.clock.setVolume(volume);
  }

  /** Plays from song time `fromMs` at `speed`, that song time sounding at capture time `at`. */
  start(fromMs: number, speed: number, at: number): void {
    this.clock.start(fromMs, speed, at);
  }

  stop(): void {
    this.clock.stop();
  }

  destroy(): void {
    this.clock.destroy();
  }
}
