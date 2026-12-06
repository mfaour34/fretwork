import { readFileSync } from 'node:fs';
import * as a from '@coderline/alphatab';
const s = new a.Settings();
const imp = new a.importer.AlphaTexImporter();
imp.initFromString(readFileSync(process.argv[2], 'utf8'), s);
const score = imp.readScore();
const st = score.tracks[0].staves[0];
console.log('tuning', st.tuning, 'capo', st.capo);
for (const b of st.bars) for (const bt of b.voices[0].beats) console.log(bt.notes.map(n => `str${n.string} fret${n.fret} -> midi ${n.realValue}`).join(' | '));
