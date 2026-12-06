# Spike 3: clock alignment

Does alphaTab's playback clock line up with our capture clock steadily enough to score timing?

## Run it

In WSL:

```
cd /mnt/c/Users/mohdf/Documents/guitar-app/spikes/03-clock
npm install        # once; installs alphaTab 1.9.0
node server.mjs    # http://localhost:5175
```

Open http://localhost:5175 in Chrome. Recordings and reports go to `recordings/`.

## The two tests

1. **Speaker test (about 1 minute, nobody plays).** The microphone listens to the metronome coming out of the speakers: 30 s of alphaTab's metronome, then 30 s of our own (scheduled on the capture AudioContext). The spread here is the computer's own jitter, with no human in it.
2. **Play along (2 minutes, headphones).** Amp and microphone record muted strums on every click. The spread here is the computer plus the player. Because both inputs hear the same strums, "mic minus amp" cancels the player's timing and shows how steady the two inputs are against each other.

## How the timing is measured

- Every captured sample has a time on the capture AudioContext clock (`currentFrame` in the worklet).
- **Own metronome:** click times are known exactly on that same clock.
- **alphaTab metronome:** alphaTab plays on its own AudioContext. Each `playerPositionChanged` report (about every 10 ms) is paired with the capture clock's time when it arrived. A straight line through those pairs maps song time to capture time, and each beat is placed on that line.
- Onsets are found from a 1 ms envelope and refined to the first sample above a quarter of the attack's peak. Each click is matched to at most one onset near the typical delay.
- **Reported numbers:**
  - average delay: output latency + input latency + the player's lag; calibration removes it
  - spread: SD, plus a robust SD
  - drift per minute

## Targets (from the plan)

- System (speaker test): spread under about 3 ms.
- Play along: spread under 10 ms on USB and under 20 ms on the mic. This includes the player's own timing, so compare it with the speaker test before blaming the clock.
- If alphaTab's clock is worse than our own metronome, fall back to scheduling the metronome ourselves (plan, risk table), or try `audify`.

## Files

- `public/analysis.js`: onset detection, line fit, matching and stats; used by the page and by Node.
- `test/analysis.test.mjs`: synthetic checks (`node test/analysis.test.mjs`).
- `test/reanalyse.mjs`: re-runs the analysis on saved runs (`node test/reanalyse.mjs [run-id]`).

## Gotchas found while building

- alphaTex in 1.9.0: a rest straight after `\track "Name"` is read as a track argument. Put a property line such as `\tuning (...)` in between.
- alphaTab events replay their last value to a new listener inside `.on()`. Ignore calls until the listener is armed, otherwise a second run ends immediately on the previous run's `playerFinished`.
