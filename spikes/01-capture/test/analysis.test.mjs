// Runs the page's analysis code on synthetic guitar signals (no browser, no audio hardware).
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const stub = new Proxy({}, { get: () => stub, set: () => true, apply: () => stub });
const fn = new Function('document', 'navigator', 'performance', src + '\nreturn { analyse, pluckOffset, encodeWav };');
const { analyse, pluckOffset, encodeWav } = fn({ querySelector: () => stub }, {}, performance);

const sr = 48000;
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
function signal(secs, notes, { reverbS = 0, gateAtS = null, f0 = 82.41 } = {}) {
  const x = new Float32Array(Math.round(secs * sr));
  for (let i = 0; i < x.length; i++) x[i] = rnd() * 0.0003; // noise floor about -70 dB
  for (const { at, ring } of notes) {
    const s0 = Math.round(at * sr);
    for (let i = 0; s0 + i < x.length; i++) {
      const t = i / sr;
      let amp = 0.5 * Math.exp(-t / 1.2);
      if (ring != null && t > ring) amp *= Math.exp(-(t - ring) / 0.015); // palm mute
      if (gateAtS != null && t > gateAtS) amp = 0;
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      x[s0 + i] += amp * v;
      if (reverbS && ring != null && t > ring) x[s0 + i] += 0.05 * Math.exp(-(t - ring) / reverbS) * rnd();
    }
  }
  return x;
}
const notes = [{ at: 0.5, ring: 1 }, { at: 4, ring: 1 }, { at: 7.5, ring: 1 }];
const clean = analyse([signal(12, notes)], sr, 'amp-clean');
const verb = analyse([signal(12, notes, { reverbS: 0.5 })], sr, 'amp-reverb');
const held = analyse([signal(8, [{ at: 0.5 }], { f0: 110 })], sr, 'mic-held');
const gated = analyse([signal(8, [{ at: 0.5 }], { f0: 110, gateAtS: 2 })], sr, 'mic-held');
const stereo = analyse([signal(2, [{ at: 0.5 }]), signal(2, [{ at: 0.5 }])], sr, 'x');

const show = (name, a) => console.log(name.padEnd(8), 'onsets', a.onsetsMs.join(','), '| notes', a.notes.map((n) => `${n.noteName} ring ${n.ringToNoiseMs}ms f0-vs-2nd ${n.fundamentalVs2ndDb}`).join(' ; '), '| floor', a.noiseFloorDb);
show('clean', clean); show('reverb', verb);
console.log('held   ', held.decay.verdict, JSON.stringify(held.decay));
console.log('gated  ', gated.decay.verdict, 'drop', gated.decay.biggestDropIn100msDb);
console.log('stereo ', JSON.stringify(stereo.stereo));
const amp = { role: 'amp', analysis: { startTime: 1.0, onsetsMs: [500, 1500, 2500, 3500] } };
const mic = { role: 'mic', analysis: { startTime: 1.0, onsetsMs: [512, 1511, 2513, 3512] } };
console.log('offset ', JSON.stringify(pluckOffset([amp, mic], sr)));
const wav = encodeWav([new Float32Array([0, 0.5, -0.5])], sr);
console.log('wav    ', wav.length, 'bytes, header', new TextDecoder().decode(wav.slice(0, 4)), new TextDecoder().decode(wav.slice(8, 12)));
