// Offline look at the recorded takes: level over time, spectral peaks of the loudest moment,
// and the amp/mic offset by cross-correlating envelopes. Usage: node test/inspect-wavs.mjs
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../recordings/', import.meta.url);

function readWav(path) {
  const b = readFileSync(path);
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24);
  let o = 12;
  while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 4 / ch;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(o + 8 + i * ch * 4); // left channel
  return { x, sr };
}

const db = (v) => 20 * Math.log10(v + 1e-12);
function env(x, sr, hopS) {
  const h = Math.round(hopS * sr), out = [];
  for (let s = 0; s + h <= x.length; s += h) { let m = 0; for (let i = s; i < s + h; i++) m = Math.max(m, Math.abs(x[i])); out.push(db(m)); }
  return out;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k);
      const tr = re[i + k + len / 2] * c - im[i + k + len / 2] * s, ti = re[i + k + len / 2] * s + im[i + k + len / 2] * c;
      re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti; re[i + k] += tr; im[i + k] += ti;
    }
  }
}

function peaks(x, sr, start) {
  const N = 16384, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N && start + i < x.length; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  fft(re, im);
  const mag = []; for (let k = 0; k < N / 2; k++) mag.push(db(Math.hypot(re[k], im[k])));
  const out = [];
  for (let k = 3; k < N / 2 - 1; k++) {
    const f = (k * sr) / N; if (f < 50 || f > 2000) continue;
    if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) out.push({ f, m: mag[k] });
  }
  out.sort((a, b) => b.m - a.m);
  const top = out[0]?.m ?? 0;
  return out.slice(0, 6).map((p) => `${p.f.toFixed(0)}Hz(${(p.m - top).toFixed(0)})`).join(' ');
}

const files = readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
for (const f of files) {
  const { x, sr } = readWav(new URL(f, dir));
  const e = env(x, sr, 0.25);
  let pk = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[pk])) pk = i;
  console.log(`\n${f}  peak ${db(Math.abs(x[pk])).toFixed(1)} dB at ${(pk / sr).toFixed(2)} s`);
  console.log('  level every 0.25 s:', e.map((v) => Math.round(v)).join(' '));
  console.log('  spectrum 0.2 s after peak:', peaks(x, sr, pk + Math.round(0.2 * sr)));
}

// amp vs mic offset: cross-correlate 1 ms envelopes of the "both" take
const a = readWav(new URL('both-plucks--amp.wav', dir)), m = readWav(new URL('both-plucks--mic.wav', dir));
const ea = env(a.x, a.sr, 0.001), em = env(m.x, m.sr, 0.001);
const norm = (e) => { const fl = [...e].sort((p, q) => p - q)[Math.floor(e.length * 0.2)]; return e.map((v) => Math.max(0, v - fl - 10)); };
const na = norm(ea), nm = norm(em);
let best = 0, bestLag = 0;
for (let lag = -50; lag <= 300; lag++) {
  let s = 0; for (let i = 0; i < na.length; i++) { const j = i + lag; if (j >= 0 && j < nm.length) s += na[i] * nm[j]; }
  if (s > best) { best = s; bestLag = lag; }
}
console.log(`\nboth-plucks: mic envelope best matches the amp envelope ${bestLag} ms later`);
