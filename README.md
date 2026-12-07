# Fretwork: guitar learning app

A private Windows desktop app (Electron) that teaches two beginners guitar: chords first, then songs. It listens through a Fender Mustang LT25 over USB, or through a microphone. "Fretwork" is a placeholder name.

- `guitar-app-implementation-plan.md`: the plan and its milestones (M0 spikes, then M1 to M5).
- `guitar-app-research-v2.md`: the research behind it.
- `docs/agent-brief.md`: rules for everyone working on the repo. `docs/milestones/`: notes per milestone.
- `design/`: the design screens (reference for layout, wording, colours and chord data).
- `spikes/`: throwaway test pages from M0, with their results.
- `fixtures/`: test files (Guitar Pro samples from alphaTab's test data under MPL-2.0; see `fixtures/gp/alphatab-test-data/SOURCE.md`).
- Design canvas: https://claude.ai/artifact/LJg8WMHzXT7XoTDnyTgRCy

## Code layout

- `src/main/`: Electron main process: window, media permission handler, store (JSON files in the `userData` folder, one folder per player), IPC.
- `src/preload/`: the typed `window.fretwork` API, exposed with `contextBridge`.
- `src/renderer/`: React screens, components and design tokens (`src/styles/tokens.css`).
- `src/renderer/src/audio/`: audio (M2): the capture AudioContext (the master clock), the capture worklet, the detection worker, the input manager. `audio/dsp/` holds the pure analysis code (level, onsets, pitch, reverb tails, calibration), tested in Node on the spike recordings.
- `src/renderer/src/songs/`: songs (M4): Guitar Pro / alphaTex → expected events (`convert.ts`), difficulty levels, chord names, tuning sentences. `src/renderer/src/practice/`: the practice engines (chord drill, one-minute changes, song wait-for-me and play-along, results, progress). `src/renderer/src/music/lessons/`: our own arrangements of public-domain songs in alphaTex.
- `src/test-utils/`: helpers for the unit tests (WAV reader, synthetic plucks).
- `src/shared/`: types shared by all three (data model, store documents, IPC).
- `e2e/`: Playwright smoke tests that launch the built app.

## Developing

Node runs only in WSL (Ubuntu, Node 24 via nvm), not on Windows. Run every command from the repo in WSL:

```sh
cd /mnt/c/Users/mohdf/Documents/guitar-app
npm ci                    # install exactly what package-lock.json says
npm run dev               # the app with hot reload; in WSL use: npm run dev -- --noSandbox
npm run typecheck         # TypeScript, strict
npm run lint              # ESLint
npm run format            # Prettier (format:check only checks)
npm test                  # unit tests (Vitest, headless)
npm run build             # build into out/
npm run test:e2e          # Playwright tests against out/: smoke, songs, Progress and backups, keyboard and focus checks (build first; needs WSLg in WSL)
FRETWORK_E2E_FAKE_AUDIO=1 npm run test:e2e   # also the audio pipeline and songs heard in wait mode, with Chromium's fake input
npm run dist:dir          # package the unpacked Windows app into release/win-unpacked/
npm run dist:win          # the NSIS installer, release/Fretwork-Setup-<version>-x64.exe (on Windows; see docs/milestones/M5.md)
```

From a Windows terminal, wrap a command like this:

```sh
wsl.exe -e bash -lic 'cd /mnt/c/Users/mohdf/Documents/guitar-app && npm test'
```

Electron windows from WSL open through WSLg when it is available; unit tests never need a window.

## CI builds the Windows app

GitHub Actions (`.github/workflows/ci.yml`) runs on every push and pull request to `build` and `main`, on `windows-latest` with Node 24:

1. install, typecheck, lint, format check, unit tests, build
2. the Playwright smoke test against the built app
3. electron-builder packages the unpacked Windows app and uploads it as the `Fretwork-win-x64-unpacked` artifact. Download it from the run's page, unzip, and start `Fretwork.exe`.

The installer: `.github/workflows/release.yml` builds `Fretwork-Setup-<version>-x64.exe` on request and on `v*` / `m*-validated` tags (see `docs/milestones/M5.md`).

## Data

The app keeps its data in `%APPDATA%\Fretwork`: `settings.json` (active player), `devices.json` (inputs on this PC), and `profiles/p1/`, `profiles/p2/` (one folder per player: chord progress, practice minutes, song scores, imported songs). Every file is plain JSON with a `schemaVersion`, written atomically. Set `FRETWORK_USER_DATA` to use another folder.

Backups: on Progress, under "Your data", "Save a backup…" saves the active player's folder as one `.zip`, and "Restore from a backup…" puts one back (the replaced folder is kept in `backups/replaced/`, never deleted).
