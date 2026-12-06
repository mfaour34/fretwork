// Palm-stop tails: for each note, find the sharpest drop (the palm stop) and show the 20 ms level
// for 1.5 s after it. A dry signal falls to the floor within ~0.1 s; reverb leaves a slowly fading tail.
// Usage: node test/stop-tails.mjs amp-clean--amp.wav amp-reverb--amp.wav
import { readFileSync } from 'node:fs';
const dir = new URL('../recordings/', import.meta.url);
const db = (v) => 20 * Math.log10(v + 1e-12);
function readWav(name) {
  const b = readFileSync(new URL(name, dir)); const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24);
  let o = 12; while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 4 / ch, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(o + 8 + i * ch * 4);
  return { x, sr };
}
for (const f of process.argv.slice(2)) {
  const { x, sr } = readWav(f), h = Math.round(0.02 * sr), e = [];
  for (let s = 0; s + h <= x.length; s += h) { let q = 0; for (let i = s; i < s + h; i++) q += x[i] * x[i]; e.push(db(Math.sqrt(q / h))); }
  const floor = [...e].sort((a, b) => a - b)[Math.floor(e.length * 0.05)];
  console.log(`\n${f}: floor (5th pct, 20 ms RMS) ${floor.toFixed(1)} dB`);
  // stops: drops of >12 dB within 100 ms from a level > floor+20, at least 1 s apart
  let last = -1e9;
  for (let i = 0; i + 5 < e.length; i++) {
    if (e[i] > floor + 20 && e[i] - e[i + 5] > 12 && i - last > 50) {
      last = i;
      const t = e.slice(i, i + 76).map((v) => Math.round(v));
      const reach = t.findIndex((v) => v <= floor + 6);
      console.log(`  stop at ${(i * 0.02).toFixed(2)} s from ${t[0]} dB → floor+6 after ${reach < 0 ? '>1.5' : (reach * 0.02).toFixed(2)} s`);
      console.log('   20 ms steps:', t.join(' '));
    }
  }
}
