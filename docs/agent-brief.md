# Brief for every agent working on this repo

The orchestrator (Claude) runs the milestones one at a time: one **builder** agent per milestone, then a fresh **validator** agent that checks the work, then fixes, then a checkpoint commit. The owner is mostly away, so work without asking questions. When something truly needs the owner (playing the guitar, plugging in hardware, a judgement call), don't stop: do everything else and list it under "Needs the owner" in the milestone notes.

## The project

- A private Windows desktop app that teaches two beginners guitar: chord practice first, then songs. Input is a Fender Mustang LT25 amp over USB, or a microphone.
- Repo: `C:\Users\mohdf\Documents\guitar-app`, which is `/mnt/c/Users/mohdf/Documents/guitar-app` in WSL. Private GitHub remote `mfaour34/guitar-app`; work happens on branch `build`.
- **Source of truth:** `guitar-app-implementation-plan.md`, read the whole thing. Research: `guitar-app-research-v2.md`.
- **Design reference:** `design/`. Read `design/README.md`, then the screens. Match the layout, wording, colours and the chord data.
- **M0 spike results:** `spikes/*/RESULTS.md` and `spikes/03-clock/README.md`. They hold hard-won facts: alphaTab 1.9.0 conversion rules, alphaTab event replay, the alphaTex rest quirk, LT25 audio facts, and onset detection. Reuse the spike code where it fits:
  - `spikes/01-capture/public/`: capture worklet, analysis
  - `spikes/02-gp-conversion/convert.mjs`: Guitar Pro → expected events
  - `spikes/03-clock/public/analysis.js`: onsets, matching
- **Test recordings:** `spikes/01-capture/recordings/` (LT25 clean and reverb on the thickest string, webcam mic, amp+mic plucks) and `fixtures/gp/`.

## How to run things

- **Node, npm and npx exist only in WSL**, not on Windows. Run them as `wsl.exe -e bash -lic 'cd /mnt/c/Users/mohdf/Documents/guitar-app && <command>'`. Node 24 via nvm. Use git through WSL too.
- Use absolute paths; `cd` inside one command only.
- **Electron windows** may not open from WSL. Unit tests (Vitest) must run headless in WSL. GUI and smoke tests run in GitHub Actions on `windows-latest` (CI). A local GUI run is a bonus, not a requirement.
- **Don't commit, push, rebase or switch branches.** The orchestrator makes the checkpoint commits. Never touch `main`.
- **Don't change Windows settings, and don't install system packages** (no sudo, apt or winget). npm packages inside the repo are fine.
- **Don't scrape Songsterr or Ultimate Guitar,** or download copyrighted tabs. The players import their own Guitar Pro files. Our own arrangements of public-domain tunes (plan section 9) are fine to write as alphaTex or Guitar Pro fixtures.

## Product rules that override anything else

- **The players can't read tab or sheet music.** Never show tab or notation. Show finger positions on a fretboard or chord-box picture ("Put your fingers here"). alphaTab is for parsing, playback and the metronome only; its rendering stays off screen or unused.
- **Name strings by thickness as well as by letter:** "the thickest string (low E)", "2nd thinnest (B)". Beginners mix up "low" and "high".
- **No tuner screen and no tuning step.** The one allowed piece: if the same string sounds far out of tune all session, show one line suggesting a phone tuner app. Pitch checks tolerate about ±35 cents.
- **Say "not heard" or "unsure", never "wrong".** One sentence of feedback at a time. Checks that pass stay quiet.
- **Two inputs, one experience:** amp (USB) and mic use the same screens. Only Setup and a few hints differ.
- **Dark, calm stage.** Large type, readable from 2 m. Use the design's colours and fonts (Space Grotesk and Inter, bundled locally, with no internet needed at runtime).

## Quality bar

- TypeScript strict. ESLint + Prettier clean. `npm run typecheck`, `npm run lint` and `npm test` must all pass in WSL.
- Unit-test the logic, especially detection and conversion, against real fixtures where they exist.
- Keep the code simple and readable. No component library.
- **Milestone notes:** each builder writes `docs/milestones/M<n>.md` with:
  - what was built and where (files)
  - how to run and test it
  - deviations from the plan, and why
  - known gaps
  - **Needs the owner:** a short, plain-language list of what only the owner can do, for example "play each chord clean on the amp for the recording".
