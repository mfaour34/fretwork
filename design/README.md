# Design screens

Exported from the design canvas (https://claude.ai/artifact/LJg8WMHzXT7XoTDnyTgRCy) on 6 December 2026. These files are the reference for the app's look, layout, wording and chord data.

- One `.dc.html` file per screen. The markup is the layout. The `<script data-dc-script>` block's `renderVals()` holds the example data and the states (for example, the chord library in `ChordDrill.dc.html`).
- `canvas.json` gives the screen titles, the order and the design notes (principles, colour rules, the chord loop).

To preview a screen locally (WSL): `node design/serve.mjs`, then open http://localhost:5176/?f=Main.dc.html (or any other file name).

`preview.html` is a minimal stand-in for the canvas runtime. It supports `{{ }}`, `<sc-for>` and `<sc-if>`, and is good enough to see each screen.

Decisions made after the design that the app must follow:
- **No tuner screen and no tuning step.** At most a one-line "string sounds out of tune" hint.
- **The players can't read tab.** Show finger positions on a fretboard picture (as in `Play.dc.html` and `ChordDrill.dc.html`).
- **Name strings by thickness** ("the thickest string") as well as by letter.
