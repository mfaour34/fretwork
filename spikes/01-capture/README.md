# Spike 1: amp and microphone capture

A page that opens the Mustang LT25 (USB) and a microphone with Chrome's speech processing switched off. It records seven short guided takes and measures what came in. It answers the open questions from the plan:

- Does the USB signal carry the amp's effects (processed) or not (dry)?
- What sample rate and how many channels does the LT25 send?
- Does the amp's speaker stay on while USB is in use?
- Is Windows still filtering the microphone behind our back?
- How much later does the mic hear a note than the USB input does?

About 20 minutes of your time.

## Start it

In a WSL terminal:

```bash
cd /mnt/c/Users/mohdf/Documents/guitar-app/spikes/01-capture
node server.mjs
```

Then open **http://localhost:5174** in Chrome on Windows. Recordings and the report are saved straight into `spikes/01-capture/recordings/`.

## What you'll do

1. **Find your inputs.** Plug in the LT25 by USB and switch it on. Click the button, then **Allow** when Chrome asks for the microphone. The page guesses which input is the amp and which is the mic; correct it if needed.
2. **Open selected inputs.** Strum and watch the meters. Check that "speech processing" shows **off** for both.
3. **Record the takes, in order.** Each take counts in from 3 and records for a fixed time:

   | Take | You play | It tells us |
   |---|---|---|
   | Amp · silence | Nothing, hand on the strings | USB noise floor |
   | Amp · clean | Low E, ring 1 s, stop with palm, three times | Pitch, level, how long a note rings |
   | Amp · reverb preset | The same, on a preset with lots of reverb/delay | **Dry or processed USB.** If the reverb tail shows up, the USB signal is processed |
   | Mic · silence | Nothing | Room noise through the mic |
   | Mic · low E notes | The same three low E notes | Whether the mic hears the low E well |
   | Mic · one held note | Open A string once, let it fade | **Hidden Windows processing.** A natural fade is fine; a sudden cut or a flat level is not |
   | Amp + mic · 4 plucks | 4 sharp plucks, mic near the amp speaker | **How much later the mic arrives** than USB |

4. **Answer the three questions** at the bottom and click **Save report**.

Then tell me it's done. I'll read `recordings/report.json` and the WAV files and write up the results.

## If something goes wrong

- **The LT25 isn't in the list:** Windows may have its recording input switched off. On this PC it's called **"Internal AUX Jack (Mustang LT 25)"**. Turn it on in Settings › System › Sound › All sound devices (input devices), or in the old Sound control panel (Recording tab › right-click › Show Disabled Devices › Enable). Then reload the page.
- **No sound from the LT25 input:** check the amp's USB GAIN in its Settings menu (the physical gain knob doesn't change the USB level), and that Fender Tone isn't holding the device.
- **"Speech processing NOT fully off" or the held-note test says "noise gate" / "automatic gain":** open Windows Settings › System › Sound › your microphone › turn **Audio enhancements** off (and Windows Studio Effects, if listed), then reload the page and redo the mic takes.
- **Clipped samples:** turn the USB gain down and redo the take.
- **Port in use:** run `PORT=5175 node server.mjs` and open http://localhost:5175.

## Files

- `server.mjs`: serves the page and saves uploads into `recordings/` (local only, no dependencies)
- `public/`: the page (`index.html`, `app.js`, `capture-worklet.js`)
- `test/analysis.test.mjs`: checks the analysis on simulated guitar signals. Run with `node test/analysis.test.mjs`.
