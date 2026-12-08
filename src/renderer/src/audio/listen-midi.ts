// The guitar's part in Listen as a MIDI file for alphaTab's synth (practice/song-listen.ts
// says what it plays). One fixed tempo, so song time maps straight onto ticks: 125 bpm at
// 960 ticks a quarter note is 2 ticks per millisecond, and seeking to a song time in ms
// lands on the same place as in the backing band's file. Each string has its own channel
// (0-5, all the same guitar), so two notes of the same pitch on different strings never
// stop each other.

import * as alphaTab from '@coderline/alphatab';
import type { ListenNote } from '../practice/song-listen';

export const LISTEN_DIVISION = 960;
export const LISTEN_TEMPO_BPM = 125;
/** 960 ticks per quarter note at 125 bpm. */
export const TICKS_PER_MS = (LISTEN_DIVISION * LISTEN_TEMPO_BPM) / 60000;
/** The file runs on this long after the last note, so the last chord rings out. */
export const LISTEN_TAIL_MS = 1500;
const VOLUME = 110;

export const listenChannel = (string: number): number => Math.max(0, Math.min(5, string));

export function msToTick(ms: number): number {
  return Math.round(ms * TICKS_PER_MS);
}

export function listenMidi(notes: readonly ListenNote[], program: number): alphaTab.midi.MidiFile {
  const file = new alphaTab.midi.MidiFile();
  file.division = LISTEN_DIVISION;
  const h = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  h.addTempo(0, LISTEN_TEMPO_BPM);
  for (let ch = 0; ch < 6; ch++) {
    h.addProgramChange(0, 0, ch, program);
    h.addControlChange(0, 0, ch, alphaTab.midi.ControllerType.VolumeCoarse, VOLUME);
    h.addControlChange(0, 0, ch, alphaTab.midi.ControllerType.PanCoarse, 64);
  }
  let end = 0;
  for (const n of notes) {
    const start = msToTick(n.timeMs);
    const length = Math.max(1, msToTick(n.durationMs));
    h.addNote(0, start, length, n.midi, n.velocity, listenChannel(n.string));
    end = Math.max(end, start + length);
  }
  h.finishTrack(0, end + msToTick(LISTEN_TAIL_MS));
  return file;
}
