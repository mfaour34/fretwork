import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SONG_ERROR_MESSAGES,
  SongError,
  TempoMap,
  convertScore,
  loadScore,
  loadTex,
  looksLikeGuitarPro,
  pickDefaultTrack,
  sectionName,
  songErrorMessage,
  trackInfos,
} from './convert';
import type { ConvertedSong, SongEvent } from './types';

const gpFile = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(
      fileURLToPath(new URL(`../../../../fixtures/gp/alphatab-test-data/${name}`, import.meta.url)),
    ),
  );
const ownFile = (name: string): string =>
  readFileSync(
    fileURLToPath(new URL(`../../../../fixtures/gp/own/${name}`, import.meta.url)),
    'utf8',
  );
const gp = (name: string, opts = {}): ConvertedSong => convertScore(loadScore(gpFile(name)), opts);

/** A one-track alphaTex song in standard tuning. In alphaTex, string 1 is the thinnest. */
function tex(body: string, head = '\\tempo 120'): ConvertedSong {
  return convertScore(
    loadTex(`\\title "Test"\n${head}\n.\n\\track "Guitar"\n\\tuning (E4 B3 G3 D3 A2 E2)\n${body}`),
  );
}

const pitches = (e: SongEvent): number[] => e.notes.map((n) => n.midi);
const times = (song: ConvertedSong): number[] => song.events.map((e) => e.timeMs);

describe('loading', () => {
  it('reads every Guitar Pro version in the fixtures', () => {
    for (const f of ['notes.gp3', 'repeat-close-alternate-endings.gp5', 'tuning-alteration.gpx']) {
      expect(loadScore(gpFile(f)).tracks.length).toBeGreaterThan(0);
    }
    expect(loadScore(gpFile('beat-tempo-change.gp')).tracks[0]!.name).toBe('Steel Guitar');
  });

  it('turns bad bytes into one plain sentence, never a crash', () => {
    const bad = [
      new Uint8Array(0),
      new TextEncoder().encode('hello, not a song'),
      gpFile('full-song.gp5').subarray(0, 300), // a truncated GP5
    ];
    for (const bytes of bad) {
      let error: unknown;
      try {
        loadScore(bytes);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(SongError);
      expect(Object.values(SONG_ERROR_MESSAGES)).toContain(songErrorMessage(error));
    }
    expect(songErrorMessage(new Error('boom'))).toBe(SONG_ERROR_MESSAGES['bad-file']);
  });

  it('a file of zeros or other garbage is a bad file, not "no guitar part" (M4 carry-over)', () => {
    const garbage = [
      new Uint8Array(1000),
      new Uint8Array(100_000),
      new Uint8Array(1000).fill(255),
      Uint8Array.from({ length: 5000 }, (_, i) => (i * 7919 + 13) & 255),
      new TextEncoder().encode('\u0089PNG\r\n\u001a\nhello world'),
    ];
    for (const bytes of garbage) {
      expect(() => convertScore(loadScore(bytes))).toThrow(SONG_ERROR_MESSAGES['bad-file']);
    }
    // Every Guitar Pro fixture still passes the quick look at its first bytes.
    for (const f of ['notes.gp3', 'full-song.gp5', 'tuning-alteration.gpx', 'beat-tempo-change.gp'])
      expect(looksLikeGuitarPro(gpFile(f))).toBe(true);
  });

  it('a file with no playable guitar part says so', () => {
    expect(() => gp('directions.gp5')).toThrow(SONG_ERROR_MESSAGES['no-guitar']);
    expect(() => gp('tuning-alteration.gpx')).toThrow(SongError);
    expect(pickDefaultTrack(loadScore(gpFile('directions.gp5')))).toBe(-1);
  });
});

describe('tracks', () => {
  it('lists every track and picks a guitar part, not a voice or keys (spike rule 8)', () => {
    const score = loadScore(gpFile('full-song.gp5'));
    const infos = trackInfos(score);
    expect(infos).toHaveLength(11);
    expect(infos.filter((t) => t.playable).map((t) => t.index)).toEqual([3, 4]);
    expect(infos[0]).toMatchObject({ name: 'Anette voice', isGuitar: false, playable: false });
    expect(infos[6]).toMatchObject({ strings: 4, playable: false, detail: 'Bass · plays along' });
    expect(infos[10]).toMatchObject({ playable: false, detail: 'Drums · plays along' });
    // Both guitars are playable; the mostly-chords one is offered first (easier).
    expect(infos[4]!.detail).toBe('Mostly chords');
    expect(pickDefaultTrack(score)).toBe(4);
  });

  it('converts the chosen track; a bad track index falls back to the default', () => {
    const acoustic = gp('full-song.gp5', { trackIndex: 3 });
    expect(acoustic.trackIndex).toBe(3);
    expect(acoustic.events.length).toBeGreaterThan(400);
    expect(gp('full-song.gp5', { trackIndex: 99 }).trackIndex).toBe(4);
    expect(() => gp('full-song.gp5', { trackIndex: 10 })).toThrow(SongError); // drums
  });

  it('reads title, artist, tempo, time signature and key', () => {
    const song = gp('full-song.gp5');
    expect(song).toMatchObject({
      title: 'The crow, the owl and the dove',
      artist: 'Nightwish',
      tempoBpm: 95,
      timeSignature: { num: 4, den: 4 },
      key: 'F major',
      source: 'imported',
      difficulty: 'full',
    });
    expect(song.lengthMs).toBeGreaterThan(240_000);
  });
});

describe('timing (spike 2 rules)', () => {
  it('unrolls repeats and alternate endings in playing order', () => {
    const song = gp('repeat-close-alternate-endings.gp5');
    expect(song.bars.map((b) => b.index + 1)).toEqual([1, 2, 1, 3, 4, 1, 2, 1, 5]);
    expect(song.bars.map((b) => b.pass)).toEqual([1, 1, 2, 1, 1, 3, 2, 4, 1]);
    expect(song.bars.map((b) => b.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(song.events.map((e) => [e.bar, e.pass])).toEqual(
      song.bars.map((b) => [b.index, b.pass]),
    );
    expect(times(song)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000]);
  });

  it('unrolls D.S. al coda and plays the notes inside the jumps', () => {
    const song = tex(
      ':1 0.6 | \\ro 1.6 | \\ae (1) 2.6 | \\rc 2 \\ae (2) 3.6 | \\jump Segno 4.6 | ' +
        '\\jump DaCoda 5.6 | \\jump DalSegnoAlCoda 6.6 | \\jump Coda 7.6 | 8.6',
    );
    expect(song.bars.map((b) => b.index)).toEqual([0, 1, 2, 1, 3, 4, 5, 6, 4, 5, 7, 8]);
    expect(song.events.map((e) => e.notes[0]!.fret)).toEqual([0, 1, 2, 1, 3, 4, 5, 6, 4, 5, 7, 8]);
    expect(song.events.map((e) => e.timeMs)).toEqual(song.bars.map((b) => b.startMs));
  });

  it('follows tempo changes inside bars', () => {
    const song = gp('beat-tempo-change.gp');
    expect(song.bars.map((b) => b.startMs)).toEqual([0, 3000, 5255, 7248.8]);
    expect(song.events).toHaveLength(21);
    expect(song.events.slice(0, 4).map((e) => e.timeMs)).toEqual([0, 500, 1000, 2000]);
  });

  it('tempo map: sorted points, ms at any tick', () => {
    const map = new TempoMap(
      [
        { tick: 960, bpm: 60 },
        { tick: 0, bpm: 120 },
      ],
      960,
    );
    expect(map.ms(960)).toBe(500);
    expect(map.ms(1920)).toBe(1500);
    expect(map.bpmAt(2000)).toBe(60);
  });

  it('pickup bar: the short first bar is marked and the next bar starts after it', () => {
    const song = tex('\\ts 4 4\n\\ac\n:4 0.1 2.1 | :4 3.2 3.2 3.2 3.2 |');
    expect(song.bars[0]).toMatchObject({ pickup: true, startMs: 0, durationMs: 1000 });
    expect(song.bars[1]!.startMs).toBe(1000);
    expect(times(song)).toEqual([0, 500, 1000, 1500, 2000, 2500]);
  });

  it('swing / triplet feel: the off-beat eighths move to the last triplet', () => {
    const song = tex('\\tf triplet8th\n:8 3.2 3.2 3.2 3.2 3.2 3.2 3.2 3.2 |');
    expect(song.bars[0]!.tripletFeel).toBe('triplet-8th');
    expect(times(song).slice(0, 4)).toEqual([0, 333.3, 500, 833.3]);
    expect(song.events[0]!.durationMs).toBe(333.3); // the long part of the swung pair
  });

  it('grace notes before the beat steal from the previous note; on-beat ones delay the main note', () => {
    const song = tex(':4 0.1 3.2 {gr} 2.2 3.2 {gr ob} 2.2 1.1 |');
    const t = song.events.map((e) => [e.timeMs, e.notes[0]!.fret, !!e.grace]);
    expect(t).toEqual([
      [0, 0, false],
      [437.5, 3, true], // before the beat
      [500, 2, false],
      [1000, 3, true], // on the beat
      [1062.5, 2, false],
      [1500, 1, false],
    ]);
  });

  it('strummed chords: the time is the beat start, the strum direction is kept', () => {
    const song = gp('effects.gp3');
    const strums = song.events.filter((e) => e.strum);
    expect(strums.map((e) => e.strum).sort()).toEqual(['down', 'up']);
    for (const e of strums) expect(e.timeMs % 500).toBe(0);
  });
});

describe('strings and pitch', () => {
  it('string 0 is the thickest; pitch = tuning + capo + fret; fret stays as written', () => {
    const song = convertScore(loadTex(ownFile('capo-dropd.atex')));
    expect(song.tuning).toEqual([38, 45, 50, 55, 59, 64]);
    expect(song.capo).toBe(2);
    expect(song.events[0]!.notes).toEqual([{ string: 0, fret: 0, midi: 40 }]);
    expect(song.events[2]!.notes).toEqual([{ string: 2, fret: 2, midi: 54 }]);
    expect(song.tuningNote).toBe('This song needs the thickest string (low E) tuned down to D.');
    expect(song.capoNote).toBe('Put a capo on fret 2.');
  });

  it('standard tuning has no tuning note', () => {
    expect(gp('notes.gp3').tuningNote).toBeUndefined();
    expect(gp('notes.gp3').events[0]!.notes).toEqual([{ string: 0, fret: 1, midi: 41 }]);
  });

  it('notes in several voices that start together are one event', () => {
    const song = tex('\\voice\n:2 3.6 3.6 |\n\\voice\n:2 0.1 1.1 |');
    expect(song.events.map(pitches)).toEqual([
      [43, 64],
      [43, 65],
    ]);
    expect(song.events[0]!.kind).toBe('chord');
  });
});

describe('techniques', () => {
  it('ties, hammer-ons, pull-offs, legato slides: pitch only, no new attack', () => {
    const song = tex(':4 5.3 {h} 7.3 {h} 5.3 -.3 | :4 7.4 {sl} 9.4 7.4 {ss} 9.4 |');
    const e = song.events;
    expect(e.map((x) => x.attack)).toEqual([true, false, false, false, true, false, true, true]);
    expect(e[1]!.noteFlags![0]).toMatchObject({
      hammerPull: true,
      attack: false,
      scorePitch: true,
    });
    expect(e[3]!.noteFlags![0]).toMatchObject({ tie: true, attack: false });
    expect(pitches(e[3]!)).toEqual([60]); // the tie keeps the pitch
    expect(e[5]!.noteFlags![0]).toMatchObject({ slide: true, attack: false });
    expect(pitches(e[5]!)).toEqual([59]); // legato slide destination: scored at fret 9
    expect(e[7]!.attack).toBe(true); // shift slide: picked again
    expect(e.every((x) => x.scorePitch)).toBe(true);
  });

  it('hammer.gp3: hammer-on and pull-off destinations have no attack', () => {
    const song = gp('hammer.gp3');
    const flagged = song.events.flatMap((e) => e.noteFlags!).filter((f) => f.hammerPull);
    // 9 in the file; the last sits past the end of an overfull bar, which is not played.
    expect(flagged.length).toBe(8);
    expect(flagged.every((f) => !f.attack && f.scorePitch)).toBe(true);
  });

  it('bends and pre-bends score the target pitch', () => {
    const song = tex(
      ':4 5.3 {b (0 4)} 5.3 {b (4 4)} 5.3 {b (4 0)} 5.3 {b (0 4 4 0)} | :4 5.3 {b (0 2)} 5.3 {b (0 3)} 7.3 {b (0 4)} -.3 |',
    );
    const e = song.events;
    // G string fret 5 = C4 (60): a whole-step bend scores D (62).
    expect(e.slice(0, 4).map(pitches)).toEqual([[62], [62], [62], [62]]); // bend, pre-bend, pre-bend release, bend release
    expect(e[0]!.bendFromMidi).toBe(60);
    expect(e[0]!.notes[0]!.fret).toBe(5); // the fret stays where the finger is
    expect(pitches(e[4]!)).toEqual([61]); // half step
    expect(e[5]!.scorePitch).toBe(false); // 3/4 tone: between two notes
    expect(pitches(e[7]!)).toEqual([64]); // a tie after a bend keeps the bent pitch
    expect(e[7]!.attack).toBe(false);
  });

  it('bends.gp3: target pitches from the file’s bend points', () => {
    const song = gp('bends.gp3');
    expect(song.events.map((e) => [e.bendFromMidi, pitches(e)[0]])).toEqual([
      [58, 60],
      [58, 60],
      [65, 71],
    ]);
  });

  it('harmonics: 12th/7th/5th-fret naturals score their pitch, the rest do not', () => {
    const song = tex(':4 12.6 {nh} 7.3 {nh} 5.1 {nh} 5.3 {ah} |');
    const e = song.events;
    expect(pitches(e[0]!)).toEqual([52]); // low E, 12th fret: an octave up
    expect(pitches(e[1]!)).toEqual([74]); // D string, 7th fret: an octave and a fifth
    expect(pitches(e[2]!)).toEqual([88]); // high E, 5th fret: two octaves
    expect(e.slice(0, 3).every((x) => x.scorePitch && x.harmonic)).toBe(true);
    expect(e[3]).toMatchObject({ harmonic: true, scorePitch: false, attack: true });
    // effects.gp3's harmonics are at "fret 2.4": not reliable to hear.
    const fx = gp('effects.gp3').events.filter((x) => x.harmonic);
    expect(fx.length).toBe(4); // the 5th is past the end of an overfull bar
    expect(fx.every((x) => !x.scorePitch)).toBe(true);
  });

  it('dead notes: no pitch; a dead-only beat is still a strum to time', () => {
    const song = tex(':4 x.2 (3.5 x.4 x.3) 1.1 {x} 0.1 |');
    const e = song.events;
    expect(e[0]).toMatchObject({ scorePitch: false, dead: true, attack: true });
    expect(e[1]).toMatchObject({ scorePitch: true, dead: true });
    expect(pitches(e[1]!)).toEqual([48]); // only the real note is scored
    expect(e[2]!.scorePitch).toBe(false);
    expect(e[3]!.scorePitch).toBe(true);
    const fx = gp('effects.gp3').events.filter((x) => x.dead);
    expect(fx.length).toBe(5);
  });

  it('palm mutes, let ring and ghost notes are flagged for lenient scoring', () => {
    const song = tex(':4 3.4 {pm} 0.1 {lr} 2.2 {g} 0.2 |');
    const e = song.events;
    expect(e[0]).toMatchObject({ palmMute: true, scorePitch: true });
    expect(e[1]).toMatchObject({ letRing: true, durationMs: 500 }); // written length
    expect(e[2]!.noteFlags![0]!.ghost).toBe(true);
    expect(e[3]!.palmMute).toBeUndefined();
  });
});

describe('chord names and sections', () => {
  it('takes chord symbols from the file and carries them to the next one', () => {
    const song = tex(
      '\\section "Verse"\n:4 (0.1 1.2 0.3) {ch "C"} r r r | (0.1 1.2 0.3) r r r | ' +
        '(3.1 0.2 0.3) {ch "G"} r (0.1 1.2) {ch "C"} r |',
    );
    expect(song.bars.map((b) => b.chordName)).toEqual(['C', 'C', 'G']);
    expect(song.bars.every((b) => b.chordFromFile)).toBe(true);
    expect(song.bars[2]!.chordChanges!.map((c) => [c.barTick, c.name])).toEqual([
      [0, 'G'],
      [1920, 'C'],
    ]);
    expect(song.events.map((e) => e.chordName)).toEqual(['C', 'C', 'G', 'C']);
    expect(song.bars[0]!.section).toBe('Verse');
    expect(song.chords).toEqual(['C', 'G']);
  });

  it('guesses the chord from the notes when the file has none', () => {
    const song = tex(
      ':4 (0.1 1.2 2.3 2.4 0.5) r r r | (2.1 3.2 2.3 0.4) r r r | (1.6 3.5 3.4) r r r | 0.1 1.1 3.1 1.1 |',
    );
    // A minor, D, F5 power chord, a melody that spells no chord.
    expect(song.bars.map((b) => b.chordName)).toEqual(['Am', 'D', 'F5', undefined]);
    expect(song.bars[0]!.chordFromFile).toBe(false);
  });

  it('with a capo, guessed names are the shapes the fingers make', () => {
    const song = tex(':4 (0.1 1.2 0.3 2.4 3.5) r r r |', '\\tempo 120');
    expect(song.bars[0]!.chordName).toBe('C');
    const capo = convertScore(
      loadTex(
        '\\title "Capo"\n.\n\\track "Guitar"\n\\tuning (E4 B3 G3 D3 A2 E2)\n\\capo 3\n:4 (0.1 1.2 0.3 2.4 3.5) r r r |',
      ),
    );
    expect(capo.events[0]!.notes[0]!.midi).toBe(51); // sounds Eb …
    expect(capo.bars[0]!.chordName).toBe('C'); // … played as a C shape
  });

  it('sections: names from markers, credits ignored', () => {
    expect(
      gp('effects.gp3')
        .bars.slice(0, 4)
        .map((b) => b.section),
    ).toEqual(['Dead Notes', 'Grace', 'Accentuations', 'Harmonics']);
    expect(gp('full-song.gp5').bars[0]!.section).toBeUndefined(); // "Tab made by …"
    expect(sectionName({ marker: 'A', text: '' } as never)).toBe('A');
    expect(sectionName({ marker: '', text: '  Chorus  ' } as never)).toBe('Chorus');
  });
});

describe('bundled lessons go through the same path', () => {
  it.each(['ode-to-joy', 'when-the-saints'])('%s converts with chord names per bar', (id) => {
    const text = readFileSync(
      fileURLToPath(new URL(`../music/lessons/${id}.atex`, import.meta.url)),
      'utf8',
    );
    const song = convertScore(loadTex(text), { id, source: 'bundled' });
    expect(song).toMatchObject({ id, source: 'bundled', tuning: [40, 45, 50, 55, 59, 64] });
    expect(song.tuningNote).toBeUndefined();
    expect(song.bars.every((b) => b.chordName && b.chordFromFile)).toBe(true);
    expect(song.events.length).toBeGreaterThan(20);
    for (let i = 1; i < song.events.length; i++)
      expect(song.events[i]!.timeMs).toBeGreaterThanOrEqual(song.events[i - 1]!.timeMs);
  });
});
