# Guitar learning app: implementation plan

6 December 2026. Based on `guitar-app-research-v2.md` and the design canvas (https://claude.ai/artifact/LJg8WMHzXT7XoTDnyTgRCy).

**What we are building:**

- A private Windows desktop app for two players on two PCs.
- It listens to an electric guitar through a Fender Mustang LT25 over USB, or to any guitar through a microphone.
- It teaches chords with a repeat-until-done drill and scores practice against Guitar Pro songs.

**Order of work:** the riskiest unknowns are tested first (audio capture, Guitar Pro conversion, chord detection). Then come the screens that are useful on their own, earliest first: chords, then songs.

---

## 1. Stack

| Layer | Choice | Why |
|---|---|---|
| Shell | Electron, scaffolded with electron-vite | Pinned Chromium, so audio behaves the same on both PCs. Everything stays in TypeScript. |
| UI | React + TypeScript, plain CSS variables | The colours, type and spacing from the design become CSS variables (design tokens). No component library is needed for 8 screens. |
| Audio capture | `getUserMedia` + AudioWorklet | Speech processing switched off (see 4.1). Frames go to a Web Worker by `postMessage`. |
| Pitch | `pitchy` (MIT, McLeod) | Single notes |
| Features | Our own FFT/CQT in the worker. `Meyda.extract()` only where it saves time. | Meyda's built-in analyser uses the deprecated ScriptProcessorNode, so we don't use it. |
| Theory | `tonal` (MIT) | Note names, intervals, chord spelling |
| Scores | `@coderline/alphatab` + `@coderline/alphatab-vite` (MPL-2.0) | Guitar Pro parsing, synth, metronome, count-in (its tab drawing is not shown; see M4) |
| Storage | JSON files in Electron's `userData` folder, one folder per player, atomic writes | Easy to back up and inspect |
| Tests | Vitest (logic and detection on recorded fixtures), Playwright for Electron (smoke tests) | |
| Packaging | electron-builder, NSIS installer | Installed by hand on both PCs |

**Not used:**
- pitchfinder (GPL)
- Essentia.js and Basic Pitch (no releases since 2021 and 2022)
- Tone.js (alphaTab already covers playback)
- Any native audio module, unless milestone 0 shows jitter that breaks scoring. If it does, try `audify` first.

---

## 2. Architecture

```
Main process (Electron)
  ├─ window, menus, file dialogs (Guitar Pro import)
  ├─ media permission handler (setPermissionRequestHandler)
  ├─ store: profiles/, devices.json, progress/*.json, songs/*
  └─ IPC: store.read/write, file.open, app.version

Renderer (React)
  ├─ screens/  Home, Setup, Chords, ChordDrill, OneMinute, Import, Play, Results
  ├─ practice/ engines: chordDrill, oneMinute, songWait, songAlong, scoring
  ├─ music/    chord library, tunings, score → expected events
  └─ audio/    AudioContext, input manager, output routing, clock

AudioWorklet (capture.worklet.ts)
  └─ copies 128-sample blocks into 2048-sample frames (hop 512) → posts to the worker

Detection worker (detect.worker.ts)
  ├─ level / noise floor / clipping
  ├─ pitch (pitchy) with an octave check for the low strings
  ├─ onsets (spectral flux, adaptive threshold)
  ├─ chroma + chord template match (root and 3rd weighted, 2 stable frames)
  └─ per-string presence check for a known fingering
```

**Clock rule:** the capture AudioContext's `currentTime` is the master clock. Every event the app hears carries a timestamp in that clock, adjusted by the calibration offset for the current input and output pair. alphaTab plays audio but does not drive scoring. The expected events are built once, at import.

---

## 3. Data model (core types)

```ts
type StringIndex = 0 | 1 | 2 | 3 | 4 | 5;          // 0 = low E … 5 = high E

interface ChordShape {
  name: string;                 // "Am"
  frets: (number | null)[];     // null = muted, 0 = open; low E → high E
  fingers: (number | null)[];   // 1 = index … 4 = pinky
  tips: {
    stringMissed: Record<StringIndex, string>;    // likeliest finger fault per string
    extraString: string;
    soundsLike: { name: string; fix: string; string: StringIndex }[];
  };
}

interface ExpectedEvent {
  id: string;
  timeMs: number;               // from the start of the unrolled song
  durationMs: number;
  kind: 'note' | 'chord';
  notes: { string: StringIndex; fret: number; midi: number }[];
  attack: boolean;              // false for ties, hammer-ons, pull-offs, slides
  scorePitch: boolean;          // false for dead notes
  bar: number; pass: number;    // bar index and which time through repeats
}

interface InputProfile {
  deviceId: string; label: string; kind: 'usb-amp' | 'mic';
  sampleRate: number; channels: number;
  latencyMs: number; jitterMs: number;          // from calibration
  noiseFloorDb: number; clarityGate: number;    // from setup
  timingWindowMs: number;                       // ±80 USB, ±120 mic to start
  output: 'headphones' | 'speakers';             // the LT25 is input-only over USB (spike 1)
}

interface ChordProgress { name: string; bestPerMinute: number; cleanRate: number; state: 'new' | 'learning' | 'mastered' | 'locked'; }
```

The chord library starts with the data already checked in the design (A, D, E, Am, C, G), then adds Em and Dm. The order of the chord path is A, D, E, Em, Am, Dm, C, G.

**Added 7 December 2026 (owner request), on top of the path above:**

1. **"First four" set, key of G: G, D, Em, C.** These are offered as a ready-made drill set ("G, D, Em, C") for the classic four-chord songs. G, D and C already exist; Em is 0 2 2 0 0 0, with the middle finger on the A string and the ring finger on the D string, both at fret 2.

2. **Power chords**, a new chord path stage after the open chords. Frets are listed from the thickest string to the thinnest; × = don't play.

   | Chord | Frets | Fingers |
   |---|---|---|
   | F5 | 1 3 3 × × × | index on the thickest string, fret 1; ring and little on fret 3 |
   | Bb5 | × 1 3 3 × × | same shape, one string thinner (index on the A string) |
   | Ab5 | 4 6 6 × × × | the F5 shape slid up to fret 4 |
   | Db5 | × 4 6 6 × × | the Bb5 shape slid up to fret 4 |

   - **Drill set:** "F5, Bb5, Ab5, Db5". It's the chord set the owner wants from the *Smells Like Teen Spirit* lesson. The song itself is copyrighted: the app teaches these shapes and changes. To play the song, the owner imports their own Guitar Pro file.
   - **Detection:** a power chord has only the root and fifth, so it has no major/minor third. Check that the 2–3 expected notes are heard, and that the other strings stay quiet (the "extra string" check).
   - **Tips:**
     - Mute the unused strings with the underside of the index finger.
     - Palm muting.
     - "Keep the shape, slide the hand" for the moves between fret 1 and fret 4.
   - **Design:** the chord box needs a starting-fret label ("fret 4") for shapes that don't start at the nut. The chord drill and one-minute changes work as they are.
   - **Milestone:** M3. Add the shapes to the chord library and the "power chords" stage to the Chords path screen.

---

## 4. Milestones

Sizes are rough, for one developer working evenings: **S** about 1 week, **M** about 2 weeks, **L** about 3 to 4 weeks.

### M0. Spikes (M). Settle the unknowns before building screens

Each spike is a throwaway page in Chrome on localhost and ends with a written result.

1. **Capture on both inputs.** *Done 6 December 2026: passed. The LT25 sends the processed (post-preset) signal, mono as two identical channels, 48 kHz, and is input-only. The USB level is usable after raising USB GAIN (clean peak −38 dB, digital silence when idle). Windows doesn't filter the mic. The mic arrives about 47 ms after USB. A note's end can't be read from the level, so score onsets and pitch. See `spikes/01-capture/RESULTS.md`.*
   - Open the LT25 and the laptop mic at the same time with `echoCancellation`, `noiseSuppression`, `autoGainControl` and `voiceIsolation` all false.
   - Log `getSettings()` for each.
   - Record a clean preset, a reverb preset, and an acoustic guitar through the mic, and save them as test fixtures.
   - Run the held-note decay test on the mic.
   - Questions to answer:
     - Is the USB signal dry or processed?
     - What sample rate and how many channels?
     - Does the amp's speaker stay live while USB is streaming?
2. **Guitar Pro to expected events.** *Done 6 December 2026: passed. See `spikes/02-gp-conversion/RESULTS.md`.*
   - Load three files:
     - one with repeats and alternate endings
     - one with tempo changes
     - one with a capo or a non-standard tuning
   - Walk `tickCache.masterBars` in order and convert ticks to ms with a tempo map. Dump `ExpectedEvent[]` as JSON.
   - Compare bar start times against alphaTab's own playback position. Target: within 10 ms.
3. **Clock alignment.** *Page built 6 December 2026 (`spikes/03-clock`, http://localhost:5175). It runs a 1-minute speaker test (system only) and a 2-minute play-along (amp and mic together). Waiting for the recordings.*
   - Play the alphaTab metronome, pluck on the beat for 2 minutes, and measure how the offset is spread. Do this for each input.
   - Target: jitter (standard deviation) under 10 ms on USB and under 20 ms on mic.
   - If it fails, run the `audify` experiment.
4. **Chord check on recordings.**
   - Record each of the 6 chords played clean, then with one string muted, then with an extra string ringing, on both inputs.
   - Prototype the per-string presence check (see 5.2).
   - Target on USB: at least 90% right on "clean vs not clean", and at least 80% on naming the missing string.

**Exit:** a short write-up of the results. Any spike that fails changes the plan before M1 starts.

### M1. App skeleton (S)

- electron-vite project, React + TS, ESLint + Prettier, Vitest.
- Design tokens from the canvas as CSS variables:
  - colours: ground `#101217`, surface `#1B1F28`, amber `#F5B544`, cyan `#56D4E8`, rose `#FF7A90`
  - fonts: Space Grotesk and Inter, bundled locally
- Routing between the 8 screens, the top navigation, and the profile switcher (Player 1 / Player 2).
- Store layer in the main process with typed IPC.
- **Exit:** the app installs and runs on both PCs and switches between profiles, with empty screens.

### M2. Audio setup (M)

- **Input manager:**
  - list devices
  - persist the chosen device ID per PC
  - open the stream with processing off
  - re-check `getSettings()` when devices change
  - handle the USB amp being unplugged: pause and offer the mic
- **Setup screen, 3 steps:**
  1. Choose the input, or detect it automatically. Strum and pick the input whose signal rises most above its noise floor, with good pitch clarity, preferring a device name that includes "Mustang" or "Fender".
  2. Level and problems. Show only problems: reverb on the preset, room noise, weak low E. In mic mode, ask about headphones.
     - For the amp, a USB level check: "set USB GAIN in the amp's Settings menu until a hard strum reaches the green zone". Warn below −40 dB peak. Check again when the level jumps, because each preset changes it.
     - Capture mono (`channelCount: 1`).
     - If Windows has the amp's input ("Internal AUX Jack (Mustang LT 25)") disabled, say how to enable it.
     - Suggest a clean preset with little reverb for practice: the USB signal includes the preset, and reverb tails blur note detection.
  - Name strings by thickness and position everywhere ("the thickest string, nearest your face"), with a picture. Spike 1 showed how easily "low E" and "A" get mixed up.
  3. Latency calibration: 8 clicks, then save `latencyMs` and `jitterMs` for this input and output pair.
- **No tuner.** Decided 6 December 2026: the players don't want a tuning step or screen.
  - Detection allows about ±35 cents per string, so a slightly out-of-tune guitar still counts.
  - If the same string is far off all session, show one line on the practice screen, for example: "Your thinnest string sounds out of tune. A free tuner app on your phone can fix it."
- **Ready pill on Home:** shows input and signal, and turns into a warning when something is wrong.
- **Exit:** both players can set up either input on both PCs. Calibration jitter is within the M0 targets.

### M3. Chord practice (L). First real learning value

- **Chord library** with shapes, fingers and tips for A, D, E, Em, Am, Dm, C and G.
- **Detection in the worker** (see 5.2): per-string presence, extra strings, chord quality, and change timing.
- **Chord drill engine.** A state machine that moves through these steps by itself:
  1. String check: pick each string until all six are heard twice.
  2. Hold: 4 bars of clean strums on the click.
  3. Changes: pairs, with the anchor or guide finger highlighted.
  4. Mix: the chords on repeat until the player presses "I'm done".
  - Option: "move on when clean" or "on the beat".
  - Speed: 50 / 75 / 100%.
  - A streak of 10 clean strums in a row.
- **UI:**
  - the chord lane, showing fret numbers per string
  - the finger diagram with the status of each string
  - one feedback sentence per strum, using the "not heard" wording
- **One-minute changes:** auto-count with ± correction, a personal best per pair, and 60 a minute counts as mastered.
- **Chords page:** today's drill (weakest chord, then the slowest pair, then a mix), the chord path (unlock the next chord at 30 changes a minute), and "Pick my own chords" (up to 4).
- **Songs you can play now:** based on the player's mastered chords (section 9.1). Bundled public-domain lessons (section 9.6) start with Ode to Joy and When the Saints.
- **Exit:** a player can learn A, D and E from scratch using only the app. False "not heard" results stay under 1 in 20 on clean strums over USB.

### M4. Songs (L)

- **Import:**
  - Open a Guitar Pro file with the file dialog and copy it into the profile's songs folder.
  - Parse it with `ScoreLoader` and build `ExpectedEvent[]` with the M0 converter.
  - Detect tuning and capo. If a song needs a different tuning (such as Drop D), say so on the import screen, since the app has no tuner.
  - Pick the part to play; the other tracks become backing on alphaTab's synth.
  - Difficulty: chords only / simplified / full part, as transforms on the event list.
- **Conversion rules** (from the review, section 4.3), each with a unit test against a fixture file:
  - ties, hammer-ons, pull-offs and slides: score the pitch only, no new attack
  - bends and pre-bends: score the target pitch
  - harmonics, dead notes and palm mutes: special handling
  - let-ring notes
  - grace notes
  - swing and triplet feel
  - pickup bars
- **Practice screen:**
  - **Fretboard view, not tab** (decided 6 December 2026: the players don't read tab). alphaTab still loads, converts and plays the song, but nothing it draws is shown. The screen has:
    - a strip of the section's bars, showing the chords, how you did and where you are
    - a big chord box, "Hold C", with finger numbers, and the string to pick now highlighted and labelled by thickness
    - the pick order as six chips, each a tiny string picture plus "fret 3" or "open"
    - a small preview of the next chord
    - We build this ourselves from `ExpectedEvent[]`. A chord name per bar comes from the file's chord symbols, or from the notes when there are none.
  - Tab view could come later as an option ("learn to read tab"), not the default.
  - wait-for-me mode (pause until the expected note or chord is heard) and play-along mode
  - section loop, speed, and a Sound menu (metronome, count-in, backing volume)
  - one feedback sentence
  - a mic-mode banner
- **Results:** score, per-bar state, one coaching tip (the most common error by bar), and "practise the weak bars slower".
- **Exit:** both players can import a Songsterr or Ultimate Guitar Guitar Pro file and practise the verse in wait mode. A bad tab rhythm does not block progress.

### M5. Progress, polish, packaging (M)

- A Progress screen: practice minutes per day, chord best scores over time, song bests.
- Home's "today's plan" generator, which puts chords and a song into about 15 minutes.
- Backups: export and import a profile folder as a zip.
- An installer for both PCs. Updates are installed by hand.
- An accessibility pass: keyboard navigation, focus states, and contrast checked against the design rules.
- **Exit:** both players use it for a week without needing help.

---

## 5. Key algorithms

### 5.1 Single notes (songs)

- Use 2048-sample frames with a 512-sample hop at 48 kHz.
- Run pitchy, accepting a result only when clarity is at least 0.9 and the level is above the noise floor plus 12 dB.
- On the low E and A strings, check whether half the detected frequency is also strongly present, to catch octave errors.
- **Wait mode:** the expected pitch is known, so ask "is the expected pitch present?" (±40 cents) rather than "what pitch is this?".
- **Timing error** = onset time − expected time − `latencyMs`. Mark it on time, early or late against `timingWindowMs`.

### 5.2 Chords with a known fingering

1. Detect the onset (spectral flux). Analyse a window from 80 to 400 ms after it, using a 4096 or 8192 FFT, or a CQT at 3 bins per semitone.
2. For each string the shape expects, compute its sounding pitch: open-string MIDI + fret. Measure the energy at its fundamental and at the 2nd and 3rd harmonics (±30 cents), relative to the noise floor.
   - Above threshold: **heard**.
   - Below threshold: **not heard**.
   - If another expected string has a harmonic on the same bin: **unsure**. Never report an unsure string as a fault.
3. For each muted string, check for energy at its open pitch. If found: **extra string**.
4. Compare chroma against chord templates, weighting the root and the 3rd. A different best match with a clear margin means **sounds like X**.
5. Accept a strum as clean only after 2 stable matching frames.
6. Pick one sentence, in this priority order:
   1. sounds like another chord
   2. string not heard
   3. extra string
   4. clean

   Use the tip text from the chord library.
7. **Change time** = from the beat (or the previous clean chord) to the next clean match. This feeds the one-minute counts and the "slow change" coaching tip.

### 5.3 Mic mode differences

- Use the wider timing window and a higher clarity gate.
- If the player chose "speakers": skip analysis frames within ±60 ms of each metronome click, cap the backing volume at 50%, and subtract the backing's known pitch classes from the chroma.
- Keep the held-note decay self-test from Setup available as "Check my microphone" in settings.

---

## 6. Testing

- **Fixtures** (local only, not committed if they contain copyrighted songs):
  - M0 recordings for each chord and fault, on both inputs
  - a small labelled subset of GuitarSet
  - five "nasty" Guitar Pro files: repeats/endings/D.S., tempo changes, ties and bends, capo, Drop D
- **Unit tests:**
  - converter output (unrolled bar count, ms times within 10 ms of alphaTab)
  - chord library integrity: every shape spells its chord, as checked with tonal
  - scoring maths
- **Detection regression:** `vitest run detect` runs every recording and reports accuracy per chord and per fault. It fails if any number drops below the M3 targets.
- **Manual checklist per release:** both PCs, both inputs, headphones and speakers.

---

## 7. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| False "not heard" frustrates players (a common complaint about Simply Guitar and JustinGuitar's app) | High | Report "unsure" rather than "not heard"; accept only after 2 stable frames; a ± correction on counts; thresholds tuned on our own fixtures for each input |
| LT25 USB is processed, and effects blur detection | High | Clean preset prompt in Setup; reverb warning |
| Hidden Windows processing on the mic (Studio Effects, OEM noise suppression) | Medium | Decay self-test; test with `WASAPIRawAudioCapture`; warn with a link to the sound settings |
| alphaTab tempo map or clock drift | Medium | M0 spike; fallback: use alphaTab only for rendering and schedule the metronome ourselves |
| Badly written user tabs | High | Wait mode as the default; "simplified" level; the player can mark a bar as "skip" |
| Scope creep | Medium | Chords (M3) are useful without songs; ship M3 before starting M4 |

---

## 8. Decisions needed from you

1. **App name.** "Fretwork" is a placeholder.
2. **Two PCs.** Keep profiles separate on each PC, or sync a profile folder between them (through a shared cloud folder you already use)? Default: separate, with export/import.
3. **Chord path after G.** Add Em and Dm drills only, or also F (the first barre chord) and power chords for electric?
4. **Songs to start with.** Section 9 recommends a first set of five songs. Confirm them, or swap in your own. The Guitar Pro files have to come from your own Songsterr Plus or Ultimate Guitar downloads.
5. **Lessons.** Is a hand-written lesson path (in alphaTex) in scope, or is "chords + your own songs" enough for version 1?

---

## 9. Songs to learn on

Collected 6 December 2026 from beginner lists by MusicRadar, Guitar World, Gear4music, D'Addario (JustinGuitar lessons), JustinGuitar, Andy Guitar, music2me and Fender. JustinGuitar's and Fender's pages blocked automated reading, so those entries rest on search snippets. Chord sets are the versions most commonly taught; where sources disagree, pick one version per song and record it with the song.

### 9.1 How songs fit the app

- **"Songs you can play now" (add to M3).** Each song is tagged with the chords it needs. Once a player's mastered chords cover a song's chords, the Chords page offers that song as the reward for the chord drill. Songs stay visible but locked until then.
- **Getting the files (M4).** The player downloads Guitar Pro files themselves (Songsterr Plus, or Ultimate Guitar user tabs) and imports them. The app only links out to the song's page.
  - It must never fetch or scrape tabs. Songsterr's site explicitly refuses automated access and says its tabs are licensed.
  - Files stay in the local profile and are never committed to a repo.
- **Bundled lessons.** Public-domain songs (9.6) ship inside the app as our own alphaTex arrangements, so the app works on the first day without any downloads.

### 9.2 Stage 1: A, D, E

| Song | Artist | Chords | Why it's good | Sources |
|---|---|---|---|---|
| Three Little Birds | Bob Marley | A D E | JustinGuitar's Stage 1 play-along; slow, off-beat strum. Several tabs are on Songsterr. | [JG1](https://justinguitar.com/guitar-lessons/fun-play-along-with-a-d-e-bc-117b), [G4M](https://www.gear4music.com/blog/?p=23546) |
| Feelin' Alright | Traffic / Joe Cocker | A D (as taught by JustinGuitar) | Two-chord groove; a good very first song | [D'Addario](https://www.daddario.com/blogs/guitar/your-first-songs-using-a-d) |
| Wild Thing | The Troggs | A D E | Repeating chord riff with rests | [Andy Guitar](https://www.andyguitar.co.uk/videos/top-10-easy-beginner-riffs-for-electric-guitar) |
| Hound Dog | Elvis Presley | A D E (easy version) | Simple strum, quicker changes | JustinGuitar songbook (snippet) |
| Bad Moon Rising | CCR | A D E with capo (JustinGuitar version) | The original key uses D A G, so use the capo version | [JustinGuitar](https://justinguitar.com/songs/BS-121) |

### 9.3 Stage 2: adds Em, Am, Dm

| Song | Artist | Chords | Why it's good | Sources |
|---|---|---|---|---|
| Louie Louie | The Kingsmen | A D Em | One 3-chord loop; a gentle first use of Em | JustinGuitar Stage 2 list (snippet) |
| A Horse With No Name | America | Em, D6/9 | Two easy shapes; the strum is unusual | [G4M](https://www.gear4music.com/blog/?p=23546) |
| Sing | Ed Sheeran | Am Em | Two minor chords; busy percussive strum | [D'Addario](https://www.daddario.com/blogs/guitar/songs-using-am-and-em) |
| Moves Like Jagger | Maroon 5 | Am Em | 16th-note funk strum, so harder rhythm | [D'Addario](https://www.daddario.com/blogs/guitar/songs-using-am-and-em) |

### 9.4 Stage 3: adds C and G

| Song | Artist | Chords | Why it's good | Sources |
|---|---|---|---|---|
| Knockin' on Heaven's Door | Bob Dylan | G D Am C | The most-agreed pick (on 4 lists). Slow 8-bar loop. | [MusicRadar](https://www.musicradar.com/how-to/beginner-guitar-songs), [Guitar World](https://www.guitarworld.com/lessons/10-easy-guitar-songs-for-beginners-and-the-chords-you-need-to-play-them) |
| Talkin' 'Bout a Revolution | Tracy Chapman | G C Em D | One loop for the whole song | [Guitar World](https://www.guitarworld.com/lessons/10-easy-guitar-songs-for-beginners-and-the-chords-you-need-to-play-them) |
| Brown Eyed Girl | Van Morrison | G C D Em | The riffy intro is optional | [G4M](https://www.gear4music.com/blog/?p=23546), [Fender](https://fender.com/articles/chords/guitar-chords-that-sound-good-together) |
| Stand By Me | Ben E. King | G Em C D, capo 2 | Choppy downstrokes. Some sources give C Am F G; use the G version. | [MusicRadar](https://www.musicradar.com/how-to/beginner-guitar-songs) |
| Wonderwall | Oasis | G-family shapes with anchor fingers, capo 2 | Medium; good practice for the anchor-finger idea | [G4M](https://www.gear4music.com/blog/?p=23546) |
| Good Riddance | Green Day | G Cadd9 D Em | Picked intro, then strumming | [G4M](https://www.gear4music.com/blog/?p=23546) |

### 9.5 Electric: riffs and power chords (for the LT25)

| Song | Artist | Technique | Sources |
|---|---|---|---|
| Seven Nation Army | The White Stripes | Single-string riff, then two power chords; the usual first riff | [Guitar World](https://www.guitarworld.com/lessons/10-easy-guitar-songs-for-beginners-and-the-chords-you-need-to-play-them), [Andy Guitar](https://www.andyguitar.co.uk/videos/top-10-easy-beginner-riffs-for-electric-guitar) |
| Smoke on the Water | Deep Purple | 0-3-5 riff on one string, palm muting | [Andy Guitar](https://www.andyguitar.co.uk/videos/top-10-easy-beginner-riffs-for-electric-guitar) |
| Blitzkrieg Bop | Ramones | 3 power chords, steady down-picking | [G4M](https://www.gear4music.com/blog/?p=23546) |
| Smells Like Teen Spirit | Nirvana | 4 power chords plus muted strums | [G4M](https://www.gear4music.com/blog/?p=23546) |
| Brain Stew | Green Day | Slow descending power chords | [Andy Guitar](https://www.andyguitar.co.uk/videos/top-10-easy-beginner-riffs-for-electric-guitar) |

Single-note riffs use the single-note detector (5.1), so they work before the chord detector is finished. Power chords need their own templates in the chord library: root and fifth, no third. The "sounds like" rule (5.2, step 4) must not fire on them.

### 9.6 Public-domain songs to bundle

Arrange each one ourselves from the traditional tune. Later arrangements and recordings are copyrighted (for example The Animals' House of the Rising Sun, Simon & Garfunkel's Scarborough Fair, and Vaughan Williams' Greensleeves). Not legal advice; the statuses below are mainly US-based.

| Song | Chords to use | Teaches | Status source |
|---|---|---|---|
| Ode to Joy | Melody, then C G | First single notes | Beethoven, 1824 ([IMSLP](https://imslp.org/wiki/Symphony_No.9,_Op.125_(Beethoven,_Ludwig_van))) |
| When the Saints Go Marching In | G C D | First G-family song | Traditional ([e-chords PD](https://m.e-chords.com/chords/public-domain/when-the-saints-go-marching-in)) |
| Amazing Grace | G C D, 3/4 | Waltz strum | Newton 1779, tune 1830s ([Hymnary](https://hymnary.org/text/amazing_grace_how_sweet_the_sound)) |
| Happy Birthday | G D C, 3/4 | Useful, short | US settlement 2016 ([Fortune](https://fortune.com/2016/06/27/happy-birthday-to-you/)) |
| Scarborough Fair | Am G C D Em | Minor key, 3/4 | Traditional ballad ([Wikipedia](https://en.wikipedia.org/wiki/Scarborough_Fair_(ballad))) |
| House of the Rising Sun | Am C D F E (F simplified) | 6/8 arpeggios, first F | Traditional, recorded 1933 ([SecondHandSongs](https://secondhandsongs.com/work/6485)) |
| Greensleeves | Am G F E | Fingerstyle, 6/8 | 16th-century tune ([Mutopia](https://sca.uwaterloo.ca/Mutopia/cgibin/piece-info.cgi?id=109)) |

### 9.7 Recommended first test set (M0 and M4)

These five cover every stage of the chord path, both strumming and picking, and the tricky features the Guitar Pro converter must handle:

1. **Three Little Birds**: A D E; off-beat strum; tests chord detection at speed.
2. **Louie Louie**: adds Em; a short repeating loop.
3. **Knockin' on Heaven's Door**: G D Am C; slow; good for the wait-for-me mode.
4. **Seven Nation Army**: single-note riff and power chords on the LT25.
5. **House of the Rising Sun** (our own bundled arrangement): 6/8, arpeggios, repeats, and an F chord. This exercises the converter without needing a downloaded file.

Check before relying on them:
- Whether each song has a Guitar Pro tab on Songsterr. This was confirmed only for Three Little Birds; look the others up by hand.
- The chord versions for Free Fallin' and Stand By Me, where sources disagree.

---

## 10. Suggested first week

1. Create the repo with the M1 skeleton, but leave screens empty.
2. Spike 1 (capture on both inputs) that same evening.
3. Spike 4 (chord check on recordings), using the fixtures from spike 1.
4. Spike 2 (Guitar Pro conversion) at the weekend.

When all four are written up, the main detection and data risks have been tested on real recordings, and the rest is mostly UI work that follows the design.
