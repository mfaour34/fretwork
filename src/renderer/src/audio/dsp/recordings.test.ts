// The detection pipeline on the real spike 1 recordings (48 kHz float32 WAV):
// LT25 over USB (clean and reverb presets, thickest string), a webcam mic, and both at once.

import { describe, expect, it } from 'vitest';
import { readRecording } from '../../../../test-utils/wav';
import { type RecordingAnalysis, analyseRecording } from './analyse';
import { goertzelDb, midiToHz } from './stats';
import { REVERB_FADE_DB } from './stop-tail';
import { dropFaint } from '../problems';

const E2 = 40; // MIDI: the thickest string, open
const E4 = 64; // MIDI: the thinnest string, open

const cache = new Map<string, RecordingAnalysis & { sampleRate: number; samples: Float32Array }>();
function analysed(name: string) {
  let a = cache.get(name);
  if (!a) {
    const wav = readRecording(name);
    expect(wav.sampleRate).toBe(48000);
    a = { ...analyseRecording(wav.samples, wav.sampleRate), ...wav };
    cache.set(name, a);
  }
  return a;
}

describe('amp, silence', () => {
  it('has a noise floor near -90 dB (16-bit digital silence) and no onsets', () => {
    const a = analysed('amp-silence--amp.wav');
    expect(a.floorDb).toBeGreaterThan(-96);
    expect(a.floorDb).toBeLessThan(-87);
    expect(a.peakDb).toBeLessThan(-85);
    expect(a.onsets).toEqual([]);
    expect(a.clippedSamples).toBe(0);
  });
});

describe('amp, clean preset', () => {
  it('peaks at -38 dB (just above the -40 dB warning) without clipping', () => {
    const a = analysed('amp-clean--amp.wav');
    expect(a.peakDb).toBeGreaterThan(-39);
    expect(a.peakDb).toBeLessThan(-37);
    expect(a.clippedSamples).toBe(0);
  });

  it('finds exactly the four notes, at about 1.37, 3.97, 6.68 and 9.15 s', () => {
    const a = analysed('amp-clean--amp.wav');
    const times = a.onsets.map((o) => o.timeS);
    expect(times).toHaveLength(4);
    [1.37, 3.97, 6.68, 9.15].forEach((t, i) => expect(Math.abs(times[i]! - t)).toBeLessThan(0.05));
    // The same times as M2's first detector gave, within 3 ms.
    [1.395, 3.992, 6.695, 9.169].forEach((t, i) =>
      expect(Math.abs(times[i]! - t)).toBeLessThan(0.003),
    );
  });

  it('names every note E2 (the thickest string) within ±10 cents', () => {
    const a = analysed('amp-clean--amp.wav');
    expect(a.notes).toHaveLength(4);
    for (const n of a.notes) {
      expect(n.midi).toBe(E2);
      expect(Math.abs(n.cents!)).toBeLessThanOrEqual(10);
      expect(n.frames).toBeGreaterThan(20);
    }
  });

  it('even though the fundamental is weaker than the 2nd harmonic (spike 1)', () => {
    const a = analysed('amp-clean--amp.wav');
    const at = Math.round((a.onsets[1]!.timeS + 0.2) * a.sampleRate);
    const frame = a.samples.subarray(at, at + 4096);
    const f0 = midiToHz(E2);
    expect(goertzelDb(frame, a.sampleRate, 2 * f0)).toBeGreaterThan(
      goertzelDb(frame, a.sampleRate, f0),
    );
  });

  it('is not reverb-heavy: after a palm stop the level stays put', () => {
    const a = analysed('amp-clean--amp.wav');
    expect(a.tails.length).toBeGreaterThanOrEqual(2);
    expect(a.reverb).toBe('ok');
  });
});

describe('amp, reverb preset', () => {
  it('is detected as reverb-heavy, unlike the clean preset', () => {
    const reverb = analysed('amp-reverb--amp.wav');
    const clean = analysed('amp-clean--amp.wav');
    expect(reverb.tails.length).toBeGreaterThanOrEqual(2);
    expect(reverb.reverb).toBe('heavy');
    const fade = (x: RecordingAnalysis) => x.tails.map((t) => t.fadeDb).sort((p, q) => p - q);
    // Every reverb stop keeps fading more than the median clean stop.
    const cleanMedian = fade(clean)[Math.floor(clean.tails.length / 2)]!;
    for (const f of fade(reverb)) expect(f).toBeGreaterThan(cleanMedian);
    expect(Math.min(...fade(reverb))).toBeGreaterThanOrEqual(REVERB_FADE_DB);
  });

  it('is 14 dB louder than the clean preset (the preset changes the USB level)', () => {
    const diff = analysed('amp-reverb--amp.wav').peakDb - analysed('amp-clean--amp.wav').peakDb;
    expect(diff).toBeGreaterThan(12);
    expect(diff).toBeLessThan(16);
  });

  it('gives exactly its three notes once faint touches are left out', () => {
    const a = analysed('amp-reverb--amp.wav');
    // The palm stops and their echoes give no onsets. The take starts on the decaying tail
    // of earlier playing, so the noise floor starts conservatively low and three faint
    // touches before the first note (30 dB and more below the notes) give onsets; the level
    // checks leave them out.
    const strums = dropFaint(a.onsets, (o) => o.peakDb).map((o) => o.timeS);
    expect(strums).toHaveLength(3);
    [1.24, 4.56, 7.68].forEach((t, i) => expect(Math.abs(strums[i]! - t)).toBeLessThan(0.02));
    for (const o of a.onsets.filter((x) => x.timeS < 1.2)) expect(o.peakDb).toBeLessThan(-27 - 30);
    expect(a.onsets.filter((x) => x.timeS > 1.2)).toHaveLength(3);
  });

  it('still names the notes E2', () => {
    const a = analysed('amp-reverb--amp.wav');
    const real = a.notes.filter((n) => n.frames > 20);
    expect(real).toHaveLength(3);
    for (const n of real) expect(n.midi).toBe(E2);
  });
});

describe('mic, guitar (webcam mic: the weak-fundamental case)', () => {
  // This take was played on the thinnest string (E4, 330 Hz): spike 1's string mix-up.
  it('hears a fundamental far weaker than its harmonics', () => {
    const a = analysed('mic-guitar--mic.wav');
    const note = a.onsets.find((o) => o.timeS > 3 && o.timeS < 4.5)!;
    const at = Math.round((note.timeS + 0.3) * a.sampleRate);
    const frame = a.samples.subarray(at, at + 4096);
    const f0 = midiToHz(E4);
    const harmonics = [2, 3, 4].map((h) => goertzelDb(frame, a.sampleRate, h * f0));
    expect(Math.max(...harmonics) - goertzelDb(frame, a.sampleRate, f0)).toBeGreaterThan(10);
  });

  it('still names the note E4, never a harmonic, and stays unsure rather than guessing', () => {
    const a = analysed('mic-guitar--mic.wav');
    expect(a.pitches.length).toBeGreaterThan(10);
    // Every pitch that passed the clarity gate is E4: no E5, B5 or E6 from the harmonics,
    // and no octave-check mistake down to E3.
    for (const p of a.pitches) expect(p.reading.midi).toBe(E4);
    const named = a.notes.filter((n) => n.midi !== null);
    expect(named.length).toBeGreaterThanOrEqual(1);
    for (const n of named) expect(Math.abs(n.cents!)).toBeLessThan(35);
    // The two plucks, and no onset for the noises in between.
    expect(a.onsets.map((o) => Math.round(o.timeS * 10) / 10)).toEqual([3.7, 8.6]);
    // Mic clarity often sits below 0.9: many frames give no pitch (unsure, not wrong).
    const frames = a.notes.reduce((n, x) => n + x.frames, 0);
    expect(frames).toBeLessThan(2 * 38);
  });

  it('has a much higher noise floor than the USB input', () => {
    const mic = analysed('mic-silence--mic.wav');
    expect(mic.floorDb).toBeGreaterThan(-75);
    expect(mic.onsets).toEqual([]);
  });
});

/** 1 ms level envelope in dB above the recording's own floor, 0 below it (as in spike 1). */
function envelope(x: Float32Array, sr: number): Float64Array {
  const h = sr / 1000;
  const e = new Float64Array(Math.floor(x.length / h));
  for (let j = 0; j < e.length; j++) {
    let m = 0;
    for (let i = j * h; i < (j + 1) * h; i++) m = Math.max(m, Math.abs(x[i]!));
    e[j] = 20 * Math.log10(m + 1e-12);
  }
  const floor = [...e].sort((p, q) => p - q)[Math.floor(e.length * 0.2)]!;
  return e.map((v) => Math.max(0, v - floor - 10));
}

describe('amp and mic together', () => {
  it('hears the mic about 47 ms after the amp', () => {
    // As spike 1 measured it: the lag that best lines up the two level envelopes.
    const amp = analysed('both-plucks--amp.wav');
    const mic = analysed('both-plucks--mic.wav');
    const ea = envelope(amp.samples, amp.sampleRate);
    const em = envelope(mic.samples, mic.sampleRate);
    let best = 0;
    let bestLag = 0;
    for (let lag = -50; lag <= 150; lag++) {
      let s = 0;
      for (let i = 0; i < ea.length; i++) s += ea[i]! * (em[i + lag] ?? 0);
      if (s > best) {
        best = s;
        bestLag = lag;
      }
    }
    expect(bestLag).toBeGreaterThanOrEqual(44);
    expect(bestLag).toBeLessThanOrEqual(50);
  });

  it('finds every amp pluck on the mic too, later', () => {
    // Onset by onset the gap varies (49, 78, 59 ms): the mic hears the guitar's own sound
    // faintly before the amp's speaker, and which arrival marks the onset varies. Setup's
    // calibration measures each input's average delay, so this spread shows as jitter.
    const amp = analysed('both-plucks--amp.wav').onsets.map((o) => o.timeS);
    const mic = analysed('both-plucks--mic.wav').onsets.map((o) => o.timeS);
    expect(amp).toHaveLength(3);
    expect(mic).toHaveLength(3);
    // The gaps seen: 49, 78 and 59 ms.
    const gaps = amp.map((t, i) => (mic[i]! - t) * 1000);
    [49, 78, 59].forEach((g, i) => expect(Math.abs(gaps[i]! - g)).toBeLessThan(5));
  });
});
