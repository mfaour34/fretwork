// Spike 2: Guitar Pro file -> list of expected events with times in ms.
// Usage (WSL): node convert.mjs <file> [<file> ...]
// Writes out/<name>.events.json and prints a summary per file.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import * as alphaTab from '@coderline/alphatab';

const { importer, midi, Settings } = alphaTab;

// ---- tempo map helpers -------------------------------------------------
// points: [{ tick, bpm }] sorted by tick. Returns tick -> ms.
function makeTickToMs(points, division) {
  const pts = [...points].sort((a, b) => a.tick - b.tick);
  if (pts.length === 0 || pts[0].tick > 0) pts.unshift({ tick: 0, bpm: 120 });
  // precompute ms at each tempo point
  const acc = [];
  let ms = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) ms += ((pts[i].tick - pts[i - 1].tick) / division) * (60000 / pts[i - 1].bpm);
    acc.push(ms);
  }
  return (tick) => {
    let i = pts.length - 1;
    while (i > 0 && pts[i].tick > tick) i--;
    return acc[i] + ((tick - pts[i].tick) / division) * (60000 / pts[i].bpm);
  };
}

// Our method: tempo map built only from the tick lookup (what the app will use).
function tempoFromLookup(lookup) {
  const pts = [];
  for (const mb of lookup.masterBars) {
    for (const tc of mb.tempoChanges) pts.push({ tick: tc.tick, bpm: tc.tempo });
  }
  // de-duplicate identical consecutive points
  return pts.filter((p, i) => i === 0 || p.tick !== pts[i - 1].tick || p.bpm !== pts[i - 1].bpm);
}

// Reference: tempo events in the generated MIDI file, which alphaTab's player follows.
function tempoFromMidi(midiFile) {
  return midiFile.events
    .filter((e) => e instanceof midi.TempoChangeEvent)
    .map((e) => ({ tick: e.tick, bpm: e.beatsPerMinute }));
}

// ---- conversion --------------------------------------------------------
function noteCount(track) {
  let n = 0;
  for (const s of track.staves) for (const b of s.bars) for (const v of b.voices) for (const bt of v.beats) n += bt.notes.length;
  return n;
}

function pickTrack(score) {
  // Prefer a guitar (GM programs 24-31) shown as tab, 6 strings, not drums, with notes.
  const isGuitarish = (t) => {
    const s = t.staves[0];
    return !s.isPercussion && s.showTablature && s.tuning.length === 6;
  };
  const byProgram = score.tracks.filter((t) => isGuitarish(t) && t.playbackInfo.program >= 24 && t.playbackInfo.program <= 31 && noteCount(t) > 0);
  const anyTab = score.tracks.filter((t) => isGuitarish(t) && noteCount(t) > 0);
  return byProgram[0] ?? anyTab[0] ?? score.tracks[0];
}

function convert(path) {
  const settings = new Settings();
  const bytes = new Uint8Array(readFileSync(path));
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);

  const midiFile = new midi.MidiFile();
  const handler = new midi.AlphaSynthMidiFileHandler(midiFile);
  const gen = new midi.MidiFileGenerator(score, settings, handler);
  gen.generate();
  const lookup = gen.tickLookup;
  const division = midiFile.division;

  const ourMs = makeTickToMs(tempoFromLookup(lookup), division);
  const refMs = makeTickToMs(tempoFromMidi(midiFile), division);

  const track = pickTrack(score);
  const staff = track.staves.find((s) => s.tuning && s.tuning.length > 0) ?? track.staves[0];

  const passCount = new Map();
  const barSeq = [];
  const events = [];
  let maxBarDiff = 0;
  const seen = new Set();

  for (const mb of lookup.masterBars) {
    const barIndex = mb.masterBar.index;
    const pass = (passCount.get(barIndex) ?? 0) + 1;
    passCount.set(barIndex, pass);
    barSeq.push(barIndex + 1);
    maxBarDiff = Math.max(maxBarDiff, Math.abs(ourMs(mb.start) - refMs(mb.start)));

    // Beat slices are relative to the start of this pass of the bar; mb.start is absolute.
    const barLength = mb.end - mb.start;
    for (let bl = mb.firstBeat; bl; bl = bl === mb.lastBeat ? null : bl.nextBeat) {
      if (bl.start >= barLength) break;
      for (const item of bl.highlightedBeats) {
        const beat = item.beat;
        if (beat.voice.bar.staff.track.index !== track.index) continue;
        // A long beat appears in several slices; item.playbackStart is where the beat
        // starts within this bar pass.
        const key = beat.id + '#' + mb.start;
        if (seen.has(key) || beat.isRest || beat.notes.length === 0) continue;
        seen.add(key);
        const startTick = mb.start + item.playbackStart;
        const endTick = startTick + beat.playbackDuration;
        events.push({
          tick: startTick,
          timeMs: round(ourMs(startTick)),
          durationMs: round(ourMs(endTick) - ourMs(startTick)),
          kind: beat.notes.length > 1 ? 'chord' : 'note',
          bar: barIndex + 1,
          pass,
          notes: beat.notes.map((n) => ({
            string: n.string - 1, // 0 = lowest string
            fret: n.fret,
            midi: n.realValue,
            attack: !(n.isTieDestination || n.isHammerPullDestination || isLegatoSlideDest(n) || n.isSlurDestination),
            scorePitch: !n.isDead,
            flags: flagsOf(n)
          }))
        });
      }
    }
  }
  events.sort((a, b) => a.timeMs - b.timeMs);

  // Cross-check: every note we expect with a new attack should match a NoteOn that
  // alphaTab's MIDI generator emitted for the same track, tick and pitch.
  const trackOns = midiFile.events.filter((e) => e instanceof midi.NoteOnEvent && e.track === track.index);
  const noteOns = new Set(trackOns.map((e) => e.tick + ':' + e.noteKey));
  let attacks = 0, matched = 0, near = 0, maxNearMs = 0;
  const nearFlags = {};
  const unmatched = [];
  for (const e of events) {
    for (const n of e.notes) {
      if (!n.attack) continue; // ties, legato slides etc. produce no new NoteOn
      attacks++;
      if (noteOns.has(e.tick + ':' + n.midi)) { matched++; continue; }
      // Same pitch within 1/8 beat: strums (brush strokes) and similar spread the NoteOns.
      const cand = trackOns.filter((o) => o.noteKey === n.midi && Math.abs(o.tick - e.tick) <= division / 8);
      if (cand.length) {
        near++;
        for (const fl of n.flags.length ? n.flags : ['none']) nearFlags[fl] = (nearFlags[fl] ?? 0) + 1;
        const d = Math.min(...cand.map((o) => Math.abs(ourMs(o.tick) - ourMs(e.tick))));
        maxNearMs = Math.max(maxNearMs, d);
        continue;
      }
      if (unmatched.length < 5) unmatched.push(`bar ${e.bar} tick ${e.tick} midi ${n.midi} [${n.flags.join(',')}]`);
    }
  }

  const tuningMidi = [...staff.tuning].reverse(); // alphaTab lists high to low; make it low to high
  return {
    file: basename(path),
    title: score.title || '(no title)',
    tracks: score.tracks.map((t) => t.name),
    track: track.name,
    tuning: tuningMidi.map(midiName),
    tuningName: staff.tuningName || '',
    capo: staff.capo,
    transposition: staff.transpositionPitch,
    writtenBars: score.masterBars.length,
    playedBars: lookup.masterBars.length,
    barSequence: barSeq,
    tempoPoints: tempoFromLookup(lookup),
    maxBarStartDiffMs: round(maxBarDiff),
    lengthMs: round(ourMs(lookup.masterBars.at(-1)?.end ?? 0)),
    midiCheck: { attacks, matched, near, nearFlags, maxNearMs: round(maxNearMs), unmatched },
    events
  };
}

// SlideOutType.Legato = 2: the target note is reached by sliding, not picked again.
const isLegatoSlideDest = (n) => !!(n.slideOrigin && n.slideOrigin.slideOutType === 2);

function flagsOf(n) {
  const f = [];
  if (isLegatoSlideDest(n)) f.push('legato-slide-dest');
  if (n.isSlurDestination) f.push('slur-dest');
  if (n.beat.graceType) f.push('grace');
  if (n.beat.brushType) f.push('strum-' + (n.beat.brushType % 2 ? 'up' : 'down'));
  if (n.beat.pickStroke) f.push('pick-stroke');
  if (n.isTieDestination) f.push('tie');
  if (n.isHammerPullDestination) f.push('hammer/pull');
  if (n.isDead) f.push('dead');
  if (n.isPalmMute) f.push('palm-mute');
  if (n.isLetRing) f.push('let-ring');
  if (n.hasBend) f.push('bend');
  if (n.harmonicType) f.push('harmonic');
  if (n.slideInType || n.slideOutType) f.push('slide');
  if (n.isGhost) f.push('ghost');
  return f;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midiName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
const round = (x) => Math.round(x * 10) / 10;

// ---- main ----------------------------------------------------------------
mkdirSync('out', { recursive: true });
for (const path of process.argv.slice(2)) {
  try {
    const r = convert(path);
    writeFileSync(`out/${r.file}.events.json`, JSON.stringify(r, null, 2));
    const flagCounts = {};
    for (const e of r.events) for (const n of e.notes) for (const f of n.flags) flagCounts[f] = (flagCounts[f] ?? 0) + 1;
    console.log(
      [
        `== ${r.file}  "${r.title}"`,
        `   tracks: ${r.tracks.join(' | ')}  -> using "${r.track}"`,
        `   tuning: ${r.tuning.join(' ')} ${r.tuningName ? '(' + r.tuningName + ')' : ''}  capo: ${r.capo}  transposition: ${r.transposition}`,
        `   bars written ${r.writtenBars}, played ${r.playedBars}: ${r.barSequence.join(' ')}`,
        `   tempo points: ${r.tempoPoints.map((p) => p.bpm + '@' + p.tick).join(', ')}`,
        `   length ${(r.lengthMs / 1000).toFixed(2)} s, ${r.events.length} events, flags ${JSON.stringify(flagCounts)}`,
        `   max bar-start difference vs MIDI tempo map: ${r.maxBarStartDiffMs} ms`,
        `   notes matching alphaTab NoteOn (tick+pitch): exact ${r.midiCheck.matched}, within ${r.midiCheck.maxNearMs} ms ${r.midiCheck.near}, of ${r.midiCheck.attacks}` + (r.midiCheck.near ? `  near-match flags ${JSON.stringify(r.midiCheck.nearFlags)}` : "") +
          (r.midiCheck.unmatched.length ? `  e.g. ${r.midiCheck.unmatched.join('; ')}` : '')
      ].join('\n')
    );
  } catch (err) {
    console.log(`== ${basename(path)}  FAILED: ${err && err.message}`);
  }
}
