// Checks the spike 3 analysis on synthetic signals with known timing (no browser, no audio hardware).
// Usage: node test/analysis.test.mjs
import * as alphaTab from '@coderline/alphatab';
import { texForClicks, detectOnsets, analyseRun, verdicts } from '../public/analysis.js';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failed++; };
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// 1. The click song parses and gives one metronome event per beat.
{
  const bars = 42, bpm = 80;
  const s = new alphaTab.Settings();
  const imp = new alphaTab.importer.AlphaTexImporter();
  imp.initFromString(texForClicks(bpm, bars), s);
  const score = imp.readScore();
  const midi = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, s, new alphaTab.midi.AlphaSynthMidiFileHandler(midi)).generate();
  const evs = midi.events ?? midi.tracks.flatMap((t) => t.events);
  const met = evs.filter((e) => e.constructor.name === 'AlphaTabMetronomeEvent');
  const notes = evs.filter((e) => e.constructor.name === 'NoteOnEvent');
  check('alphaTex click song: bars, tempo, metronome events, no notes', score.masterBars.length === bars && score.tempo === bpm && met.length === bars * 4 && notes.length === 0,
    `${score.masterBars.length} bars, ${score.tempo} bpm, ${met.length} metronome events, ${notes.length} notes`);
}

const sr = 48000;
function render(secs, events, { noiseDb = -60, kind = 'click' } = {}) {
  const x = new Float32Array(Math.round(secs * sr));
  const nAmp = 10 ** (noiseDb / 20);
  for (let i = 0; i < x.length; i++) x[i] = (rnd() * 2 - 1) * nAmp;
  for (const { at, amp = 0.3 } of events) {
    const s0 = Math.round(at * sr);
    const len = Math.round((kind === 'click' ? 0.03 : 0.6) * sr);
    for (let i = 0; i < len && s0 + i < x.length; i++) {
      if (s0 + i < 0) continue;
      const t = i / sr;
      const attack = Math.min(1, t / 0.0005);
      x[s0 + i] += kind === 'click'
        ? amp * attack * Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * 2000 * t)
        : amp * attack * Math.exp(-t / 0.08) * (0.4 * Math.sin(2 * Math.PI * 82.4 * t) + Math.sin(2 * Math.PI * 164.8 * t) + 0.6 * Math.sin(2 * Math.PI * 247 * t) + 0.3 * (rnd() * 2 - 1) * Math.exp(-t / 0.01));
    }
  }
  return x;
}

// 2. Onset detector finds sharp clicks to within a millisecond.
{
  const at = [0.5, 1.25, 2.0, 2.75];
  const x = render(3.2, at.map((t) => ({ at: t })));
  const { onsets } = detectOnsets(x, sr);
  const err = onsets.map((o, i) => Math.abs(o.t - at[i]) * 1000);
  check('detector: clicks found with < 1 ms error', onsets.length === 4 && Math.max(...err) < 1, `${onsets.length} found, max error ${Math.max(...err).toFixed(2)} ms`);
}

// 3. Loopback with our own metronome: 80 ms latency, 1 ms jitter.
{
  const bpm = 80, beat = 60 / bpm, n = 40, firstFrame = 123456, start = firstFrame / sr;
  const clicks = Array.from({ length: n }, (_, k) => start + 0.4 + k * beat);
  const lat = 0.080;
  const x = render(0.4 + n * beat + 0.5, clicks.map((c) => ({ at: c - start + lat + gauss() * 0.001 })));
  const r = analyseRun({ mode: 'own', bpm, nBeats: n, listenBeats: 0, ctxClicks: clicks, inputs: [{ role: 'mic', samples: x, sr, firstFrame }] });
  const o = r.inputs.mic.offsets;
  check('own-metronome loopback: latency and spread recovered', r.inputs.mic.matched === n && Math.abs(o.mean - 80) < 1 && o.sd < 1.5, `${r.inputs.mic.matched}/${n}, mean ${o.mean.toFixed(2)} ms, SD ${o.sd.toFixed(2)} ms`);
}

// 4. alphaTab mode: position reports every 10 ms arrive 0-8 ms late; alphaTab's clock runs 50 ppm fast.
{
  const bpm = 80, beat = 60 / bpm, n = 40, firstFrame = 0, songStartCtx = 0.7, ppm = 50e-6, outLat = 0.030;
  const ctxOfSong = (songS) => songStartCtx + songS * (1 + ppm);
  const positions = [];
  for (let song = 0; song < n * beat * 1000; song += 10) positions.push({ song, ctx: ctxOfSong(song / 1000) + rnd() * 0.008 });
  const clicksTrue = Array.from({ length: n }, (_, k) => ctxOfSong(k * beat) + outLat);
  const x = render(songStartCtx + n * beat + 0.5, clicksTrue.map((c) => ({ at: c + gauss() * 0.001 })));
  const r = analyseRun({ mode: 'alphatab', bpm, nBeats: n, listenBeats: 0, positions, inputs: [{ role: 'mic', samples: x, sr, firstFrame }] });
  const o = r.inputs.mic.offsets, f = r.alphaTabFit;
  // The fit absorbs the average report delay (4 ms), so the measured delay is about 30 - 4 = 26 ms.
  check('alphaTab mode: fit, drift and spread', r.inputs.mic.matched === n && Math.abs(o.mean - 26) < 1.5 && o.sd < 1.5 && Math.abs(f.alphaTabFastPpm + 50) < 30,
    `${r.inputs.mic.matched}/${n}, mean ${o.mean.toFixed(2)} ms, SD ${o.sd.toFixed(2)} ms, fit residual ${f.residualSdMs.toFixed(2)} ms, alphaTab fast by ${f.alphaTabFastPpm.toFixed(0)} ppm`);
}

// 5. Play-along: 8 listen beats, then plucks with 15 ms human jitter, 20 ms late on average.
//    The amp hears them directly; the mic 47 ms later with more noise. Mic minus amp should cancel the human part.
{
  const bpm = 80, beat = 60 / bpm, listen = 8, n = 8 + 60, firstFrame = 4800, start = firstFrame / sr;
  const clicks = Array.from({ length: n }, (_, k) => start + 0.5 + k * beat);
  const plucks = clicks.slice(listen).map((c) => c + 0.020 + gauss() * 0.015);
  plucks.splice(10, 2); // two missed beats
  const len = 0.5 + n * beat + 1;
  const amp = render(len, plucks.map((p) => ({ at: p - start, amp: 0.2 })), { noiseDb: -90, kind: 'pluck' });
  const mic = render(len, [...plucks.map((p) => ({ at: p - start + 0.047, amp: 0.05 })), ...clicks.slice(0, listen).map((c) => ({ at: c - start + 0.1, amp: 0.05 }))], { noiseDb: -55, kind: 'pluck' });
  const r = analyseRun({ mode: 'own', bpm, nBeats: n, listenBeats: listen, ctxClicks: clicks, inputs: [{ role: 'amp', samples: amp, sr, firstFrame }, { role: 'mic', samples: mic, sr, firstFrame }] });
  const a = r.inputs.amp, m = r.inputs.mic, d = r.micMinusAmp;
  check('play-along: amp plucks matched, human spread visible', a.matched === 58 && Math.abs(a.offsets.mean - 20) < 6 && a.offsets.sd > 10 && a.offsets.sd < 20, `${a.matched}/${a.expected}, mean ${a.offsets.mean.toFixed(1)}, SD ${a.offsets.sd.toFixed(1)} ms`);
  check('play-along: mic minus amp cancels the human jitter', d.n >= 55 && Math.abs(d.mean - 47) < 2 && d.sd < 2, `n ${d.n}, mean ${d.mean.toFixed(2)}, SD ${d.sd.toFixed(2)} ms`);
  check('play-along: mic hearing the metronome is flagged', m.heardDuringListen >= 6 && a.heardDuringListen === 0, `mic ${m.heardDuringListen}, amp ${a.heardDuringListen}`);
  console.log(verdicts(r, 'play').map(([c, t]) => `      [${c}] ${t}`).join('\n'));
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
