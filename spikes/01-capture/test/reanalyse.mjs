// Re-runs the page's current analysis on saved recordings (left channel).
// Usage: node test/reanalyse.mjs mic-held--mic.wav [more.wav ...]
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const stub = new Proxy({}, { get: () => stub, set: () => true, apply: () => stub });
const { analyse } = new Function('document', 'navigator', 'performance', src + '\nreturn { analyse };')({ querySelector: () => stub }, {}, performance);
for (const f of process.argv.slice(2)) {
  const b = readFileSync(new URL('../recordings/' + f, import.meta.url));
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24);
  let o = 12; while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 4 / ch, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(o + 8 + i * ch * 4);
  const take = f.split('--')[0];
  const a = analyse([x], sr, take);
  delete a.env;
  console.log(f, JSON.stringify(a, null, 1));
}
