# Calm theme

The owner found the dark theme too dark and chose the **Calm** direction: warm, soft, very
round and light. The whole app now uses this one light theme (there is no dark mode and no
toggle). All colours are tokens in `src/renderer/src/styles/tokens.css`;
`src/renderer/src/styles/contrast.test.ts` checks them against WCAG AA.

## Palette

| Token | Value | Use |
|---|---|---|
| `--color-ground` | `#FFF6EC` | Page ground (warm cream) |
| `--color-surface` | `#FFFFFF` | Cards, buttons on tinted grounds |
| `--color-surface-sunken` | `#FAEDE0` | Quiet areas: segmented controls, round buttons, locked stages and songs |
| `--color-surface-raised` | `#FFFFFF` | Menus and dialogs (with `--shadow-raised`) |
| `--color-peach` | `#FFE9D6` | Tinted panels: the current plan step, Chords tile, tips |
| `--color-sage` | `#E3EEDD` | Tinted panels: Songs tile, done stages, mic banner |
| `--color-line` / `-strong` | `#F1E2D3` / `#EAD7C4` | Hairlines and empty bars |
| `--color-line-control` | `#DCC5AF` | Control outlines, empty beat marks |
| `--color-line-deep` | `#B89C83` | Stage arrows, chart goal line, dashed locked chips |
| `--color-text` | `#3D2C20` | Text (dark brown) |
| `--color-text-soft` | `#5C4636` | Body text in cards |
| `--color-muted` | `#735D4C` | Secondary text |
| `--color-dim` | `#7A6453` | Locked or "not next" chord names, fret numbers |
| `--color-brand` | `#FF8A4C` | Orange fills: primary buttons, the hero card, "now" marks |
| `--color-brand-hover` | `#FF9B63` | Hover on orange fills |
| `--color-brand-text` | `#A8461A` | Orange text and links on light grounds, the focus ring |
| `--color-brand-ground` | `#FFE3CC` | Selected nav pill, secondary buttons, "you are here", attention boxes |
| `--color-brand-line` | `#F5C4A1` | Hover outlines, chord picker slots |
| `--color-on-brand` | `#3D2C20` | Text on orange (5.7:1) |
| `--color-brand-ink` | `#5C3A22` | Body text on a brand ground (problems, hints) |
| `--color-good` | `#3F8F5A` | Hit, heard, in tune, mastered: dots, bars, ticks, chart marks |
| `--color-good-ground` | `#E3EEDD` | Green panels (clean feedback, played chords, Ready pill) |
| `--color-good-line` | `#B5D3AE` | Green outlines |
| `--color-good-text` | `#2E6B42` | Green text |
| `--color-on-good` | `#FFFFFF` | Ticks on green |
| `--color-miss` | `#B23A4F` | Not heard: hollow rings, dashed outlines, "?" and "!" marks |
| `--color-miss-text` | `#A9364B` | Rose text |
| `--color-miss-ground` | `#FBE6E8` | Rose panel ground |
| `--color-wood` | `#F7E4CA` | The board behind chord and fret diagrams |
| `--color-fret` | `#B89C83` | Frets |
| `--color-string` / `-off` | `#8A6E58` / `#CDB49C` | Played and unplayed strings |
| `--color-finger` | `#C2541E` | Finger dots (white numbers, 4.5:1) |
| `--color-on-finger` | `#FFFFFF` | Finger numbers |

Hit and miss still differ in lightness (green vs rose, 1.46:1, the same as the old cyan and
rose) and in shape: a hit is filled (green dot, green tile), a miss is hollow or dashed rose
with an X, "?" or "!". The guide finger in a change is a dark brown dot with an orange ring.

`--color-amber` is kept only as an alias of `--color-brand` for `components/icons.tsx`,
which was being redrawn by someone else at the time; switch it to `--color-brand` and remove
the alias.

## Typography

- Headings, chord names, numbers: **Nunito** (rounded, `--font-display`), weight 800 for
  headings and 700 for smaller labels. Bundled from `@fontsource/nunito` (OFL).
- Body: **Inter** 400/500/600/700 (`--font-body`).
- Space Grotesk is gone (package, imports and notices).

## Shapes

- Buttons are pills (`--radius-pill`): primary = orange fill with brown text; secondary =
  soft peach fill with orange text (`.outline-button`), or white with a hairline
  (`.outline-button--plain`). At most one orange button per view; on an orange card the
  button is white.
- Cards: white, `--radius-xl` (22px) or `--radius-2xl` (28px), no border, a very soft warm
  shadow (`--shadow-soft`, `--shadow-card`). Tinted panels (peach, sage) have no shadow.
- Icon and round buttons are circles; back links, list rows, banners and footers are pills.
- Focus ring: 3px `--color-brand-text` (dark brown on the orange cards), 2px offset.

## Per screen

- **Top nav**: logo and name on the left; nav items in a white pill bar, the current one a
  peach pill with orange text; the Ready chip is a soft green pill (peach with a triangle
  when something needs attention); the profile avatar is a round peach button with a white
  ring. Practice headers lost their bottom rule; the back button is a white circle.
- **Home**: a big orange "Today's focus" card (the chords, "8 min, then a 1-minute test",
  why these chords, a white Start practice pill). The plan steps sit below as rounded tiles
  (the current one peach), then the Chords (peach), Songs (sage) and Amp or mic (white)
  tiles. The path line is a white pill.
- **Chords**: "Suggested for today" is the orange card; the path stages are white cards
  (done = sage, locked = sunken and dashed, "you are here" = orange outline and badge);
  chord chips are round (learning = peach, mastered = green with a tick); the one-chord and
  change cards use peach starts; chord pickers are peach slots with pill options in a soft
  floating menu; set cards alternate peach, white and sage.
- **Drill / One-minute**: the chord lane is a white card; the "now" chord is peach (green
  when clean); diagrams sit on a white card with a light wood board, brown strings and
  frets, orange finger dots with white numbers; feedback is a round peach or sage panel;
  footers are floating white pills with a sunken segmented control. The one-minute ring sits
  on a white disc.
- **Songs (Import)**: option cards are white rounded cards (selected = peach with an orange
  outline); facts are sage or peach panels; the song list rows are pills.
- **Play**: bar tiles are round (now = peach, past = sage, misses are hollow rose ticks);
  string chips green when heard, dashed rose when missed; the footer is a floating white
  pill with an orange play button; the Sound menu is a soft floating card.
- **Results**: the score sits on a sage card; played chords are sage tiles, chords that need
  work are dashed rose outlines; the tip is a peach panel; actions are pills.
- **Progress**: white cards with green bars and lines; today's label in orange; song meters
  are round; the restore dialog is a white rounded card on a warm translucent backdrop.
- **Setup and calibration**: the amp and mic choices are peach and sage cards; level and
  help cards are white; the level meter is a green pill on a sage zone; problems are peach
  panels; the input list items are pills; the "thickest string" picture sits on wood; click
  dots are rings that fill green.
