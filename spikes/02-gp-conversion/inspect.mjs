import { readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';
for (const path of process.argv.slice(2)) {
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(readFileSync(path)), new alphaTab.Settings());
  console.log('==', path.split('/').pop());
  for (const t of score.tracks) {
    let notes = 0, beats = 0;
    for (const s of t.staves) for (const b of s.bars) for (const v of b.voices) for (const bt of v.beats) { beats++; notes += bt.notes.length; }
    const s0 = t.staves[0];
    console.log(`  #${t.index} ${t.name} program=${t.playbackInfo.program} percussion=${s0.isPercussion} strings=${s0.tuning.length} tab=${s0.showTablature} beats=${beats} notes=${notes}`);
  }
}
