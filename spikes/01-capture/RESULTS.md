# Spike 1 results: amp and microphone capture

**Status: passed (6 December 2026).** Chrome 158 on Windows 11. Inputs: Mustang LT25 over USB, and a Logitech Brio 300 webcam microphone.

- First run at 19:00. Redo of the amp takes at 21:05, after raising USB GAIN.
- The automatic analysis is in `recordings/report.json`. The redo report only holds the redone takes; the first run's figures are kept below.
- Offline checks:
  - `node test/inspect-wavs.mjs`: levels, spectra and the amp/mic offset
  - `node test/stop-tails.mjs <wav>`: what happens after a palm stop
  - `node test/reanalyse.mjs <wav>`: re-runs the page's current analysis on a saved file

## Answers

| Question | Answer | Evidence |
|---|---|---|
| Does Windows see the LT25 as an input? | **Yes, as "Internal AUX Jack (Mustang LT 25)"**, using Microsoft's built-in USB audio driver. On this PC it was **disabled** in Windows sound settings and had to be enabled. | Windows device list; the page found it once it was enabled |
| What format does the LT25 send? | **48 kHz, 16-bit. Mono, sent as two identical channels.** | `getSettings()`; L and R are bit-identical in every take |
| Is the LT25 also a playback device? | **No.** Backing tracks and the metronome must play through the PC (headphones or speakers). | Your answer |
| Is the USB signal dry or processed? | **Processed: it follows the amp preset.** On the same string, the reverb preset is 14 dB louder than the clean preset (peak −24 vs −38 dB), with a flatter, compressed sustain and a different tone. | Redo takes, both on the thickest string |
| Is the reverb itself in the USB signal? | **Probably, but not proven.** After a palm stop, both presets drop only about 12–15 dB fast, then fade slowly for over 1.5 s. A dry, fully muted string would fall to the floor within about 0.1 s. Either the clean preset has some reverb too, or the palm stop wasn't complete. | `test/stop-tails.mjs` |
| Is the USB level good? | **Usable now.** Clean preset peaks at −38 dB, about 55 dB above the floor, and every note was named correctly (E2 within ±9 cents). Still well below the −12 dB target, so raise USB GAIN a little more if the amp allows. (First run: −67 dB, too low.) | amp-clean report |
| Noise on the USB input | **None when idle.** The silence take is at −90 dB, which is the 16-bit floor (digital silence). The reverb preset adds a little noise while playing (floor −80 dB). | amp-silence, amp-reverb |
| Did Chrome switch speech processing off? | **Yes, on both inputs.** echoCancellation, noiseSuppression and autoGainControl are all false; voiceIsolation isn't supported on either device. | `getSettings()` / `getCapabilities()` |
| Is Windows filtering the mic? | **No.** The page's automatic decay test, re-run on the first-run held note: smooth fade (−7.6 dB/s, then −4.1 dB/s), biggest sudden drop 1.3 dB. Verdict: no hidden processing. | `test/reanalyse.mjs mic-held--mic.wav` |
| Mic quality (Brio 300 webcam) | **Usable but poor.** Noise floor around −50 dB peak. It barely picks up the fundamental: the 4th harmonic was 15 dB louder than the fundamental, so the page's quick pitch check misnamed one note (F4 −44 cents). | mic-guitar spectrum |
| Mic delay compared with USB | **About 47 ms later.** | Cross-correlation over 3 plucks in both-plucks |
| Amp speaker on during USB? | Not answered. It doesn't affect the app. | |

## Other findings

- **The fundamental is weak on USB too.** On the thickest string, the 2nd harmonic was 4–10 dB louder than the fundamental in every clean note. The McLeod detector still named every note correctly, but simple "loudest peak" pitch checks would be an octave off.
- **The note's end can't be read from the level.** The tail after a stop lasts over 1.5 s on both presets. The app should score attacks (onsets) and pitch, not when a note stops. "Let it ring" and "stop the string" exercises shouldn't be scored.
- **One false onset on the reverb preset** (a 95 ms blip 0.4 s before the first real note). Onsets need a short pitch-stability check before they count.

## Surprise finding: string names

In the first run, the "low E" takes were played on the **high E** (329 Hz), and the "A string" take on the **G string** (196 Hz). That's a very common beginner mix-up: "low" means low pitch (the thickest string), not the string nearest the floor. Once the instructions said "thickest string", the redo was played on the right string.

**What this means for the app:** never rely on string names alone. Every instruction should name the string by thickness and position ("the thickest string, nearest your face") and highlight it on a picture. The tuner and the string check can also confirm which string was actually played, and say so kindly.

## What changes in the plan

1. **Setup gets a USB level step for the amp:** "Set USB GAIN in the amp's Settings menu so a hard strum reaches the green zone". Warn when peaks stay below −40 dB. The level changes by about 14 dB between presets, so check it again when the input suddenly gets quieter or louder.
2. **Suggest a clean preset with little reverb for practice.** Reverb and compression make the note detection harder, and the USB signal includes the preset.
3. **Record mono** (`channelCount: 1`) from both inputs. Both send the same signal twice.
4. **The amp can't play the backing track.** Output is PC headphones or speakers only.
5. **Pitch detection must not trust the loudest peak.** Use McLeod (pitchy) on USB. On the mic, check "is the expected note there?" using its harmonics, with an octave check.
6. **Score onsets and pitch, not note ends.** Onsets need a short pitch-stability check.
7. **Timing offsets per input are real and large:** about 47 ms between the webcam mic and USB here. Per-input calibration stays required.
8. **Name strings by thickness and position**, with a picture.
