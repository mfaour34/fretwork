// Re-runs the analysis on saved runs (JSON + WAVs in recordings/). Usage: node test/reanalyse.mjs [run-id ...]
// With no arguments, every saved run is analysed.
import { readFileSync, readdirSync } from 'node:fs';
import { analyseRun, verdicts } from '../public/analysis.js';

const dir = new URL('../recordings/', import.meta.url);
function readWav(name) {
  const b = readFileSync(new URL(name, dir));
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24);
  let o = 12;
  while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 4 / ch, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(o + 8 + i * ch * 4);
  return { x, sr };
}
const ids = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
for (const id of ids) {
  const rep = JSON.parse(readFileSync(new URL(id + '.json', dir), 'utf8'));
  const run = { ...rep.run, inputs: rep.run.inputs.map((i) => { const { x, sr } = readWav(i.file); return { ...i, samples: x, sr }; }) };
  const r = analyseRun(run);
  console.log(`\n${id} · ${rep.title} · ${rep.savedAt}`);
  for (const [c, t] of verdicts(r, rep.kind)) console.log(`  [${c}] ${t}`);
  for (const [role, s] of Object.entries(r.inputs)) {
    console.log(`  ${role}: floor ${s.floorDb.toFixed(1)} dB, ${s.onsets} onsets, ${s.extra} extra, listen-bar sounds ${s.heardDuringListen}, halves ${s.firstHalfMeanMs.toFixed(1)} / ${s.secondHalfMeanMs.toFixed(1)} ms`);
  }
  if (r.alphaTabFit) console.log('  alphaTab fit', JSON.stringify(r.alphaTabFit));
}
