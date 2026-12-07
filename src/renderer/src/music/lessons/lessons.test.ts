// The bundled lessons (plan 9.6): every file parses with alphaTab 1.9's alphaTex importer
// without warnings, has the expected time signature, tempo, bars and sections, a chord on
// every bar, chords from our library (the easy F included), and notes that sit inside the
// chord shape the bar asks for. Each lesson also goes through the M4 converter.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { convertScore, loadTex } from '../../songs/convert';
import {
  CHORDS,
  CHORD_NAMES,
  CHORD_PATH,
  type ChordName,
  SONG_CHORD_NAMES,
  isChordName,
  isLibraryChord,
  playedStrings,
  shapeMidi,
} from '../chords';
import { LESSONS, songsForPlayer } from '../songs';
import { stringName } from '../strings';
import { LESSON_TEX } from './index';

interface Expected {
  ts: [number, number];
  tempo: number;
  bars: number;
  sections: string[];
  /** The chord of each bar of the strummed or picked part (the last section). */
  verse?: string[];
}

const EXPECTED: Record<string, Expected> = {
  'ode-to-joy': { ts: [4, 4], tempo: 80, bars: 12, sections: ['Melody', 'Chords'] },
  'when-the-saints': { ts: [4, 4], tempo: 90, bars: 21, sections: ['Melody', 'Chords'] },
  'happy-birthday': {
    ts: [3, 4],
    tempo: 80,
    bars: 9 + 8,
    sections: ['Melody', 'Verse'],
    verse: ['G', 'D', 'D', 'G', 'G', 'C', 'G', 'G'],
  },
  'amazing-grace': {
    ts: [3, 4],
    tempo: 72,
    bars: 16 + 16,
    sections: ['Melody', 'Verse'],
    verse: 'G G C G G G D D G G C G G D G G'.split(' '),
  },
  'scarborough-fair': {
    ts: [3, 4],
    tempo: 76,
    bars: 16,
    sections: ['Verse'],
    verse: 'Am Am G Am C Am D Am Am C G Em Am G Em Am'.split(' '),
  },
  greensleeves: {
    ts: [6, 8],
    tempo: 72,
    bars: 9 + 8,
    sections: ['Melody', 'Verse'],
    verse: 'Am G Fmaj7 E Am G Fmaj7 Am'.split(' '),
  },
  'house-of-the-rising-sun': {
    ts: [6, 8],
    tempo: 72,
    bars: 17,
    sections: ['Verse'],
    verse: 'Am C D Fmaj7 Am C E E Am C D Fmaj7 Am E Am E Am'.split(' '),
  },
};

const STANDARD = [64, 59, 55, 50, 45, 40];

function fileTex(id: string): string {
  return readFileSync(fileURLToPath(new URL(`./${id}.atex`, import.meta.url)), 'utf8');
}

function parse(tex: string) {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  const score = importer.readScore();
  const diagnostics = [
    ...importer.lexerDiagnostics,
    ...importer.parserDiagnostics,
    ...importer.semanticDiagnostics,
  ]
    // Severity 0 is a hint (the "." separators can go); keep warnings and errors.
    .filter((d) => d.severity > 0)
    .map((d) => d.message);
  return { score, diagnostics };
}

/** Frets thinnest → thickest (alphaTab's chord string order), -1 = not played. */
function alphaTabStrings(name: ChordName): number[] {
  return [...CHORDS[name].frets].reverse().map((f) => (f === null ? -1 : f));
}

describe('bundled lessons', () => {
  it('every lesson has a file, an entry in index.ts and an expectation here', () => {
    const ids = LESSONS.map((l) => l.id);
    expect(Object.keys(LESSON_TEX).sort()).toEqual([...ids].sort());
    expect(Object.keys(EXPECTED).sort()).toEqual([...ids].sort());
    for (const id of ids) expect(LESSON_TEX[id]).toBe(fileTex(id));
  });

  it('are ordered by the chord path (stage), as plan 9.2-9.4', () => {
    const stage = (chords: readonly ChordName[]) =>
      Math.max(...chords.map((c) => CHORD_PATH.indexOf(c)));
    for (const l of LESSONS) expect(stage(l.chords), l.id).toBeGreaterThanOrEqual(0);
    const counts = LESSONS.map((l) => l.chords.length + (l.newChords?.length ?? 0));
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });

  describe.each(LESSONS.map((l) => [l.id, l] as const))('%s', (id, lesson) => {
    const want = EXPECTED[id]!;
    const { score, diagnostics } = parse(fileTex(id));
    const staff = score.tracks[0]!.staves[0]!;
    const songChords = [...lesson.chords, ...(lesson.newChords ?? [])];

    it('parses cleanly: title, artist, tempo, one guitar track in standard tuning', () => {
      expect(diagnostics).toEqual([]);
      expect(score.title).toBe(lesson.title);
      expect(score.artist).toBe(lesson.artist);
      expect(score.tempo).toBe(want.tempo);
      expect(score.tempo).toBeGreaterThanOrEqual(60);
      expect(score.tempo).toBeLessThanOrEqual(90);
      expect(score.tracks).toHaveLength(1);
      expect(staff.tuning).toEqual(STANDARD);
      expect(staff.capo).toBe(0);
    });

    it('has the expected bars, time signature and sections, every bar full', () => {
      expect(staff.bars).toHaveLength(want.bars);
      const sections: string[] = [];
      for (const bar of staff.bars) {
        const mb = bar.masterBar;
        expect(
          [mb.timeSignatureNumerator, mb.timeSignatureDenominator],
          `bar ${bar.index}`,
        ).toEqual(want.ts);
        if (mb.section) sections.push(mb.section.text);
        const beats = bar.voices[0]!.beats;
        const quarters = beats.reduce((s, b) => s + (4 / b.duration) * (b.dots ? 1.5 : 1), 0);
        expect(quarters, `bar ${bar.index}`).toBeCloseTo((want.ts[0] * 4) / want.ts[1], 5);
      }
      expect(sections).toEqual(want.sections);
      expect(staff.bars[0]!.masterBar.section).not.toBeNull();
    });

    it('names a chord on the first beat of every bar, all from the library', () => {
      const tagged = new Set<string>();
      for (const bar of staff.bars) {
        const beats = bar.voices[0]!.beats;
        expect(beats[0]!.chord?.name, `bar ${bar.index}`).toBeTruthy();
        for (const b of beats) if (b.chord) tagged.add(b.chord.name);
      }
      expect([...tagged].sort()).toEqual([...songChords].sort());
      for (const c of tagged) expect(isLibraryChord(c), c).toBe(true);
    });

    it('has a chord diagram (\\chord) for each chord, matching the library shape', () => {
      const defined = [...(staff.chords?.values() ?? [])];
      expect(defined.map((c) => c.name).sort()).toEqual([...songChords].sort());
      for (const c of defined)
        expect(c.strings, c.name).toEqual(alphaTabStrings(c.name as ChordName));
    });

    it('strums the library shape and picks only notes of the chord being held', () => {
      let section = '';
      let current: ChordName | null = null;
      for (const bar of staff.bars) {
        if (bar.masterBar.section) section = bar.masterBar.section.text;
        for (const b of bar.voices[0]!.beats) {
          if (b.chord) current = b.chord.name as ChordName;
          if (section === 'Melody' || b.isRest) continue;
          const frets = CHORDS[current!].frets;
          for (const n of b.notes) {
            // alphaTab string 1 is the thickest; our index 0 is the thickest (low E).
            const s = n.string - 1;
            expect(n.fret, `bar ${bar.index}, ${current}, ${stringName(s)}`).toBe(frets[s]);
          }
          // A strum is the whole shape, never part of it.
          if (b.notes.length >= 3) {
            expect(b.notes.map((n) => n.realValue).sort((a, c) => a - c)).toEqual(
              shapeMidi(frets)
                .filter((m): m is number => m !== null)
                .sort((a, c) => a - c),
            );
          }
        }
      }
    });

    if (want.verse) {
      it('follows the arrangement, one chord per bar', () => {
        const verse = staff.bars.slice(staff.bars.length - want.verse!.length);
        expect(verse[0]!.masterBar.section?.text).toBe(want.sections[want.sections.length - 1]);
        expect(verse.map((b) => b.voices[0]!.beats[0]!.chord!.name)).toEqual(want.verse);
      });
    }

    it('converts (songs/convert.ts): bars, chord names from the file and events', () => {
      const song = convertScore(loadTex(LESSON_TEX[id]!), { id, source: 'bundled' });
      expect(song.title).toBe(lesson.title);
      expect(song.timeSignature).toEqual({ num: want.ts[0], den: want.ts[1] });
      expect(song.tempoBpm).toBe(want.tempo);
      expect(song.bars).toHaveLength(want.bars);
      for (const [i, bar] of song.bars.entries()) {
        expect(bar.chordName, `bar ${i}`).toBe(staff.bars[i]!.voices[0]!.beats[0]!.chord!.name);
        expect(bar.chordFromFile).toBe(true);
      }
      expect(song.bars.flatMap((b) => (b.section ? [b.section] : []))).toEqual(want.sections);
      const beats = staff.bars.flatMap((b) => b.voices[0]!.beats).filter((b) => !b.isRest);
      expect(song.events).toHaveLength(beats.length);
      expect([...song.chords].sort()).toEqual([...songChords].sort());
      // One bar lasts num beats of 60/tempo s (in quarters for /4, eighths for /8).
      const barMs = ((want.ts[0] * 4) / want.ts[1]) * (60_000 / want.tempo);
      expect(song.lengthMs).toBeCloseTo(barMs * want.bars, 0);
    });
  });
});

describe('the easy F (Fmaj7), a song-only shape', () => {
  const f = CHORDS.Fmaj7;

  it('is x x 3 2 1 0, rooted on F, with one finger per fretted string', () => {
    expect(f.frets).toEqual([null, null, 3, 2, 1, 0]);
    expect(f.fingers).toEqual([null, null, 3, 2, 1, 0]);
    expect(shapeMidi(f.frets)).toEqual([null, null, 53, 57, 60, 64]); // F A C E
    expect({ root: f.root, third: f.third, kind: f.kind }).toEqual({
      root: 5,
      third: 9,
      kind: 'open',
    });
  });

  it('is kept off the chord path and the drills', () => {
    expect(SONG_CHORD_NAMES).toEqual(['Fmaj7']);
    expect(CHORD_NAMES).not.toContain('Fmaj7');
    expect(CHORD_PATH).not.toContain('Fmaj7');
    expect(isChordName('Fmaj7')).toBe(false);
    expect(isLibraryChord('Fmaj7')).toBe(true);
    expect(isLibraryChord('F')).toBe(false);
  });

  it('has tips naming strings by thickness, never "wrong"', () => {
    for (const s of playedStrings(f.frets))
      expect(f.tips.stringMissed[s].length).toBeGreaterThan(10);
    const texts = [
      ...Object.values(f.tips.stringMissed),
      f.tips.extraString,
      ...f.tips.soundsLike.map((n) => n.fix),
    ];
    for (const t of texts) {
      expect(t).not.toMatch(/\bwrong\b/i);
      if (/\b(high E|low E)\b/.test(t)) expect(t).toMatch(/thickest|thinnest/);
    }
    expect(f.tips.stringMissed[5]).toMatch(/1st finger.*thinnest string \(high E\)/);
    expect(f.tips.soundsLike[0]!.fix).toMatch(/one string thinner/);
  });

  it("doesn't lock the songs that use it", () => {
    const status = songsForPlayer(new Set(['Am', 'C', 'D', 'E']));
    const house = status.find((s) => s.song.id === 'house-of-the-rising-sun')!;
    expect(house).toMatchObject({ unlocked: true, needs: [] });
    const green = status.find((s) => s.song.id === 'greensleeves')!;
    expect(green.needs).toEqual(['G']);
  });
});

describe('arrangement details (M4 carry-overs)', () => {
  const song = (id: string) => convertScore(loadTex(LESSON_TEX[id]!), { id, source: 'bundled' });

  it("Ode to Joy's last melody bar resolves to C", () => {
    const ode = song('ode-to-joy');
    const last = ode.bars[7]!;
    expect(last.chordChanges?.map((c) => c.name)).toEqual(['G', 'C']);
    const notes = ode.events.filter((e) => e.seq === last.seq);
    expect(notes.map((e) => e.chordName)).toEqual(['G', 'C', 'C']);
  });

  it('Greensleeves bar 8 is E (the dominant before the last Am), not the easy F', () => {
    const green = song('greensleeves');
    expect(green.bars[7]!.chordChanges?.map((c) => c.name)).toEqual(['E']);
    expect(green.bars[8]!.chordName).toBe('Am');
  });
});
