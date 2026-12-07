# What to try when you're back

M1–M5 are built and each one was checked by a separate agent, but nothing has been played on a real guitar yet. Detection was tuned only on computer-made guitar sounds. This list puts the owner checks from every milestone in a sensible order. Each item points to its milestone note in `docs/milestones/` for the details.

Tell us what went wrong in plain words ("it said I missed the thin string but it rang"). That's all we need.

## 1. Install (10 minutes)

1. Download the installer:
   - Open GitHub → mfaour34/guitar-app → Actions → "Release (Windows installer)".
   - Open the newest run (tag `m5-validated`) and download `Fretwork-Setup-win-x64-…` (about 120 MB). Unzip it.
2. Run `Fretwork-Setup-….exe` on each PC.
   - Windows will warn because the app isn't signed: click **More info**, then **Run anyway**.
   - Check the desktop and Start-menu shortcuts, and the icon. (M5 1)
3. Decide whether **"Fretwork"** stays the name. Renaming later moves the data folder, so it's easiest now. (M1)

## 2. Setup with the amp, then the mic (15 minutes per PC) (M2)

1. **Find the amp:** choose "Amp with a USB cable". It should find the amp as "Mustang LT25 (USB)". "Not sure? Just strum", with the amp and the webcam mic both plugged in, should pick the amp.
2. **USB GAIN:** strum hard with USB GAIN turned down. The "too quiet" box should appear. Raise USB GAIN until it goes away.
3. **Thickest string check:** in step 2, strum the open strings starting from the thickest. Then do it again starting from the 2nd thickest: only the second time should say "Your thickest string sounds weak". (M3 7)
4. **Reverb check:** on a clean preset, strum, let it ring, and stop the strings with your palm, three times. Then do the same on a preset with lots of reverb. The reverb box should appear only for the reverb preset.
5. **8-click calibration:** on the amp (thickest string), then on the mic with headphones on. Write down both numbers; they're in `%APPDATA%\Fretwork\devices.json`. If you have Bluetooth headphones, do it once with them too. If you play through speakers with the mic, do it in that set-up as well.
6. **Unplug test:** unplug the amp's USB cable on Home. The pill should say "Amp unplugged". Plug it back in, and it should return to "Ready · Amp".

## 3. Record test takes (15 minutes): the most useful thing you can do (M3 1–4)

This replaces our guesses with your real guitar:
1. Press **Ctrl+Shift+R** (hidden on purpose) and follow the screen: 33 short takes on the amp with a clean preset.
2. Do them again with a drive preset.
3. Do them once more on the mic.
4. Send us the folders it shows (in `%APPDATA%\Fretwork\test-takes\`).

## 4. Chord practice (M3 5–17)

1. **Learn A, D and E** with the drill at 50%. Note every sentence that seemed wrong for what you played, especially "Didn't hear …" when every string rang.
2. **One-minute changes A↔D:** compare the app's count with your own. Note whether "Extra string rang" appears right after changing to D.
3. **Things that should stay silent:**
   - knocking the guitar body or the desk
   - talking, humming or counting out loud near the mic
   - strumming the moment the drill opens
   - amp hum or a fan running
4. **Things that should be caught:**
   - C strummed with the thickest string ringing should say "Extra string rang" about the thickest string.
   - A finger leaning on a string should say "Didn't hear …", including with hum audible (D string on D, A string on E).
   - On the mic, mute a string a few times and tell us how often it was named.
5. **Slow strums,** down and up (about half a second across): each should count once.

## 5. Songs (M4 1–13)

1. **Import your own files:** open a Guitar Pro file you downloaded yourself (Three Little Birds, Knockin' on Heaven's Door, Seven Nation Army). Check the part it picked, the tuning or capo sentence, the chord names and the tempo.
2. **Wait mode:** practise the verse on the amp, then on the mic. Note any "Not heard yet" after the right note, whether "Skip this bit" was needed, and whether the button is readable.
3. **Wrong chord:** on the mic, strum the wrong chord (G when C is shown). The song should not move on. Also try C5 while F5 is shown, in a power-chord song. (M5)
4. **Play-along:** with headphones, is the backing in time with the clicks? On speakers with the mic, does it ever count the backing as you?
5. **Our songs:** play Ode to Joy (tune) and House of the Rising Sun (picking, easy F). Are the finger pictures clear?
6. **Results:** do the score and tip match how it felt? Try "Practise … slower".

## 6. A week of use (M5 2–7)

1. **Use Home's 15-minute plan daily,** both of you. Tell us when the plan felt wrong, and anything you needed help with.
2. **Practice minutes:** after a practice, Progress should show about the time you actually played.
3. **Backup:** "Save a backup…" on one PC, "Restore from a backup…" on the other. Progress and songs should come across.
4. **Updates:** install a newer build over the old one. Progress should be kept.
5. **Optional:**
   - a keyboard-only run, with no mouse
   - Windows "Animation effects" off: the app should have no moving transitions

## Known limits (so they don't surprise you)

- Detection is tuned on fake guitars. Real takes (section 3) will need some retuning.
- With heavy distortion, fast strums may get no feedback.
- Through the mic, muting a low string often goes unnoticed.
- Singing or whistling a note of the chord while it rings can count as a strum.
- Real tab files may have quirks: whammy-bar notes are ignored, and overfull bars lose their extra notes.
