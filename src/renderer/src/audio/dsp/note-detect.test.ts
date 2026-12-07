// Single-note detection for songs (plan 5.1) on synthetic plucks: the expected note heard,
// other notes and the octave errors of the low strings not heard, bends at their target
// pitch, hammer-ons without a pick, dead notes, and a quick melody in play-along windows.
// Part of `npm run test:detect`.

import { describe, expect, it } from 'vitest';
import { type InputKind, asInput, renderStrums } from '../../../../test-utils/guitar-synth';
import { Detector } from './detector';
import type { NoteResult, NoteTarget } from './note-tracker';

const SR = 48000;
const OPEN = [40, 45, 50, 55, 59, 64];

interface Pluck {
  atS: number;
  string: number;
  fret: number;
  cents?: number;
}

function render(plucks: readonly Pluck[], kind: InputKind, durationS: number, seed = 3) {
  const dry = renderStrums(
    durationS,
    SR,
    plucks.map((p, i) => {
      const frets: (number | null)[] = [null, null, null, null, null, null];
      frets[p.string] = p.fret;
      const detune = [0, 0, 0, 0, 0, 0];
      detune[p.string] = p.cents ?? 0;
      return { atS: p.atS, frets, detuneCents: detune, amplitude: 0.08, seed: seed + i };
    }),
  );
  return asInput(dry, SR, kind, seed);
}

/** Runs the detector over `x` with the targets set from the start; the note results. */
function run(
  x: Float32Array,
  targets: NoteTarget[],
  reportMisses = true,
  kind: 'usb-amp' | 'mic' = 'usb-amp',
): NoteResult[] {
  const d = new Detector({ sampleRate: SR });
  d.setNoteTargets({ targets, reportMisses, kind });
  const out: NoteResult[] = [];
  for (let s = 0; s < x.length; s += 512) {
    for (const e of d.push(x.subarray(s, Math.min(x.length, s + 512)), s))
      if (e.type === 'note') out.push(e.note);
  }
  return out;
}

const target = (id: string, notes: number[], extra: Partial<NoteTarget> = {}): NoteTarget => ({
  id,
  notes,
  attack: true,
  fromFrame: 0,
  ...extra,
});

describe('single notes: the expected note', () => {
  const cases: [number, number][] = [];
  for (let s = 0; s < 6; s++) for (const f of [0, 3, 5]) cases.push([s, f]);
  for (const kind of ['amp', 'mic'] as const) {
    it(`is heard on every string, open and fretted (${kind})`, () => {
      let heard = 0;
      for (const [s, f] of cases) {
        const midi = OPEN[s]! + f;
        const r = run(
          render([{ atS: 1.2, string: s, fret: f }], kind, 2.2, s * 7 + f),
          [target('n', [midi])],
          true,
          kind === 'mic' ? 'mic' : 'usb-amp',
        );
        const hit = r.find((x) => x.heard && x.id === 'n');
        if (hit && Math.abs(hit.frame - 1.2 * SR) < 0.03 * SR) heard++;
      }
      expect(heard, `${heard}/${cases.length}`).toBeGreaterThanOrEqual(cases.length - 1);
    });
  }

  it('is not heard when another note is played, and the miss is reported', () => {
    for (const kind of ['amp', 'mic'] as const) {
      // Expect G3 (3rd thinnest open); play G#3, F#3, the B string open, A2.
      for (const p of [
        { string: 3, fret: 1 },
        { string: 2, fret: 4 },
        { string: 4, fret: 0 },
        { string: 1, fret: 0 },
      ]) {
        const r = run(render([{ atS: 1, ...p }], kind, 2), [target('n', [55])]);
        expect(
          r.some((x) => x.heard),
          `${kind} ${JSON.stringify(p)}`,
        ).toBe(false);
        expect(r.some((x) => !x.heard && x.id === null)).toBe(true);
      }
    }
  });

  it('tells the low strings apart from their octaves (plan 5.1 octave check)', () => {
    for (const kind of ['amp', 'mic'] as const) {
      // Expect E3 (D string, fret 2); play the open low E (E2).
      let r = run(render([{ atS: 1, string: 0, fret: 0 }], kind, 2), [target('n', [52])]);
      expect(
        r.some((x) => x.heard),
        `${kind}: E2 for E3`,
      ).toBe(false);
      // Expect E2; play E3.
      r = run(render([{ atS: 1, string: 2, fret: 2 }], kind, 2), [target('n', [40])]);
      expect(
        r.some((x) => x.heard),
        `${kind}: E3 for E2`,
      ).toBe(false);
      // Expect A2; play A3 (G string, fret 2).
      r = run(render([{ atS: 1, string: 3, fret: 2 }], kind, 2), [target('n', [45])]);
      expect(
        r.some((x) => x.heard),
        `${kind}: A3 for A2`,
      ).toBe(false);
      // Expect A3 while A2 still rings from before (an arpeggio): A3 is heard.
      r = run(
        render(
          [
            { atS: 0.5, string: 1, fret: 0 },
            { atS: 1.2, string: 3, fret: 2 },
          ],
          kind,
          2,
        ),
        [target('n', [57], { fromFrame: 0.9 * SR })],
      );
      expect(
        r.some((x) => x.heard),
        `${kind}: A3 over a ringing A2`,
      ).toBe(true);
    }
  });

  it('needs a fresh pick: a note left ringing does not count when another string is picked', () => {
    const x = render(
      [
        { atS: 0.4, string: 4, fret: 1 }, // C4 rings
        { atS: 1.2, string: 2, fret: 3 }, // F3 picked
      ],
      'amp',
      2,
    );
    const r = run(x, [target('n', [60], { fromFrame: 0.9 * SR })]);
    expect(r.some((x) => x.heard)).toBe(false);
    // The same note picked again counts (Ode to Joy: E E F G).
    const again = render(
      [
        { atS: 0.4, string: 5, fret: 0 },
        { atS: 1.0, string: 5, fret: 0 },
      ],
      'amp',
      2,
    );
    const r2 = run(again, [target('n', [64], { fromFrame: 0.8 * SR })]);
    expect(r2.filter((x) => x.heard)).toHaveLength(1);
    expect(Math.abs(r2.find((x) => x.heard)!.frame - 1.0 * SR)).toBeLessThan(0.03 * SR);
  });

  it('tolerates a slightly out-of-tune string (±30 cents) but not a semitone', () => {
    for (const cents of [-30, 30]) {
      const r = run(render([{ atS: 1, string: 3, fret: 2, cents }], 'amp', 2), [target('n', [57])]);
      expect(
        r.some((x) => x.heard),
        `${cents} cents`,
      ).toBe(true);
    }
  });
});

describe('single notes: bends, hammer-ons, dead notes', () => {
  it('scores a bend at its target pitch', () => {
    // A whole-step bend on the B string, fret 5 (E4 → F#4): the target is F#4 (66).
    const bent = render([{ atS: 1, string: 4, fret: 5, cents: 200 }], 'amp', 2);
    expect(run(bent, [target('b', [66])]).some((x) => x.heard)).toBe(true);
    // Not bent at all: the fretted E4 is not the target.
    const flat = render([{ atS: 1, string: 4, fret: 5 }], 'amp', 2);
    expect(run(flat, [target('b', [66])]).some((x) => x.heard)).toBe(false);
  });

  it('hears a hammer-on note without a new pick (attack: false)', () => {
    // The synth picks it, but the target only asks for the pitch to arrive.
    const x = render([{ atS: 1, string: 3, fret: 4 }], 'amp', 2);
    const r = run(x, [target('h', [59], { attack: false, fromFrame: 0.8 * SR })], false);
    expect(r.filter((x) => x.heard && x.id === 'h')).toHaveLength(1);
  });

  it('counts any pick for a dead note (no pitch)', () => {
    const x = render([{ atS: 1, string: 2, fret: 0 }], 'amp', 2);
    const r = run(x, [target('x', [])]);
    expect(r.filter((x) => x.heard && x.id === 'x')).toHaveLength(1);
  });
});

describe('single notes: a melody in play-along windows', () => {
  it('finds each note of Ode to Joy at its time, on the amp and the mic', () => {
    // E E F G G F E D (high E and B strings), 2 notes a second.
    const melody: [number, number][] = [
      [5, 0],
      [5, 0],
      [5, 1],
      [5, 3],
      [5, 3],
      [5, 1],
      [5, 0],
      [4, 3],
    ];
    for (const kind of ['amp', 'mic'] as const) {
      const plucks = melody.map(([s, f], i) => ({ atS: 1 + i * 0.5, string: s, fret: f }));
      const x = render(plucks, kind, 6);
      const targets = plucks.map((p, i) =>
        target(`e${i}`, [OPEN[p.string]! + p.fret], {
          fromFrame: Math.round((p.atS - 0.2) * SR),
          toFrame: Math.round((p.atS + 0.2) * SR),
        }),
      );
      const r = run(x, targets, false, kind === 'mic' ? 'mic' : 'usb-amp');
      const hits = r.filter((x) => x.heard);
      expect(hits.length, kind).toBe(melody.length);
      for (const h of hits) {
        const i = Number(h.id!.slice(1));
        expect(Math.abs(h.frame - plucks[i]!.atS * SR), `${kind} ${h.id}`).toBeLessThan(0.02 * SR);
      }
    }
  });
});

describe('single notes: accuracy table (amp and mic)', () => {
  it('hears the expected note and not its neighbours or octaves', () => {
    const rows: string[] = [];
    for (const kind of ['amp', 'mic'] as const) {
      let heard = 0;
      let cases = 0;
      let falseHeard = 0;
      let wrongCases = 0;
      for (let s = 0; s < 6; s++) {
        for (const fret of [0, 2, 5, 7]) {
          for (const seed of [1, 2]) {
            const midi = OPEN[s]! + fret;
            const x = render([{ atS: 1, string: s, fret }], kind, 2, seed * 31 + s * 7 + fret);
            const input = kind === 'mic' ? 'mic' : 'usb-amp';
            cases++;
            if (run(x, [target('n', [midi])], false, input).some((r) => r.heard)) heard++;
            // Expecting a semitone up, a semitone down, or (low strings) an octave away.
            const others = [
              midi + 1,
              midi - 1,
              ...(s <= 1 ? [midi + 12] : []),
              ...(midi >= 52 ? [midi - 12] : []),
            ];
            for (const m of others) {
              wrongCases++;
              if (run(x, [target('n', [m])], false, input).some((r) => r.heard)) falseHeard++;
            }
          }
        }
      }
      rows.push(
        `${kind}: heard ${heard}/${cases} (${((100 * heard) / cases).toFixed(1)}%), ` +
          `false "heard" ${falseHeard}/${wrongCases} (${((100 * falseHeard) / wrongCases).toFixed(1)}%)`,
      );
      expect(heard / cases, kind).toBeGreaterThanOrEqual(0.9);
      expect(falseHeard / wrongCases, kind).toBeLessThanOrEqual(0.05);
    }
    console.log(`Single notes (synthetic plucks):\n  ${rows.join('\n  ')}`);
  }, 180_000);
});
