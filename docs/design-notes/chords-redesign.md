# Choosing what to practise: Chords page redesign (December 2026)

## Why

The owner tried the app and found the Chords page "horrible because it is not intuitive":

- It wasn't clear how to switch practice from A to D, and so on. The chord circles were links, but nothing said so, and the page didn't show what they did.
- The headline read "TODAY'S CHORDS · 12 MIN — D to D", which makes no sense.
- On One-minute changes there was no way to change *which* two chords to practise.
- There was no visible path: where you are, what's next, what unlocks.

## "D to D": root cause and fix

`practice/drill.ts` timed a "change" whenever a clean strum came after a different *step* of the cycle, even when the chord was the same:

1. **One-chord drills.** Clicking a chord on the path started `#/chord-drill?set=D`. Its mix step goes D → D → D, and every clean D was saved as a `D|D` change with its time.
2. **Pair steps.** A pair step can start on the chord the previous pair ended on. A to D ends on D, and D to E starts on D, so the first clean D was also timed as `D|D`.

`todaysPlan` (`practice/progress.ts`) picks the pair with the slowest change time. `D|D` times are long (a whole strum cycle), so it won: "D to D". The One-minute screen then got `pair=D,D`. `parseSet` drops the repeat and falls back to the plan, which was D to D again.

The fix:

- The drill only times a change between two different chords.
- `recordSession` and `recordOneMinute` never save a chord paired with itself.
- `normaliseProgress` drops any such "pair" already in a player's file, so existing files are cleaned up.
- `todaysPlan` skips them as well.
- `planTitle` says "Practise D" if a plan ever has one chord.
- The plan now carries a `reason`, for example "A rings clean least often, and D to E is your slowest change."

Tests: `drill.test.ts`, `progress.test.ts` (the "D to D" block) and `path.test.ts`.

## Chords page: "Choose what to practise"

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Choose what to practise                  ┌ SUGGESTED FOR TODAY · 12 MIN ───┐ │
│ Follow your path, or tap any chord to    │ A, then D to E                  │ │
│ practise it. Locked ones say what        │ A rings clean least often, and  │ │
│ opens them.                              │ D to E is your slowest change.  │ │
│                                          │ [▶ Start]                       │ │
│                                          └─────────────────────────────────┘ │
│ Your path   Tap a chord to see it and practise it.                           │
│ ┌ STAGE 1 [You are here]┐ › ┌ STAGE 2 [🔒 Locked]┐ › ┌ STAGE 3 ┐ › ┌ STAGE 4 ┐ │
│ │ A · D · E             │   │ Em · Am · Dm        │   │ C · G   │   │ Power   │ │
│ │ (A✓) (D✓) (E)         │   │ (Em🔒)(Am🔒)(Dm🔒)  │   │ (C)(G)  │   │ [F5]…   │ │
│ │ 2 of 3 mastered       │   │ Opens at 30 clean   │   │ …       │   │ …       │ │
│ │ ♪ Feelin' Alright,    │   │ changes a minute    │   │         │   │         │ │
│ │   Three Little Birds  │   │ between D and E     │   │         │   │         │ │
│ │   and 2 more          │   │ ♪ Louie Louie, Sing │   │         │   │         │ │
│ │   1 of 4 songs ready  │   │   Songs open when…  │   │         │   │         │ │
│ └───────────────────────┘   └─────────────────────┘   └─────────┘   └─────────┘ │
│ ┌ Next to open: Em. Make 30 clean changes a minute between D and E           ┐ │
│ └ (your best so far: 22). Time D and E                                       ┘ │
│                                                                              │
│ ┌ Practise one chord ───────────────┐  ┌ Practise a change ────────────────┐ │
│ │ E               ┌─finger──┐       │  │ Between [D ▾] and [E ▾] ⇄         │ │
│ │ E major         │ picture │       │  │ Your best: 22. 60 is mastered.    │ │
│ │ New: the drill  └─────────┘       │  │ Guide finger: …                   │ │
│ │ starts by checking each string.   │  │ [▶ Start the drill] [One-minute   │ │
│ │ [▶ Practise E]                    │  │                      changes]     │ │
│ └───────────────────────────────────┘  └───────────────────────────────────┘ │
│ Ready-made sets                                                              │
│ ┌A, D, E ─────┐ ┌Am, C, G ────┐ ┌G, D, Em, C ─┐ ┌F5, Bb5, … ──┐              │
│ │Stage 1 · …  │ │Stage 3 · …  │ │The first 4… │ │Power chords │              │
│ │[Practise    │ │[Practise    │ │[Practise    │ │[Practise    │              │
│ │  these]     │ │  these]     │ │  these]     │ │  these]     │              │
│ └─────────────┘ └─────────────┘ └─────────────┘ └─────────────┘              │
│ Pick my own chords (up to 4)                                                 │
│ Songs you can play now (as before)                                           │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **The path** (`components/ChordPath.tsx`, `practice/path.ts`). It shows four stages from plan section 9: A·D·E, Em·Am·Dm, C·G and power chords.
  - Each stage shows a badge: Done, You are here, In progress, or Locked.
  - Each stage counts its mastered chords and says what opens it when locked.
  - Each stage lists the songs whose last new chord is in that stage (from `music/songs.ts`) and how many are ready.
  - "You are here" is the stage of the furthest chord the path itself has opened. Chords practised from a set don't count, so a G drill doesn't move it.
  - Under the path, one line says what to do to open the next chord, with a link to time that change.
- **Chords on the path are a radio group** ("Chords on your path"). Tapping one, or using the arrow keys, shows it in **Practise one chord**: the finger picture, one sentence about where it stands, and a big "Practise E" button.
  - A locked chord explains why ("Locked: it opens at 30 clean changes a minute between D and E.") and offers "Time D and E" instead.
  - Locked chips have a dashed ring and a lock badge. Mastered chips have the cyan tick. The chosen chip has a white ring.
- **Practise a change** (`components/ChordPicker.tsx`): "Practise a change: between [D ▾] and [E ▾]", plus a swap button.
  - Each slot opens a small list of unlocked chords. Choosing the other slot's chord swaps the two, so a pair always has two different chords.
  - Arrow keys move through the list; Escape or a click outside closes it.
  - Below the slots: the pair's best and its guide or anchor finger, then "Start the drill" and "One-minute changes" for that pair.
- **Suggested for today** (top right): today's plan, its minutes and why it was chosen. The default chord and pair in the two pickers come from the plan too.
- **Ready-made sets** are cards with a clear "Practise these" button.
- The page accepts `#/chords?chord=E` and `#/chords?pair=A,D` to preselect the pickers. The drill's "Change chords" link uses them.

## One-minute changes

```
┌ ‹  One-minute changes · A and D          Switch as often as you can. … ┐
│                                                                         │
│   ┌──────────┐            ╭─────────╮             ┌──────────┐          │
│   │    A     │           │   14    │              │    D     │          │
│   │ Change ▾ │           │  clean   │             │ Change ▾ │          │
│   └──────────┘            ╰─────────╯             └──────────┘          │
│   [finger picture]      [−] [Pause] [+]        [finger picture]         │
├─────────────────────────────────────────────────────────────────────────┤
│ (1) Anchor finger: …   Your last 6 tries at A and D · best 64 · …  Next │
└─────────────────────────────────────────────────────────────────────────┘
```

- Each chord's name is now a slot with "Change ▾", listing the unlocked chords.
- Choosing one opens `#/one-minute?pair=…`, so the tries, best and history belong to the new pair.
- While the minute runs, the slots are locked: the name shows, but "Change" doesn't.
- The counting UI is unchanged. The finger-picture label says "Keep finger 1 down" for an anchor finger, and "Guide finger 3" for a guide finger.

## Chord drill

The header gets "Practising **A, D, E** · Change chords" next to the step. "Change chords" opens the Chords page with the drill's chord or pair already chosen in the pickers.

## Home

```
Welcome back
Today's practice takes about 15 minutes.
┌ YOUR PATH  ▬▬ ▬▬ ▬▬ ▬▬  Stage 1 of 4 · 2 of 3 chords mastered · A · D · E ┐
┌ (1) Chords: D to E          (2) One-minute changes: D and E              ┐
│ (3) Song: …                                                              │
│     Why these chords: D to E brings in E, your newest chord.             │
│ [▶ Start practice]                                                       │
└──────────────────────────────────────────────────────────────────────────┘
[Chords: Choose what to practise · Em opens next] [Songs] [Amp or mic]
```

- The path line (`components/PathLine.tsx`) links to Chords. Its segments are cyan for done, amber for here and grey for still to come.
- The plan steps link to the drill and one-minute changes for today's chords. With the "D to D" fix, these are always two different chords.
