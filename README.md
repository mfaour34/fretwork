<div align="center">

<img src="build/icon.svg" width="96" alt="Fretwork logo">

# Fretwork

**A guitar teacher for real beginners that listens while you play.**
It teaches chords first, then songs, and shows where your fingers go: no tab, no theory and no tuner.

[![CI](https://github.com/mfaour34/fretwork/actions/workflows/ci.yml/badge.svg)](https://github.com/mfaour34/fretwork/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/mfaour34/fretwork?color=FF8A4C)](https://github.com/mfaour34/fretwork/releases/latest)
[![license](https://img.shields.io/badge/license-GPL--3.0-3F8F5A)](LICENSE)
![platform](https://img.shields.io/badge/Windows-10%20%7C%2011-555)

[**Download the installer**](https://github.com/mfaour34/fretwork/releases/latest) · [Features](#features) · [Getting started](#getting-started) · [Daily practice](#a-days-practice) · [Songs](#songs) · [Build](#building-from-source)

<img src="docs/screenshots/home.png" width="860" alt="Fretwork home screen with today's 15-minute plan">

</div>

---

## Why

Most guitar apps assume you can read tab, tune by ear, and tell for yourself whether a chord rang out cleanly. A real beginner can't do any of that yet. So they strum a muffled chord, can't tell what went wrong, and give up.

Fretwork listens through your amp's USB cable or your computer's microphone. It tells you **one thing at a time**, in plain words:

- *"Didn't hear the thinnest string (high E). Come up onto your fingertip."*
- *"Extra string rang: start your strum on the 5th string."*
- *"That sounded like A minor. Lift your first finger to make it A."*

Everything is shown as finger positions, with **strings named by thickness** ("the thickest string") rather than by number. It never says "wrong", only what it didn't hear. Everything runs on your PC: no account, no internet, no subscription.

It's easy on the eyes too: a warm, light design with soft colours and big round buttons.

## Features

<table>
<tr>
<td width="50%" valign="top">

### 🎸 Chords
- **A path you can see:** four stages (A · D · E, then Em · Am · Dm, then C · G, then power chords for electric guitar), with "You are here", what opens each locked chord in plain words, and the songs that open along the way.
- **Choose what to practise:** tap any chord to see where your fingers go and practise it, or pick the two chords to change between for the drill or one-minute changes.
- **Chord drill:** check each string, hold the chord, change between chords, then mix them, at 40, 60 or 80 beats a minute.
- **One-minute changes:** count how many clean changes between two chords you make in a minute, and change the two chords right on that screen. 30 unlocks the next chord, and 60 means you've mastered it.
- **Per-string feedback:** heard, not heard, extra string, or "sounded like another chord", with the fix for each.
- **Ready-made sets:** "A, D, E", "Am, C, G", "G, D, Em, C" and power chords, or pick your own.

### 📈 Progress
- **A 15-minute plan for each day:** your weakest chord, your slowest change and a song.
- **Practice minutes** per day, counting only the time you actually play.
- **Your best chord changes** over time, and your best score for each song.
- **Two players** on one PC, each with their own progress.
- **Backups:** save a player to one `.zip` and restore it on another PC.

</td>
<td width="50%" valign="top">

### 🎵 Songs
- **Seven songs included:** Ode to Joy, When the Saints, Happy Birthday, Amazing Grace, Greensleeves, Scarborough Fair and House of the Rising Sun, in our own beginner arrangements.
- **Import Guitar Pro files** you already have (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`). Fretwork picks the guitar part, reads the chord names, and tells you in one sentence if the song needs a capo or a different tuning.
- **Three levels:** chords only, simplified, or the full part.
- **Listen first:** hear the part played on a guitar sound while the finger picture follows along. Nothing is judged; then press "Now you try".
- **A good sound bank included:** the guitar in Listen and the backing band use [GeneralUser GS](https://www.schristiancollins.com) by S. Christian Collins, so everything plays offline.
- **Wait for me:** the song stops until it hears the right note or chord. "Skip this bit" gets you past a messy tab.
- **Play along:** the rest of the band plays the backing, in time with the scoring, with a count-in (a metronome is in the Sound menu if you want one).
- **Loop a section** and slow it down. Results show how each bar went, give one tip, and offer "practise the weak bars slower".

### 🎛️ Setup
- Use your **amp over USB** (tested with a Fender Mustang LT25) or **any microphone**.
- **Level check** with plain advice ("turn USB GAIN up"), plus warnings for a weak thickest string or a reverb-heavy preset.
- **Timing check:** play eight clicks so play-along scores are fair. You can skip it.
- **Keyboard friendly:** every screen works with Tab, the arrow keys, Enter and Escape, with a visible focus ring. It's readable at WCAG AA contrast and respects reduced motion.

</td>
</tr>
</table>

### Screenshots

| | |
|---|---|
| <img src="docs/screenshots/drill.png" alt="Chord drill"> | <img src="docs/screenshots/play-chords.png" alt="Song in wait mode"> |
| **Chord drill**: one sentence about what it heard, and the finger picture | **Songs**: hold the chord, pick the string it shows, and the song waits for you |
| <img src="docs/screenshots/play-melody.png" alt="Melody on a fretboard picture"> | <img src="docs/screenshots/one-minute.png" alt="One-minute changes"> |
| **Melodies**: the string to pick is lit up on the finger picture, never tab numbers | **One-minute changes**: the classic beginner exercise, counted for you |
| <img src="docs/screenshots/chords.png" alt="Chords page with the path"> | <img src="docs/screenshots/chords-pick.png" alt="Choosing a chord and a change"> |
| **Chords**: your path through four stages, where you are, and what opens next | **Choose what to practise**: tap a chord to see it, or pick the two chords to change between |
| <img src="docs/screenshots/listen.png" alt="A song in Listen mode"> | <img src="docs/screenshots/progress.png" alt="Progress"> |
| **Listen**: hear the part on a guitar sound while the picture follows, then "Now you try" | **Progress**: minutes per day, best changes per chord, song bests |
| <img src="docs/screenshots/songs.png" alt="Songs"> | <img src="docs/screenshots/results.png" alt="Results"> |
| **Songs**: included lessons and your own Guitar Pro files | **Results**: how each bar went and one tip |

## Getting started

### 1. Install
1. Download **`Fretwork-Setup-x.y.z-x64.exe`** from [Releases](https://github.com/mfaour34/fretwork/releases/latest) and run it. It installs for your Windows user only, needs no admin rights, and adds desktop and Start-menu shortcuts.
2. The installer isn't code-signed, so Windows may say *"Windows protected your PC"*. Click **More info**, then **Run anyway**.

**Requirements:** Windows 10 or 11 (x64), plus a guitar and one of these:
- an amp or audio interface with a USB cable (best), or
- a microphone (a laptop or webcam mic works). Use headphones if you can, or the computer's speakers with the volume low.

### 2. Set up your input (about 3 minutes)
Open **Set up your input** in the top bar:
1. **Choose your input:** *Amp with a USB cable* or *Microphone*. Not sure? Choose *Just strum*, and Fretwork picks the input that heard you.
2. **Level check:** strum a few times until the bar reaches the green part. If it's too quiet, Fretwork says what to turn up. On the LT25, that's USB GAIN in the amp's settings.
3. **Timing check:** play the thickest string once on each of eight clicks, one click a second. Four on the click is enough. You can also press **Skip for now**: chord practice and wait mode don't need it.

> **No tuner?** Tune with any tuner you like, such as a clip-on, your amp's tuner or a phone app. If a string is clearly out of tune while you play, Fretwork shows a single line telling you which one.

## A day's practice

Home shows **today's plan**, which takes about 15 minutes:

1. **Chords (8–12 min).** The drill starts with your weakest chord:
   - **String check:** pick each string of the chord on its own. Any string that doesn't ring gets its fix: press closer to the fret, or come up onto your fingertip.
   - **Hold:** strum the chord until you get 8 clean strums.
   - **Changes:** switch between two chords. A guide finger shows the finger that can stay down.
   - **Mix:** all the chords of the set.
2. **One-minute changes (1–3 min).** Press Start and change between the two chords for a minute. Fretwork counts the clean changes, and you can correct its count with − and +.
3. **A song (6 min),** once you know its chords. It's best to start in *Wait for me* at a slow speed.

Open **Progress** to see your minutes and best scores. The plan changes as you improve, and new chords and songs unlock along the way.

## Songs

**Included:** seven traditional songs arranged for beginners. Each one starts with a tune or chords that only use the chords you've learned so far.

**Your own songs:** on **Songs**, press **Add a Guitar Pro file** and pick a `.gp3`, `.gp4`, `.gp5`, `.gpx` or `.gp` file you've downloaded, for example from Songsterr or Ultimate Guitar. Fretwork:
- picks the guitar part (you can choose another), and the other instruments become backing;
- reads the chord names, or works them out from the notes;
- tells you plainly if the song needs a capo ("Put a capo on fret 2") or a different tuning ("This song needs the thickest string tuned down to D");
- turns hammer-ons, slides and ties into "keep holding", and bends into the note you bend to.

On the Play screen:
- **Listen** (hear how it goes, nothing judged), **Wait for me** or **Play along**
- the **speed** (− / +)
- a **section to practise**, with **Loop**
- the **Sound** menu: count-in, metronome (off unless you turn it on) and backing volume

Press **Done** for your results.

## How it listens

- **Chords:** Fretwork knows which chord you should be playing, so instead of guessing, it checks each string for its own notes and overtones. A string can come out as *heard*, *not heard* or *unsure*, and Fretwork never reports "unsure" as a mistake. It also checks the strings that shouldn't ring, and whether the sound is closer to a neighbouring chord (A vs. A minor).
- **Single notes:** it checks whether the expected note is there (±40 cents), with an extra check for octave mistakes on the thick strings.
- **Room noise:** it learns your room's background sound and mains hum, and ignores knocks, taps and talking.
- **Timing:** everything is timed on the audio clock, and play-along scores allow for your setup's delay, measured by the timing check.

Fretwork has been tested with computer-made guitar sounds, so a few real-world cases are still rough:
- With heavy distortion, fast strums may get no feedback.
- Through a mic, muting a low string often goes unnoticed.
- Singing a note of the chord while it rings can count as a strum.

Hidden tool: **Ctrl+Shift+R** records short test takes of each chord. They make it easy to tune detection for a new guitar.

## Your data

Everything stays on your PC, in `%APPDATA%\Fretwork`:
- `settings.json`: the active player
- `devices.json`: your inputs and timing check
- `profiles/p1`, `profiles/p2`: each player's progress, practice minutes, song scores and imported songs

Every file is plain JSON, written safely, so a crash can't leave a half-written file. Uninstalling keeps your data.

**Backups:** go to **Progress → Your data**.
- **Save a backup…** writes the active player to one `.zip` file.
- **Restore from a backup…** asks first, then puts a backup back. The data it replaces is kept in `backups/replaced/` and never deleted.

## Building from source

```sh
# Node 24. The author works in WSL (Ubuntu); CI runs the same commands on windows-latest.
npm ci
npm run dev          # the app with hot reload (add -- --noSandbox in WSL)
npm run typecheck    # TypeScript, strict
npm run lint         # ESLint
npm test             # unit tests (Vitest), including the detection tests on computer-made guitars
npm run build        # build into out/
npm run test:e2e     # Playwright tests against the built app: smoke, songs, Progress, backups, keyboard
FRETWORK_E2E_FAKE_AUDIO=1 npm run test:e2e   # plus the audio path, with computer-made strums and notes
npm run dist:win     # the installer: release/Fretwork-Setup-<version>-x64.exe (on Windows)
```

`npm run build && FRETWORK_SCREENSHOTS=1 FRETWORK_E2E_FAKE_AUDIO=1 npx playwright test e2e/screenshots.spec.ts` regenerates the screenshots above. `FRETWORK_USER_DATA` moves the data folder.

CI (`.github/workflows/ci.yml`) runs the checks, the unit tests and the smoke tests on every push. `release.yml` builds the installer on `v*` tags.

### Project layout

```
src/main/        Electron main process: window, storage (JSON per player), song import, backups
src/preload/     the typed window.fretwork API
src/renderer/    React screens and components
  audio/         capture (AudioWorklet), detection worker, onsets, chord and note analysis
  practice/      chord drill, one-minute changes, song wait/play-along, results, progress, today's plan
  songs/         Guitar Pro → expected notes and chords, difficulty levels, chord names
  music/         chord library (fingers, tips), sets, song list, bundled lessons (alphaTex)
src/shared/      types shared by all three
e2e/             Playwright tests
docs/            milestone notes (docs/milestones/) and the owner checklist
design/          the original (dark) design screens, kept for reference; the current look is in docs/design-notes/calm-theme.md
```

How it was built, and why, is in [`guitar-app-implementation-plan.md`](guitar-app-implementation-plan.md), [`guitar-app-research-v2.md`](guitar-app-research-v2.md) and the per-milestone notes in [`docs/milestones/`](docs/milestones/).

## License

[GPL-3.0](LICENSE). Fretwork is an independent project, not affiliated with Fender, Arobas Music (Guitar Pro), Songsterr or Ultimate Guitar. It ships no song tabs and doesn't download any. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
