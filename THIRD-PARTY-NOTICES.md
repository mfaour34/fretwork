# Third-party notices

Fretwork is licensed under the GNU General Public License v3.0 (see `LICENSE`).

## Included in the app

| Component | Licence | Notes |
|---|---|---|
| [Electron](https://github.com/electron/electron) | MIT | The app shell, with Chromium and Node.js under their own licences, which electron-builder ships in the installer's `LICENSES.chromium.html`. |
| [React](https://github.com/facebook/react) | MIT | Screens. |
| [alphaTab](https://github.com/CoderLine/alphaTab) 1.9.0 | MPL-2.0 | Reads Guitar Pro and alphaTex files, and plays the backing band through its synthesizer. Nothing alphaTab draws is shown. |
| [GeneralUser GS](https://www.schristiancollins.com) 2.0.3 by S. Christian Collins (`resources/soundfont/GeneralUser-GS.sf2`) | GeneralUser GS License v2.0 | The sound bank for the backing band and the guitar in Listen. It ships in the installer's `resources/soundfont/` folder with its licence (`GeneralUser-GS-LICENSE.txt`). The licence allows use in software projects. Please don't link to the author's download files directly: link to [schristiancollins.com](https://www.schristiancollins.com) instead. |
| SONiVOX sound bank (`sonivox.sf2`, bundled with alphaTab) | Apache-2.0 | The fallback sound bank, used only if GeneralUser GS can't be loaded. Copyright (c) 2004-2006 Sonic Network Inc. |
| [pitchy](https://github.com/ianprime0509/pitchy) | MIT | Pitch detection for single notes. |
| [tonal](https://github.com/tonaljs/tonal) | MIT | Chord names and note spelling. |
| [Inter](https://rsms.me/inter/) and [Space Grotesk](https://github.com/floriankarsten/space-grotesk) (via @fontsource) | SIL OFL 1.1 | Bundled, so nothing loads from the internet. |

## Test files

`fixtures/gp/alphatab-test-data/` contains Guitar Pro test files from alphaTab's repository (MPL-2.0). They are used only by the tests and are not shipped in the app. See `fixtures/gp/alphatab-test-data/SOURCE.md`.

## Bundled songs

The seven bundled lessons in `src/renderer/src/music/lessons/` are our own simple arrangements of traditional, public-domain tunes:
- Ode to Joy
- When the Saints Go Marching In
- Happy Birthday
- Amazing Grace
- Greensleeves
- Scarborough Fair
- House of the Rising Sun

None of them copies a later arrangement or recording.

## Trademarks

Fender and Mustang are trademarks of Fender Musical Instruments Corporation. Guitar Pro is a trademark of Arobas Music. Songsterr and Ultimate Guitar are trademarks of their owners. They are named here only to say which hardware and file formats Fretwork works with. Fretwork is an independent project, not affiliated with or endorsed by any of these companies. It ships no song tabs and doesn't download any.
