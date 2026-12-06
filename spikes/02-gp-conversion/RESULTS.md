# Spike 2 results: Guitar Pro file → expected events

**Run:** 6 December 2026, alphaTab 1.9.0, Node v24 (WSL).

**Verdict: passed.** alphaTab can be used to turn a Guitar Pro file into the app's list of expected notes with times in milliseconds. Repeats, alternate endings, D.S./coda jumps, tempo changes (including changes in the middle of a bar), capo and Drop D all come out right.

## How to run

```bash
cd spikes/02-gp-conversion
npm install
node convert.mjs ../../fixtures/gp/alphatab-test-data/*.gp* ../../fixtures/gp/own/*.atex
```

Each file produces `out/<file>.events.json` and a printed summary.

## Results per file

| File | What it tests | Bars written → played | Notes | Check against alphaTab's MIDI |
|---|---|---|---|---|
| notes.gp3 | Plain notes | 1 → 1 | 1 | 1/1 exact |
| hammer.gp3 | Hammer-ons / pull-offs | 2 → 2 | 8 events | 11/11 picked notes exact |
| bends.gp3 | Bends | 2 → 2 | 3 | 3/3 exact |
| effects.gp3 | Mixed effects (dead, ghost, harmonics, slides, grace, let-ring, strums) | 32 → 32 | 94 events | 98 exact + 6 strummed (≤ 31 ms) of 104 |
| repeat-close-alternate-endings.gp5 | Repeats and 1st/2nd endings | 5 → 9 (order 1 2 1 3 4 1 2 1 5) | 9 | 9/9 exact |
| directions.gp5 | D.S. / coda / fine | 19 → 25 (order 1–6, 1–6, 7–19) | no notes in file | bar order only |
| beat-tempo-change.gp | Tempo changes inside bars (120 → 60 → 100 → 120 → 121) | 4 → 4 | 21 | 21/21 exact |
| tuning-alteration.gpx | Non-standard tuning | 1 → 1 | no notes in file | tuning read as D#2 G#2 C#3 F#3 A#3 D#4 ("Tune down ½ step") |
| full-song.gp5 | Real 4-minute multi-track song (11 tracks) | 96 → 96 | 485 events on the acoustic guitar track | 437 exact + 36 strummed (≤ 79 ms) of 473 |
| own/capo-dropd.atex | Capo 2 + Drop D (written by us in alphaTex) | 2 → 2 | 6 | 10/10 exact; pitches checked by hand |

The bar start times from our tempo map (built only from `tickCache.masterBars[].tempoChanges`) match the tempo map in alphaTab's generated MIDI to **0 ms** in every file. The target was within 10 ms.

**Limitation:** this compares against the MIDI that alphaTab's player follows, not against audio coming out of the player. Measuring the live playback position against our clock is spike 3's job.

## What we learned (rules for the real converter)

1. **Walk `tickCache.masterBars` in order.** It contains one entry per bar *per pass*, already in playing order. Never use `getMasterBarStart()` / `getBeatStart()`, which only return the first pass.
2. **Times inside a bar are relative.** `MasterBarTickLookup.start` is an absolute tick, but `BeatTickLookup.start` and `BeatTickLookupItem.playbackStart` are relative to that pass of the bar. Absolute beat tick = `masterBar.start + item.playbackStart`. (The first version of the script got this wrong; the MIDI cross-check caught it.)
3. **Sort tempo changes.** A bar's `tempoChanges` can come out of order (seen in full-song.gp5), so sort by tick before building the tick → ms map.
4. **Strings:** `note.string` 1 is the lowest string, so the app's index is `string - 1`, with 0 = low E.
5. **Pitch:** `note.realValue` is the sounding pitch and already includes the capo (tuning + capo + fret). `note.fret` is relative to the capo, as written in the tab. Verified with Capo 2 + Drop D.
6. **Strings that aren't picked again:** treat these as "no new attack" and score the pitch only:
   - ties
   - hammer-ons and pull-offs
   - legato-slide destinations (`note.slideOrigin.slideOutType === Legato`)
   - slur destinations

   alphaTab's MIDI still contains a NoteOn for hammer-on destinations (the synth needs it), so don't use MIDI NoteOns to decide what to score.
7. **Strummed chords are spread out.** alphaTab spreads the strings of a strummed beat over up to about 80 ms. Expected chord times should be the beat start, and the timing window for a chord has to allow for the strum.
8. **Picking the player's track:** a voice or keyboard track also reports a 6-string tuning. Pick tracks with a GM guitar program (24–31) that show tablature and contain notes, and let the player choose in the Import screen.

## Not covered yet

- **Real Songsterr or Ultimate Guitar files.** Run the same script on your own downloads when you have them.
- **Notes inside D.S./coda sections.** The test file has no notes, so only the bar order was checked.
- **Bends:** we flag bend notes but don't yet compute the target pitch (needed for scoring in M4).
- **Durations:** let-ring and palm-mute note lengths are taken as written, which is good enough for wait mode. Play-along scoring may need alphaTab's adjusted durations.
- **Grace notes:** the grace notes in effects.gp3 matched exactly. Grace notes placed before the beat haven't been tested.

## Files

- `convert.mjs`: the converter and checks (throwaway spike code; the real version is written in M4)
- `inspect.mjs`: lists tracks, programs and note counts
- `atex.mjs`: loads an alphaTex file and prints pitches
- `out/*.events.json`: converted output for each test file
