# Guitar learning app: research notes, revision 2

Revised 6 December 2026. This builds on `guitar-app-research-review.md` from the same day. It re-checks that review against live sources, settles three of its open questions, and adds a second input path: a microphone, alongside the amp over USB.

Design canvas: https://claude.ai/artifact/LJg8WMHzXT7XoTDnyTgRCy

---

## 1. What changed since the review

| Topic | Review said | Now | Source |
|---|---|---|---|
| Library versions and licenses (pitchy, Meyda, pitch-detection, @audio/mir, @audio/beat, Essentia.js, Basic Pitch, alphaTab, VexFlow, tonal, Tone.js, PixiJS, audify) | As listed | All re-confirmed against the npm registry today. audify latest is 1.10.1 (16 Aug 2025). | registry.npmjs.org |
| pitchfinder | GNU v3 | License field is still "GNU v3". It is still maintained: release 2.3.4 came out 16 Dec 2025. Drop it anyway because of the license. | https://registry.npmjs.org/pitchfinder |
| `@coderline/alphatab-vite` | Mentioned | Confirmed: 1.9.0, MPL-2.0, released the same day as alphaTab 1.9.0. | https://registry.npmjs.org/@coderline%2Falphatab-vite |
| **alphaTab repeats (open question 1)** | Unknown, needs a spike | **Settled from the source code.** See the notes below the table. | https://github.com/CoderLine/alphaTab/tree/develop/packages/alphatab/src/midi (MidiTickLookup.ts, MidiFileGenerator.ts, MidiPlaybackController.ts) |
| alphaTab in Electron | No guide found | There is still no official guide, but real-world use is confirmed. An issue reports alphaTab 1.8.1 running on Electron 40 / Chrome 144 under Windows 11; the bug it reported (an AudioWorklet output race) is fixed. | https://github.com/CoderLine/alphaTab/issues/2561 |
| **Slopsmith vs fee[dB]ack** | "May effectively be one" | **They are one project.** See the notes below the table. | https://github.com/JayMan8-1/slopsmith-desktop , https://github.com/got-feedBack/feedBack-desktop |
| **LT25 USB signal** | Probably processed | Still processed. See the notes below the table. | https://www.manualslib.com/manual/1547905/Fender-Mustang-Lt25.html?page=21 |
| **Meyda and ScriptProcessorNode** | Plausible | **Confirmed.** `meyda-wa.ts` calls `createScriptProcessor`, and there is no AudioWorklet path, so call `Meyda.extract()` on your own frames. Meyda also has no onset detector: build onsets on `spectralFlux`. | https://raw.githubusercontent.com/meyda/meyda/main/src/meyda-wa.ts |

**alphaTab repeats, in detail:**

- `MidiFileGenerator` walks the score through `MidiPlaybackController`. That controller handles repeats, alternate endings, D.C., D.S., Coda, Double Coda and Fine.
- The generator adds one `MasterBarTickLookup` per bar *per playthrough*, in time order. The entries are linked by `nextMasterBar` and `previousMasterBar`.
- `getMasterBarStart()`, `getBeatStart()` and the internal index map return only the first pass.
- **So build the expected-events list by walking `tickCache.masterBars` in order, and never through the index lookups.**
- The spike is still needed for the tempo map and clock alignment, but no longer for repeats.

**Slopsmith and fee[dB]ack, in detail:**

- The got-feedBack org describes itself as "formerly known as Slopsmith".
- The desktop app lives at `JayMan8-1/slopsmith-desktop` and at `got-feedBack/feedBack-desktop`. It is AGPL-3.0: an Electron shell around a headless JUCE 8 engine, built as a Node addon.
- Read it for ideas only and do not copy its code. List it as one project in the references.

**LT25 USB, in detail:**

- USB still carries the amp-modelled tone, with no dry channel. This comes from one secondary source.
- **New from the manual:** only the "USB GAIN" setting in the Settings menu changes the USB level. The physical gain knob does not, and the aux input is not sent over USB.
- The manual says Windows needs Fender's ASIO driver. Fender support says no driver is needed and suggests ASIO4ALL.
- Web Audio uses WASAPI, so the generic class driver is the one that matters. Test without installing anything first.
- Sample rate and channel count are still undocumented. Read them at runtime with `track.getSettings()`.

Everything else in the review stands, including its main conclusions:

- Electron is fine.
- A native audio engine is probably unnecessary.
- Converting Guitar Pro files into expected events is the biggest risk, though settling the repeats question makes it smaller.

---

## 2. New: two inputs, amp over USB and microphone

### 2.1 Why both matter

- **Amp over USB** is the accurate path. It gives a clean signal with no room noise and is best for chords and fast notes. It is the recommended default for electric guitar.
- **Microphone** covers three cases: acoustic guitar, an amp played without a USB cable, and the second PC if the amp is elsewhere. It is less accurate:
  - Room reverb and noise blur onsets and chroma.
  - Sound adds about 3 ms of delay per metre.
  - No published comparison of direct vs mic accuracy turned up, so we will measure it ourselves.

### 2.2 Capturing from a mic without wrecking the signal

- **Request no speech processing.** Ask for `{ echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: 1 }`.
  - In Chrome, `echoCancellation: false` also switches off AGC and Windows ducking.
  - Log `track.getSettings()`, and check it again after any device change.
  - If these filters stay on, Chrome's speech processing fades sustained notes and chords. Sources: discuss-webrtc threads, and the blink-dev intent for `voiceIsolation` (Chrome M123).
- **Windows can still process the signal below Chrome:**
  - In "default mode", a driver may add the laptop maker's own beamforming, noise suppression and AGC. Only "raw mode" is guaranteed clean. Chromium has a `WASAPIRawAudioCapture` feature flag, so test the app with it on and off. https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/audio-signal-processing-modes
  - Windows Studio Effects (Voice Focus, on laptops with an NPU) applies to the whole device. https://learn.microsoft.com/windows/ai/studio-effects
- **Detecting hidden processing:**
  - A small native helper can list the active capture effects (`AudioCaptureEffectsManager` / `IAudioEffectsManager`).
  - A fallback that needs no native code: ask the player to hold one note and check that it decays naturally. If the level holds flat and then drops sharply, something is processing the signal.
- **Laptop mics are weak in deep bass:**
  - This mostly lowers the level of the low E fundamental. McLeod (pitchy) still finds the pitch from the harmonics, but add an octave check for the lowest strings.
  - Band-pass roughly 70 Hz to 5 kHz, and do not high-pass above 70 Hz.
  - Gate on level and use a clarity threshold around 0.9, as chordbook/tuner does with pitchy. https://github.com/chordbook/tuner

### 2.3 Backing track bleed

Fender Play, Simply Guitar, Yousician and Rocksmith all tell mic users to wear headphones and play in a quiet room. None of them documents subtracting its own output. Plan:

1. **Default to headphones in mic mode.** Say so during setup and in a banner on the practice screen.
2. **Reduce bleed if the player uses speakers anyway:**
   - Cap the backing volume.
   - Skip analysis frames around scheduled metronome clicks.
   - Offer a visual metronome.
   - Use the score to discount the backing's known pitch classes from chroma. The app knows what it is playing, which helps here.
3. **Treat echo cancellation as an experiment only.** Chrome M141's `echoCancellation: "all"` also damages the guitar signal.

### 2.4 Settings stored per input

- Each input, and each pairing of input and output, keeps its own latency offset, timing window, and level and clarity gates.
- Suggested starting timing windows: ±80 ms for USB and ±120 ms for mic. Tune both after real tests.

### 2.5 Finding the guitar automatically

No published method exists. Proposal:

1. Open every audio input at once with processing off.
2. Record 2 s of silence to measure each input's noise floor.
3. Ask the player for an open strum.
4. Score each input on three things:
   - how far the signal rises above that input's noise floor
   - the share of frames with clarity above 0.9
   - how well it matches the expected chord
5. Prefer an input whose name contains "Mustang" or "Fender".

If the USB amp is unplugged mid-session, pause and offer to switch to the mic.

---

## 3. Setup and practice flow (what the design shows)

Yousician, Rocksmith+, Fender Play and Simply Guitar all use the same pattern: choose the instrument and input, check the level, check for noise, tune, then calibrate latency. The design follows it, screen by screen:

1. **Input** (Setup, step 1):
   - Two equal cards: "Amp connected by USB" (recommended) and "Microphone".
   - A third option: "Not sure? Strum, and the app finds your guitar".
2. **Level** (step 2):
   - Every input is listed with a live meter. The one that reacts is labelled Guitar.
   - A checks panel differs by path. For the amp: clean preset and USB gain. For the mic: voice filters off, room noise, weak low E, and Studio Effects.
   - An output picker for the backing track and metronome.
3. **Timing** (step 3): eight clicks, and the player plays the low E on each. It shows the delay, the spread and "Stable".
4. **Tuner**:
   - Detects the string automatically.
   - Has tuning presets, including Drop D and E flat.
   - Accounts for a capo when a song needs one.
5. **Home**:
   - Status chips for input, signal and tuning appear on every screen.
   - A "Ready to play" checklist.
6. **Import**:
   - Pick the part to play; the other tracks become the backing.
   - Checks for capo, tuning, repeats, tempo and let-ring notes.
   - Difficulty: chords only, simplified, or full.
   - New songs start in "Wait for me" at 70% speed.
7. **Practice**:
   - Tab with three note states: hit (filled cyan), miss (outlined rose) and play now (amber). The states differ in shape as well as colour.
   - A diagram of the next chord, and an early/late meter.
   - A song map with a loop.
   - Transport controls: speed, metronome, backing volume and count-in.
   - A banner appears when the input is the mic.
8. **Results**:
   - A grid of notes for each bar, and accuracy for each loop.
   - Two specific coaching points.
   - One click to loop the weak bars at a slower speed.

---

## 3a. Chord practice (added later the same day)

### What other products do

| Product | How chord practice works | Feedback on a wrong chord | Source |
|---|---|---|---|
| JustinGuitar | "One Minute Changes": switch one pair of chords for 60 s and log the count. 60 a minute counts as done, and about 30 before moving on. Chord order: A, D, E, then Em, Am, Dm, then C, G. Anchor and guide fingers between shapes. Check a chord by strumming, picking each string, then strumming again. | Its app ("Chord Perfect") counts the changes. Forum users report problems when detection fails. | https://justinguitar.com/guitar-lessons/one-minute-changes-exercise-b1-110 , https://justinguitar.com/guitar-lessons/the-d-chord-bc-111 , https://community.justinguitar.com/t/chord-changes-are-not-being-recognized-or-counted/409513 |
| Yousician | Chord exercises inside lessons. | A string it doesn't hear is marked red. The help text says to check the shape and pick strings one at a time. | https://support.yousician.com/hc/en-us/articles/202893201-Chords-are-not-recognized |
| Fender Play Chord Challenge | Up to 4 chords or a preset, with tempo and metronome. | No audio detection. The player counts their own switches. | https://lausd-instructor.fender.com/hc/en-us/articles/360052280412-Chord-Challenge |
| Simply Guitar | Right/wrong feedback straight away. | Reviews mention false "wrong" results, which block progress. | https://www.guitarchalk.com/simply-guitar-review/ |
| Rocksmith+ | Chord grading was loosened after the beta. | The root and the 3rd weigh most, so minor played for major is caught. | https://www.ubisoft.com/en-us/game/rocksmith/plus/news-updates/1Zcwvdcw0IwhBEYoCGCQtt/rocksmith-dev-diary-february-2022-audio-updates |
| Soundcheck (iOS) | "Chord Check", played string by string. | Each string is reported as clean, muted or buzzing, with one fix per string. | https://apps.apple.com/app/id6780280432 |
| Chordabra (open source) | CQT to chroma, then the closest chord. | Shows a chord only after two matching frames in a row. Names the chord, but gives no detail on what's wrong. | https://github.com/High5Apps/chordabra |

### Our loop (screens: Chords, Chord drill, One-minute changes)

1. **Shape:** a diagram with finger numbers and × / ○ marks.
2. **String check:** pick each string; the diagram marks each one as heard or not heard.
3. **Hold:** strum on the click for four bars.
4. **Changes:** pairs on a slow click, with the anchor or guide finger highlighted.
5. **One-minute changes:** the app counts the changes and the player can correct the count. The personal best is saved, and 60 means mastered. The next chord on the path unlocks at 30.
6. **Mix:** the chosen chords (up to 4) repeat until the player presses Done. A toggle sets when to move on: "when clean" (waits for a clean chord) or "on the beat".

### What the app can detect, given the expected fingering

- **Reliable:**
  - whether each expected string's pitch is present, checked at the exact octave
  - extra notes, such as an open string that should be muted
  - the wrong chord quality, read from the 3rd
  - the timing of a change: from the beat to two stable matching frames
- **Unreliable in a full strum:** a note masked by another string's overtone (in Em, the low E's 2nd harmonic sits on the open D), unison doubles, and buzz. That is why the string-by-string check exists. Show buzz only as "maybe".
- **Wording:** say "Didn't hear the B string", never "wrong", and name the likely finger and one fix. Mark uncertain results "check this", not as a fail.
- **Interleaving:** mixing chords at random helps long-term retention but lowers in-session scores. Use it only after each pair passes. https://pmc.ncbi.nlm.nih.gov/articles/PMC4989027/

---

## 4. Updated first experiments

1. **Capture check on both paths (one evening).** In Chrome on localhost:
   - List the devices.
   - Open the LT25 and the laptop mic at the same time with processing off.
   - Print `getSettings()` for each.
   - Record three takes: a clean preset, a reverb preset, and an acoustic guitar through the mic.
   - Run the held-note decay test on the mic.
2. **alphaTab conversion spike.** Repeats are now known to unroll in `masterBars`. Focus the spike on converting ticks to milliseconds through the tempo map, and on how capo and tuning appear in the note model.
3. **Clock alignment spike.** As described in the review, run once per input.
4. **Auto-detect prototype.** Try the strum-to-find method from section 2.5 on both PCs.

---

## 5. Sources added in this revision

- alphaTab MIDI source: https://github.com/CoderLine/alphaTab/tree/develop/packages/alphatab/src/midi
- alphaTab Electron issue: https://github.com/CoderLine/alphaTab/issues/2561
- Slopsmith desktop: https://github.com/JayMan8-1/slopsmith-desktop
- LT25 manual, USB section: https://www.manualslib.com/manual/1547905/Fender-Mustang-Lt25.html?page=21
- Meyda Web Audio wrapper: https://raw.githubusercontent.com/meyda/meyda/main/src/meyda-wa.ts
- Chrome echo cancellation as master switch: https://groups.google.com/g/discuss-webrtc/c/a1DsB_NKfUg
- Speech processing fading steady tones: https://groups.google.com/g/discuss-webrtc/c/PDZYMzAI-_Y
- voiceIsolation constraint: https://groups.google.com/a/chromium.org/g/blink-dev/c/hPMvCu-3iPA
- echoCancellation modes: https://groups.google.com/a/chromium.org/g/blink-dev/c/x5nfoaUAUWY
- Windows audio processing modes: https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/audio-signal-processing-modes
- Windows Studio Effects: https://learn.microsoft.com/windows/ai/studio-effects
- Capture effects API: https://learn.microsoft.com/en-us/uwp/api/windows.media.effects.audiocaptureeffectsmanager
- chordbook/tuner (pitchy-based tuner): https://github.com/chordbook/tuner
- Fender Play headphones advice: https://play-support.fender.com/hc/en-us/articles/44539103448987
- Simply Guitar recognition tips: https://guitar-help.hellosimply.com/en/articles/5135082-improve-note-recognition-in-simply-guitar
- Yousician audio settings: https://support.yousician.com/hc/en-us/articles/203751452-Game-tab
- GuitarSet paper (mic placement, dataset): https://ismir2018.ismir.net/doc/pdfs/188_Paper.pdf
- Guitar-TECHS dataset (DI, amp-mic, room-mic): https://arxiv.org/html/2501.03720v1
