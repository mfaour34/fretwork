// Guitar Pro / alphaTex → ConvertedSong: the expected events the app listens for, with
// times in ms on the unrolled song. Built on the rules proven in spike 2
// (spikes/02-gp-conversion/RESULTS.md):
//
//  1. Walk alphaTab's tickLookup.masterBars: one entry per bar per pass, in playing order,
//     so repeats, alternate endings, D.S./D.C./coda/fine come out unrolled.
//  2. Beat times inside a bar are relative to that pass: tick = masterBar.start +
//     item.playbackStart. Pickup bars, swing/triplet feel and grace notes (before or on the
//     beat) are already in alphaTab's playback ticks, so they need no rule of their own.
//  3. Tempo changes are sorted by tick before building the tick → ms map.
//  4. String: note.string 1 is the lowest string, so the app's index is string - 1.
//  5. Pitch: fret + the string's tuning + capo (Note.stringTuning includes the capo);
//     `fret` stays as written, relative to the capo.
//  6. No new pick for ties, hammer-ons, pull-offs, legato-slide and slur destinations:
//     attack false, pitch still scored.
//  7. Strummed (brush) chords: the time is the beat start; alphaTab spreads the strings.
//
// Song-specific rules added in M4 (each has a test in convert.test.ts):
//  - Bends and pre-bends: score the TARGET pitch, the highest point of the bend (bend
//    values are in quarter tones: value / 2 semitones). A bend that ends between two
//    notes (an odd number of quarter tones) has scorePitch false. A tied or continued note
//    after a bend keeps the bent pitch. Whammy bar dips are not followed (gap).
//  - Harmonics: natural harmonics at frets 12, 7, 5, 19 and 24 sound a clear, known pitch,
//    which is scored. Other natural harmonics and all artificial, pinch, tap, semi and
//    feedback harmonics are unreliable to hear and to write: scorePitch false.
//  - Dead (x) notes: no pitch. A beat of only dead notes is kept with scorePitch false (a
//    muted strum still makes a sound to time); dead notes in a beat with real notes are left
//    out of `notes` and flagged with `dead`.
//  - Palm mutes and ghost notes: kept, flagged (`palmMute`, noteFlags.ghost) for lenient
//    scoring. Let ring: flagged (`letRing`); the duration stays as written.
//  - Grace notes: kept in the full part at alphaTab's playback time, flagged `grace`.
//  - Notes of several voices that start together become one event.
//  - Chord name per bar: the file's chord symbols (carried forward until the next one,
//    taken from another track when the chosen one has none), else guessed from the
//    bar's notes (chord-names.ts).
//  - Section markers name the bars ("Verse"); credits such as "Tab by …" are ignored.

import * as alphaTab from '@coderline/alphatab';
import type { StringIndex } from '../../../shared/model';
import { inferChord } from './chord-names';
import { applyDifficulty } from './transforms';
import { capoSentence, tuningSentence, uniformShift } from './tuning-text';
import type {
  ConvertOptions,
  ConvertedSong,
  NoteFlags,
  SongBar,
  SongEvent,
  TrackInfo,
} from './types';

export type Score = alphaTab.model.Score;
type Track = alphaTab.model.Track;
type Staff = alphaTab.model.Staff;
type Beat = alphaTab.model.Beat;
type Note = alphaTab.model.Note;

// ---- errors -------------------------------------------------------------------------

export type SongErrorCode = 'bad-file' | 'unsupported' | 'no-guitar' | 'no-notes';

/** One plain sentence per problem, for the Import screen. */
export const SONG_ERROR_MESSAGES: Record<SongErrorCode, string> = {
  'bad-file': "This file couldn't be read: it may be damaged, or not a Guitar Pro file.",
  unsupported:
    "This file couldn't be read: it may be from a Guitar Pro version the app doesn't know.",
  'no-guitar': 'This file has no guitar part the app can follow.',
  'no-notes': 'This part has no notes to play.',
};

export class SongError extends Error {
  readonly code: SongErrorCode;
  constructor(code: SongErrorCode) {
    super(SONG_ERROR_MESSAGES[code]);
    this.name = 'SongError';
    this.code = code;
  }
}

/** The sentence to show for any error thrown while loading or converting a song. */
export function songErrorMessage(error: unknown): string {
  return error instanceof SongError ? error.message : SONG_ERROR_MESSAGES['bad-file'];
}

// ---- loading ------------------------------------------------------------------------

function newSettings(): alphaTab.Settings {
  return new alphaTab.Settings();
}

/**
 * A quick look at the first bytes (as main/songs.ts does on import): GP3-GP5 start with a
 * length byte and "FICHIER GUITAR PRO", GPX (GP6) with "BCFS" or "BCFZ", .gp (GP7+) is a
 * zip ("PK"). alphaTab's other importers read some non-Guitar-Pro bytes as an empty score
 * (a file of zeros became one empty guitar track: "no guitar part"), so anything else is a
 * bad file.
 */
export function looksLikeGuitarPro(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 40));
  if (head.startsWith('PK\u0003\u0004')) return true;
  if (head.startsWith('BCFS') || head.startsWith('BCFZ')) return true;
  return head.includes('FICHIER GUITAR');
}

/** Parses a Guitar Pro file (gp3, gp4, gp5, gpx, gp). Throws SongError, never anything else. */
export function loadScore(bytes: Uint8Array): Score {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new SongError('bad-file');
  if (!looksLikeGuitarPro(bytes)) throw new SongError('bad-file');
  try {
    return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, newSettings());
  } catch (error) {
    if (error instanceof alphaTab.importer.UnsupportedFormatError) {
      // alphaTab says this when no importer accepts the bytes: a damaged file also lands here.
      const head = new TextDecoder('latin1').decode(bytes.subarray(0, 32));
      throw new SongError(/GUITAR PRO|^BCF|^PK/.test(head) ? 'unsupported' : 'bad-file');
    }
    throw new SongError('bad-file');
  }
}

/** Parses alphaTex (our bundled lessons and test fixtures). */
export function loadTex(tex: string): Score {
  try {
    const importer = new alphaTab.importer.AlphaTexImporter();
    importer.initFromString(tex, newSettings());
    return importer.readScore();
  } catch {
    throw new SongError('bad-file');
  }
}

// ---- tracks -------------------------------------------------------------------------

/** The staff that holds the frets: the first one with a tuning. */
export function trackStaff(track: Track): Staff {
  return track.staves.find((s) => s.tuning.length > 0 && !s.isPercussion) ?? track.staves[0]!;
}

function isGuitarProgram(program: number): boolean {
  return program >= 24 && program <= 31;
}

interface TrackStats {
  notes: number;
  beats: number;
  chordBeats: number;
  bendsSlides: number;
}

function trackStats(staff: Staff): TrackStats {
  const stats: TrackStats = { notes: 0, beats: 0, chordBeats: 0, bendsSlides: 0 };
  for (const bar of staff.bars) {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        if (beat.isRest || beat.notes.length === 0) continue;
        stats.beats++;
        stats.notes += beat.notes.length;
        if (beat.notes.length >= 3) stats.chordBeats++;
        if (beat.notes.some((n) => n.hasBend || n.slideOutType !== 0 || n.slideInType !== 0))
          stats.bendsSlides++;
      }
    }
  }
  return stats;
}

function trackDetail(track: Track, staff: Staff, stats: TrackStats, playable: boolean): string {
  const program = track.playbackInfo.program;
  if (staff.isPercussion) return 'Drums · plays along';
  if (!playable) {
    if (stats.notes === 0) return 'No notes';
    if (program >= 32 && program <= 39) return 'Bass · plays along';
    return 'Plays along';
  }
  const share = stats.beats > 0 ? stats.chordBeats / stats.beats : 0;
  const kind =
    share >= 0.5 ? 'Mostly chords' : share >= 0.15 ? 'Chords and single notes' : 'Single notes';
  const fx =
    stats.beats > 0 && stats.bendsSlides / stats.beats >= 0.03 ? ' · bends and slides' : '';
  return kind + fx;
}

/** Every track of the file, for the part chooser. */
export function trackInfos(score: Score): TrackInfo[] {
  return score.tracks.map((track) => {
    const staff = trackStaff(track);
    const stats = trackStats(staff);
    const strings = staff.isPercussion ? 0 : staff.tuning.length;
    const isGuitar = !staff.isPercussion && isGuitarProgram(track.playbackInfo.program);
    const hasNotes = stats.notes > 0;
    const playable =
      !staff.isPercussion && strings === 6 && hasNotes && (isGuitar || staff.showTablature);
    return {
      index: track.index,
      name: track.name.trim() || `Track ${track.index + 1}`,
      isGuitar,
      hasNotes,
      strings,
      playable,
      detail: trackDetail(track, staff, stats, playable),
    };
  });
}

/**
 * The part to offer first: a 6-string guitar track (GM program 24-31) with notes, else
 * any playable 6-string track; -1 when there is none. Among guitars the first wins, unless
 * it is mostly single notes and a later guitar is mostly chords (easier for beginners).
 */
export function pickDefaultTrack(score: Score): number {
  const infos = trackInfos(score).filter((t) => t.playable);
  const guitars = infos.filter((t) => t.isGuitar);
  const pool = guitars.length > 0 ? guitars : infos;
  if (pool.length === 0) return -1;
  const first = pool[0]!;
  if (first.detail?.startsWith('Mostly chords')) return first.index;
  const chordy = pool.find((t) => t.detail?.startsWith('Mostly chords'));
  return (chordy ?? first).index;
}

// ---- tempo map ----------------------------------------------------------------------

interface TempoPoint {
  tick: number;
  bpm: number;
}

export class TempoMap {
  private readonly points: TempoPoint[];
  private readonly msAt: number[];
  constructor(
    points: TempoPoint[],
    private readonly division: number,
  ) {
    const pts = [...points].filter((p) => p.bpm > 0).sort((a, b) => a.tick - b.tick);
    if (pts.length === 0 || pts[0]!.tick > 0) pts.unshift({ tick: 0, bpm: pts[0]?.bpm ?? 120 });
    this.points = pts;
    this.msAt = [];
    let ms = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) ms += this.span(pts[i - 1]!, pts[i]!.tick);
      this.msAt.push(ms);
    }
  }
  private span(from: TempoPoint, tick: number): number {
    return ((tick - from.tick) / this.division) * (60000 / from.bpm);
  }
  private indexAt(tick: number): number {
    let i = this.points.length - 1;
    while (i > 0 && this.points[i]!.tick > tick) i--;
    return i;
  }
  ms(tick: number): number {
    const i = this.indexAt(tick);
    return this.msAt[i]! + this.span(this.points[i]!, tick);
  }
  bpmAt(tick: number): number {
    return this.points[this.indexAt(tick)]!.bpm;
  }
}

// ---- notes --------------------------------------------------------------------------

/** Natural harmonics whose sounding pitch is clear: the 12th, 7th, 5th, 19th and 24th fret. */
const RELIABLE_NATURAL_HARMONICS = new Set([12, 7, 5, 19, 24]);

const HARMONIC_NATURAL = 1;
const SLIDE_OUT_LEGATO = 2;

function lastBendValue(note: Note): number {
  const pts = note.bendPoints;
  return pts && pts.length > 0 ? pts[pts.length - 1]!.value : 0;
}

/** The bend (in quarter tones) whose top the note should sound at; 0 for no bend. */
function bendQuarterTones(note: Note): number {
  if (note.hasBend) return Math.max(...note.bendPoints!.map((p) => p.value));
  if (note.isContinuedBend && note.bendOrigin) return lastBendValue(note.bendOrigin);
  if (note.isTieDestination && note.tieOrigin) {
    const origin = note.tieOrigin;
    if (origin.hasBend) return lastBendValue(origin);
    if (origin.isContinuedBend && origin.bendOrigin) return lastBendValue(origin.bendOrigin);
  }
  return 0;
}

interface ConvertedNote {
  string: StringIndex;
  fret: number;
  midi: number;
  flags: NoteFlags;
  bendFrom?: number;
}

function convertNote(note: Note, strings: number): ConvertedNote | null {
  if (!Number.isFinite(note.fret) || !Number.isFinite(note.string)) return null;
  const s = note.string - 1;
  if (s < 0 || s >= Math.min(6, strings)) return null;
  const string = s as StringIndex;
  const fretted = note.fret + note.stringTuning;
  let midi = fretted;
  let scorePitch = !note.isDead;
  let bendFrom: number | undefined;

  const harmonic = note.harmonicType !== 0;
  if (harmonic) {
    const value = note.harmonicValue;
    const natural =
      note.harmonicType === HARMONIC_NATURAL &&
      Math.abs(value - Math.round(value)) < 0.01 &&
      RELIABLE_NATURAL_HARMONICS.has(Math.round(value));
    if (natural) midi = note.stringTuning + note.harmonicPitch;
    else scorePitch = false;
  }

  const bend = harmonic ? 0 : bendQuarterTones(note);
  if (bend > 0) {
    bendFrom = fretted;
    midi = fretted + Math.floor(bend / 2);
    if (bend % 2 !== 0) scorePitch = false;
  }

  const legatoSlide = note.slideOrigin?.slideOutType === SLIDE_OUT_LEGATO;
  const attack = !(
    note.isTieDestination ||
    note.isHammerPullDestination ||
    legatoSlide ||
    note.isSlurDestination
  );
  const flags: NoteFlags = { string, attack, scorePitch };
  if (note.isTieDestination) flags.tie = true;
  if (note.isHammerPullDestination) flags.hammerPull = true;
  if (legatoSlide || note.slideInType !== 0 || note.slideOutType !== 0) flags.slide = true;
  if (bend > 0) flags.bend = true;
  if (harmonic) flags.harmonic = true;
  if (note.isDead) flags.dead = true;
  if (note.isPalmMute) flags.palmMute = true;
  if (note.isLetRing) flags.letRing = true;
  if (note.isGhost) flags.ghost = true;
  return { string, fret: note.fret, midi, flags, bendFrom };
}

// ---- sections and key ---------------------------------------------------------------

const CREDIT = /\b(tab(bed)?|transcri\w*|made by|arranged by|arr\.|www\.|https?:|\.com)\b/i;

/** A section marker's name, or undefined for empty markers and credits. */
export function sectionName(
  section: alphaTab.model.Section | null | undefined,
): string | undefined {
  if (!section) return undefined;
  const text = (section.text || section.marker || '').trim().replace(/\s+/g, ' ');
  if (!text || text.length > 40 || CREDIT.test(text)) return undefined;
  return text;
}

const MAJOR_KEYS = [
  'Cb',
  'Gb',
  'Db',
  'Ab',
  'Eb',
  'Bb',
  'F',
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#',
];
const MINOR_KEYS = [
  'Ab',
  'Eb',
  'Bb',
  'F',
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#',
  'G#',
  'D#',
  'A#',
];

function keyName(score: Score): string | undefined {
  const mb = score.masterBars[0];
  if (!mb) return undefined;
  const ks = Number(mb.keySignature);
  const minor = Number(mb.keySignatureType) === 1;
  if (!Number.isInteger(ks) || ks < -7 || ks > 7 || (ks === 0 && !minor)) return undefined;
  return minor ? `${MINOR_KEYS[ks + 7]} minor` : `${MAJOR_KEYS[ks + 7]} major`;
}

const TRIPLET_FEEL: Record<number, SongBar['tripletFeel']> = {
  0: 'none',
  1: 'triplet-16th',
  2: 'triplet-8th',
  3: 'dotted-16th',
  4: 'dotted-8th',
};

// ---- conversion ---------------------------------------------------------------------

interface BeatSpan {
  beat: Beat;
  start: number;
  end: number;
}

interface ChordSymbol {
  barTick: number;
  name: string;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Converts one track of a score. Throws SongError('no-guitar') when the track (or, with no
 * trackIndex, every track) can't be followed on a 6-string guitar, and 'no-notes' when it
 * has nothing to play.
 */
export function convertScore(score: Score, opts: ConvertOptions = {}): ConvertedSong {
  const tracks = trackInfos(score);
  let trackIndex = opts.trackIndex ?? pickDefaultTrack(score);
  if (opts.trackIndex !== undefined && !tracks[trackIndex]) trackIndex = pickDefaultTrack(score);
  const info = tracks[trackIndex];
  if (!info || !info.playable) {
    throw new SongError(info && info.strings === 6 && !info.hasNotes ? 'no-notes' : 'no-guitar');
  }
  const track = score.tracks[trackIndex]!;
  const staff = trackStaff(track);

  const settings = newSettings();
  const midiFile = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile),
  );
  generator.generate();
  const lookup = generator.tickLookup;
  const tempoPoints: TempoPoint[] = [];
  for (const mb of lookup.masterBars)
    for (const tc of mb.tempoChanges) tempoPoints.push({ tick: tc.tick, bpm: tc.tempo });
  if (tempoPoints.length === 0) tempoPoints.push({ tick: 0, bpm: score.tempo || 120 });
  const tempo = new TempoMap(tempoPoints, midiFile.division);

  const bars: SongBar[] = [];
  const events: SongEvent[] = [];
  /** Chord symbols per track, per unrolled bar. */
  const symbols = new Map<number, Map<number, ChordSymbol[]>>();
  const passCount = new Map<number, number>();

  lookup.masterBars.forEach((mb, seq) => {
    const masterBar = mb.masterBar;
    const pass = (passCount.get(masterBar.index) ?? 0) + 1;
    passCount.set(masterBar.index, pass);
    const barTicks = mb.end - mb.start;
    const startMs = tempo.ms(mb.start);
    const section = sectionName(masterBar.section);
    const bar: SongBar = {
      index: masterBar.index,
      pass,
      seq,
      startMs: round1(startMs),
      durationMs: round1(tempo.ms(mb.end) - startMs),
      num: masterBar.timeSignatureNumerator,
      den: masterBar.timeSignatureDenominator,
      tempoBpm: tempo.bpmAt(mb.start),
      ticks: barTicks,
    };
    if (section) bar.section = section;
    if (masterBar.isAnacrusis) bar.pickup = true;
    if (masterBar.tripletFeel !== 0)
      bar.tripletFeel = TRIPLET_FEEL[masterBar.tripletFeel] ?? 'other';
    bars.push(bar);

    // Each beat of the chosen staff in this pass, with where it starts and ends.
    const spans = new Map<number, BeatSpan>();
    for (let bl = mb.firstBeat; bl; bl = bl === mb.lastBeat ? null : bl.nextBeat) {
      if (bl.start >= barTicks) break;
      for (const item of bl.highlightedBeats) {
        const beat = item.beat;
        const beatStaff = beat.voice.bar.staff;
        if (beat.chord && beat.chord.name.trim()) {
          const ti = beatStaff.track.index;
          const perTrack = symbols.get(ti) ?? new Map<number, ChordSymbol[]>();
          symbols.set(ti, perTrack);
          const list = perTrack.get(seq) ?? [];
          perTrack.set(seq, list);
          if (!list.some((c) => c.barTick === item.playbackStart))
            list.push({ barTick: item.playbackStart, name: beat.chord.name.trim() });
        }
        if (beatStaff !== staff) continue;
        const span = spans.get(beat.id);
        const end = Math.min(bl.end, barTicks);
        if (span) span.end = Math.max(span.end, end);
        else spans.set(beat.id, { beat, start: item.playbackStart, end });
      }
    }

    // One event per start time (voices that start together are merged).
    const byStart = new Map<number, BeatSpan[]>();
    for (const span of spans.values()) {
      if (span.beat.isRest || span.beat.notes.length === 0) continue;
      const list = byStart.get(span.start) ?? [];
      list.push(span);
      byStart.set(span.start, list);
    }
    const starts = [...byStart.keys()].sort((a, b) => a - b);
    starts.forEach((start, k) => {
      const group = byStart.get(start)!;
      const event = makeEvent(group, staff.tuning.length, {
        id: `e${seq}-${k}`,
        bar: masterBar.index,
        pass,
        seq,
        tick: mb.start + start,
        barTick: start,
        timeMs: tempo.ms(mb.start + start),
        endMs: tempo.ms(mb.start + Math.max(...group.map((g) => g.end))),
      });
      if (event) events.push(event);
    });
  });

  if (events.length === 0) throw new SongError('no-notes');
  events.sort((a, b) => a.timeMs - b.timeMs || (a.seq ?? 0) - (b.seq ?? 0));

  const tuning = [...staff.tuning].reverse(); // alphaTab lists high → low
  const capo = Math.max(0, staff.capo | 0);
  // Chord names are guessed as shapes: with a capo, or every string tuned down, the name
  // is the shape the fingers make (what the chord box shows), as capo tabs write them.
  const shapeOffset = capo + (uniformShift(tuning) ?? 0);
  assignChords(bars, events, chooseSymbols(symbols, trackIndex, tracks), shapeOffset);
  const lastBar = lookup.masterBars[lookup.masterBars.length - 1];
  const chords: string[] = [];
  for (const bar of bars)
    for (const c of bar.chordChanges ?? []) if (!chords.includes(c.name)) chords.push(c.name);

  const song: ConvertedSong = {
    id: opts.id ?? 'song',
    title: score.title.trim() || 'Untitled song',
    source: opts.source ?? 'imported',
    tracks,
    trackIndex,
    tuning,
    capo,
    tempoBpm: tempo.bpmAt(0),
    timeSignature: { num: bars[0]?.num ?? 4, den: bars[0]?.den ?? 4 },
    bars,
    events,
    fullEvents: events,
    difficulty: 'full',
    lengthMs: round1(lastBar ? tempo.ms(lastBar.end) : 0),
    chords,
  };
  const artist = score.artist.trim();
  if (artist) song.artist = artist;
  const tuningNote = tuningSentence(tuning);
  if (tuningNote) song.tuningNote = tuningNote;
  const capoNote = capoSentence(capo);
  if (capoNote) song.capoNote = capoNote;
  const key = keyName(score);
  if (key) song.key = key;
  return applyDifficulty(song, opts.difficulty ?? 'full');
}

interface EventPlace {
  id: string;
  bar: number;
  pass: number;
  seq: number;
  tick: number;
  barTick: number;
  timeMs: number;
  endMs: number;
}

function makeEvent(group: BeatSpan[], strings: number, place: EventPlace): SongEvent | null {
  const converted: ConvertedNote[] = [];
  const used = new Set<number>();
  let grace = false;
  let strum: SongEvent['strum'];
  for (const { beat } of group) {
    if (beat.graceType !== 0) grace = true;
    if (beat.brushType !== 0 && !strum) strum = beat.brushType % 2 === 1 ? 'up' : 'down';
    for (const note of beat.notes) {
      const c = convertNote(note, strings);
      if (!c || used.has(c.string)) continue;
      used.add(c.string);
      converted.push(c);
    }
  }
  if (converted.length === 0) return null;
  converted.sort((a, b) => a.string - b.string);

  const live = converted.filter((c) => !c.flags.dead);
  const deadOnly = live.length === 0;
  const kept = deadOnly ? converted : live;
  const event: SongEvent = {
    id: place.id,
    timeMs: round1(place.timeMs),
    durationMs: round1(Math.max(0, place.endMs - place.timeMs)),
    kind: kept.length > 1 ? 'chord' : 'note',
    notes: kept.map((c) => ({ string: c.string, fret: c.fret, midi: c.midi })),
    attack: kept.some((c) => c.flags.attack),
    scorePitch: !deadOnly && kept.every((c) => c.flags.scorePitch),
    bar: place.bar,
    pass: place.pass,
    seq: place.seq,
    tick: place.tick,
    barTick: place.barTick,
    noteFlags: kept.map((c) => c.flags),
  };
  if (converted.some((c) => c.flags.dead)) event.dead = true;
  if (kept.some((c) => c.flags.palmMute)) event.palmMute = true;
  if (kept.some((c) => c.flags.letRing)) event.letRing = true;
  if (kept.some((c) => c.flags.harmonic)) event.harmonic = true;
  if (grace) event.grace = true;
  if (strum) event.strum = strum;
  const bent = kept.find((c) => c.bendFrom !== undefined);
  if (bent) event.bendFromMidi = bent.bendFrom;
  return event;
}

// ---- chord names --------------------------------------------------------------------

/** Chord symbols of the chosen track, else of the first other track that has some. */
function chooseSymbols(
  symbols: Map<number, Map<number, ChordSymbol[]>>,
  trackIndex: number,
  tracks: TrackInfo[],
): Map<number, ChordSymbol[]> {
  const own = symbols.get(trackIndex);
  if (own && own.size > 0) return own;
  const others = [...symbols.keys()]
    .filter((t) => t !== trackIndex)
    .sort((a, b) => Number(!tracks[a]?.isGuitar) - Number(!tracks[b]?.isGuitar) || a - b);
  return (others[0] !== undefined ? symbols.get(others[0]) : undefined) ?? new Map();
}

function assignChords(
  bars: SongBar[],
  events: SongEvent[],
  symbols: Map<number, ChordSymbol[]>,
  shapeOffset: number,
): void {
  const eventsBySeq = new Map<number, SongEvent[]>();
  for (const e of events) {
    const list = eventsBySeq.get(e.seq!) ?? [];
    list.push(e);
    eventsBySeq.set(e.seq!, list);
  }
  let current: string | undefined;
  for (const bar of bars) {
    const msPerTick = bar.ticks ? bar.durationMs / bar.ticks : 0;
    const changes: NonNullable<SongBar['chordChanges']> = [];
    const push = (barTick: number, name: string, fromFile: boolean): void => {
      if (changes[changes.length - 1]?.name === name) return;
      changes.push({ barTick, name, fromFile, timeMs: round1(bar.startMs + barTick * msPerTick) });
    };
    const own = [...(symbols.get(bar.seq) ?? [])].sort((a, b) => a.barTick - b.barTick);
    if (current && (own.length === 0 || own[0]!.barTick > 0)) push(0, current, true);
    for (const s of own) {
      push(s.barTick, s.name, true);
      current = s.name;
    }
    const barEvents = eventsBySeq.get(bar.seq) ?? [];
    if (changes.length === 0 && barEvents.length > 0) {
      const name = inferChord(pitchProfile(barEvents, bar, shapeOffset));
      if (name) push(0, name, false);
    }
    if (changes.length > 0) {
      bar.chordChanges = changes;
      bar.chordName = changes[0]!.name;
      bar.chordFromFile = changes[0]!.fromFile;
    }
    for (const e of barEvents) {
      const c = [...changes].reverse().find((ch) => ch.barTick <= (e.barTick ?? 0));
      if (c) e.chordName = c.name;
    }
  }
}

function pitchProfile(
  barEvents: SongEvent[],
  bar: SongBar,
  shapeOffset: number,
): { weights: number[]; bass: number | null } {
  const weights = new Array<number>(12).fill(0);
  let bass: number | null = null;
  let lowest = Infinity;
  for (const e of barEvents) {
    if (!e.scorePitch) continue;
    const length = Math.max(30, Math.min(e.durationMs, bar.startMs + bar.durationMs - e.timeMs));
    for (const n of e.notes) {
      const pc = (((n.midi - shapeOffset) % 12) + 12) % 12;
      weights[pc] = (weights[pc] ?? 0) + length;
      if (n.midi < lowest) {
        lowest = n.midi;
        bass = pc;
      }
    }
  }
  return { weights, bass };
}
