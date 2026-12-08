// README screenshots (opt-in). Launches the built app with a player who is about two weeks
// in (seeded progress, a saved and calibrated amp), feeds synthetic guitar through
// Chromium's fake audio input, and saves 1440x900 PNGs to docs/screenshots/.
//
//   npm run build
//   FRETWORK_SCREENSHOTS=1 FRETWORK_E2E_FAKE_AUDIO=1 npx playwright test e2e/screenshots.spec.ts
//
// Skipped unless FRETWORK_SCREENSHOTS=1, so CI and the normal e2e run are unaffected.
//
// The fake input is called "Fake Audio Input 1"; the page sees it as "Mustang LT25 (USB)"
// (an init script renames it), so the saved amp opens and the header says "Ready · Amp".
// The fake input plays its WAV from the moment the input opens, so the song shots start
// their strums after a lead-in and press Play just before it ends.

import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type ElectronApplication,
  type Page,
  _electron as electron,
  expect,
  test,
} from '@playwright/test';
import { type StrumSpec, asInput, renderStrums } from '../src/test-utils/guitar-synth';
import { convertScore, loadTex } from '../src/renderer/src/songs/convert';
import { type SongStep, scored, stepsOf } from '../src/renderer/src/practice/song-practice';

test.skip(!process.env.FRETWORK_SCREENSHOTS, 'set FRETWORK_SCREENSHOTS=1 to take the screenshots');

const appDir = resolve(__dirname, '..');
const OUT = resolve(appDir, 'docs/screenshots');
const LESSONS = resolve(appDir, 'src/renderer/src/music/lessons');
const FULL_SONG = resolve(appDir, 'fixtures/gp/alphatab-test-data/full-song.gp5');
const WIDTH = 1440;
const HEIGHT = 900;
const SR = 48000;
const OPEN = [40, 45, 50, 55, 59, 64];
/** Silence at the start of a song WAV, so Play can be pressed before the first strum (s). */
const LEAD_IN_S = 12;
const AMP_NAME = 'Mustang LT25 (USB)';

let userData: string;

// ---------------------------------------------------------------- the player's data

/** The local date `back` days ago, "2026-12-07" (the app uses the same time zone). */
function day(back: number): string {
  const t = new Date();
  t.setHours(12, 0, 0, 0);
  t.setDate(t.getDate() - back);
  const m = String(t.getMonth() + 1).padStart(2, '0');
  const d = String(t.getDate()).padStart(2, '0');
  return `${t.getFullYear()}-${m}-${d}`;
}

function isoDaysAgo(back: number, hour = 19): string {
  const t = new Date();
  t.setHours(hour, 10, 0, 0);
  t.setDate(t.getDate() - back);
  return t.toISOString();
}

/**
 * Two weeks of practice: 10 of the last 14 days (not yet today), 5-20 minutes each. A and
 * D first, then E, then Em, and Am this week. One-minute bests rise day by day.
 */
function progressDoc() {
  // [days ago, drill s, one-minute s, song s]
  const days: [number, number, number, number][] = [
    [13, 420, 120, 0],
    [12, 540, 180, 0],
    [10, 360, 120, 0],
    [9, 600, 180, 240],
    [7, 300, 120, 0],
    [6, 480, 180, 300],
    [5, 540, 120, 420],
    [3, 420, 180, 360],
    [2, 600, 240, 360],
    [1, 360, 120, 480],
  ];
  const practice = days
    .map(([back, drill, oneMinute, song]) => ({
      day: day(back),
      seconds: song ? { drill, oneMinute, song } : { drill, oneMinute },
    }))
    .sort((a, b) => a.day.localeCompare(b.day));

  // Each chord's best one-minute count on the days it was timed.
  const bests: Record<string, [number, number][]> = {
    A: [
      [13, 14],
      [12, 19],
      [10, 26],
      [9, 31],
      [7, 38],
      [6, 44],
      [5, 49],
      [3, 55],
      [2, 61],
      [1, 64],
    ],
    D: [
      [13, 14],
      [12, 19],
      [10, 25],
      [9, 30],
      [7, 36],
      [6, 41],
      [5, 47],
      [3, 53],
      [2, 58],
      [1, 62],
    ],
    E: [
      [9, 18],
      [7, 27],
      [6, 33],
      [5, 40],
      [3, 47],
      [2, 54],
      [1, 60],
    ],
    Em: [
      [6, 12],
      [5, 19],
      [3, 26],
      [2, 33],
      [1, 38],
    ],
    Am: [
      [3, 11],
      [2, 17],
      [1, 24],
    ],
  };
  const chordBests = Object.entries(bests)
    .flatMap(([chord, list]) => list.map(([back, best]) => ({ day: day(back), chord, best })))
    .sort((a, b) => a.day.localeCompare(b.day));

  return {
    schemaVersion: 1,
    chords: [
      chord('A', 64, 0.95, 'mastered', 412, 1),
      chord('D', 62, 0.92, 'mastered', 388, 1),
      chord('E', 60, 0.88, 'mastered', 296, 1),
      chord('Em', 38, 0.74, 'learning', 184, 1),
      chord('Am', 24, 0.61, 'learning', 96, 1),
    ],
    pairs: [
      { a: 'A', b: 'D', best: 64, tries: [49, 55, 58, 61, 62, 64], changeMs: 620 },
      { a: 'D', b: 'E', best: 60, tries: [40, 47, 51, 54, 57, 60], changeMs: 700 },
      { a: 'E', b: 'Em', best: 38, tries: [19, 26, 30, 33, 36, 38], changeMs: 1100 },
      { a: 'Em', b: 'Am', best: 24, tries: [11, 15, 17, 21, 24], changeMs: 1500 },
    ],
    songs: [
      {
        id: 'ode-to-joy',
        title: 'Ode to Joy',
        lastPlayedAt: isoDaysAgo(2),
        bestScore: 86,
        lastScore: 86,
        plays: 6,
        completed: true,
      },
      {
        id: 'amazing-grace',
        title: 'Amazing Grace',
        lastPlayedAt: isoDaysAgo(1),
        bestScore: 72,
        lastScore: 68,
        plays: 3,
        completed: true,
      },
    ],
    practice,
    chordBests,
  };
}

function chord(
  name: string,
  bestPerMinute: number,
  cleanRate: number,
  state: string,
  strums: number,
  back: number,
) {
  return { name, bestPerMinute, cleanRate, state, strums, lastPracticedAt: isoDaysAgo(back) };
}

/** The amp, set up and calibrated on this PC. */
const devicesDoc = {
  schemaVersion: 1,
  selectedDeviceId: 'mustang-lt25',
  inputs: [
    {
      deviceId: 'mustang-lt25',
      label: AMP_NAME,
      kind: 'usb-amp',
      sampleRate: 48000,
      channels: 1,
      latencyMs: 31,
      jitterMs: 4,
      noiseFloorDb: -84,
      clarityGate: 0.9,
      timingWindowMs: 80,
      output: 'headphones',
      calibrated: true,
    },
  ],
};

async function seed(): Promise<void> {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-screenshots-'));
  await mkdir(join(userData, 'profiles', 'p1', 'progress'), { recursive: true });
  await writeFile(
    join(userData, 'profiles', 'p1', 'progress', 'chords.json'),
    JSON.stringify(progressDoc()),
  );
  await writeFile(join(userData, 'devices.json'), JSON.stringify(devicesDoc));
}

// ---------------------------------------------------------------- audio

async function writeWav(path: string, x: Float32Array): Promise<void> {
  const bytes = Buffer.alloc(44 + x.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + x.length * 2, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(SR, 24);
  bytes.writeUInt32LE(SR * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++)
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), 44 + i * 2);
  await writeFile(path, bytes);
}

/** Renders strums as the amp's USB input hears them, to a WAV in the data folder. */
async function strumsWav(name: string, durationS: number, strums: StrumSpec[]): Promise<string> {
  const file = join(userData, `${name}.wav`);
  await writeWav(file, asInput(renderStrums(durationS, SR, strums), SR, 'amp'));
  return file;
}

/** Low E → high E frets of a song step's notes (null = not played). */
function fretsOf(step: SongStep): (number | null)[] {
  const frets: (number | null)[] = [null, null, null, null, null, null];
  for (const n of step.event.notes) frets[n.string] = n.midi - OPEN[n.string]!;
  return frets;
}

/** One strum of a chord with one string damped (not heard). */
function withMuted(frets: (number | null)[], string: number): Partial<StrumSpec> {
  const f = [...frets];
  f[string] = null;
  return { frets: f, muted: [string] };
}

async function lessonSteps(id: string, section: string): Promise<SongStep[]> {
  const tex = await readFile(join(LESSONS, `${id}.atex`), 'utf8');
  const song = convertScore(loadTex(tex), { id, source: 'bundled' });
  const bars = song.bars.map((b, seq) => ({ seq, section: b.section }));
  const from = bars.find((b) => b.section === section)!.seq;
  const next = bars.find((b) => b.seq > from && b.section && b.section !== section);
  const to = next ? next.seq - 1 : bars.length - 1;
  return stepsOf(song, { from, to }).filter(scored);
}

// ---------------------------------------------------------------- the app

async function launch(captureFile: string): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  const app = await electron.launch({
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${captureFile}`,
      '--force-device-scale-factor=1',
      appDir,
    ],
    env,
  });
  const page = await app.firstWindow();
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width: WIDTH, height: HEIGHT },
  );
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  // The fake input as the players' amp shows up (device lists and the open track).
  await page.addInitScript((name) => {
    const rename = (proto: object) => {
      const desc = Object.getOwnPropertyDescriptor(proto, 'label');
      if (!desc?.get) return;
      const get = desc.get;
      Object.defineProperty(proto, 'label', {
        ...desc,
        get(this: unknown) {
          const label = get.call(this) as string;
          return /^Fake (Default )?Audio Input/.test(label) ? name : label;
        },
      });
    };
    rename(MediaDeviceInfo.prototype);
    rename(MediaStreamTrack.prototype);
  }, AMP_NAME);
  await page.reload();
  await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Amp', { timeout: 20_000 });
  // Linux Chromium draws classic scrollbars; Windows overlays them. Keep the shots clean.
  await page.addStyleTag({ content: '::-webkit-scrollbar { display: none; }' });
  return { app, page };
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate((h) => (window.location.hash = h), hash);
}

/** Scrolls the page so the element's top sits `gap` px below the window's top. */
async function scrollTo(page: Page, selector: string, gap: number): Promise<void> {
  await page
    .locator(selector)
    .first()
    .evaluate((el, g) => {
      // The screen scrolls in its own container, or else in the document.
      let box: HTMLElement | null = el.parentElement;
      const scrolls = (b: HTMLElement) =>
        b.scrollHeight > b.clientHeight && /auto|scroll/.test(getComputedStyle(b).overflowY);
      while (box && !scrolls(box)) box = box.parentElement;
      (box ?? document.scrollingElement!).scrollTop += el.getBoundingClientRect().top - g;
    }, gap);
}

/** No focus ring, no hover, fonts loaded, then a PNG of the window. */
async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(WIDTH - 2, HEIGHT - 2);
  await page.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`), caret: 'hide' });
}

test.beforeAll(async () => {
  await mkdir(OUT, { recursive: true });
});

test.beforeEach(async () => {
  await seed();
});

test.afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

// ---------------------------------------------------------------- the screens

test('home, chords, progress and songs', async () => {
  test.setTimeout(120_000);
  const quiet = await strumsWav('quiet', 30, []);
  const { app, page } = await launch(quiet);
  const errors = watchErrors(page);

  await expect(page.getByTestId('plan-intro')).toContainText("Today's practice");
  await shot(page, 'home');

  await go(page, '#/chords');
  await expect(page.getByTestId('chord-path')).toBeVisible();
  // The top: today's suggestion and the path ("You are here").
  await expect(page.locator('.stage[data-here="true"]')).toContainText('Stage 2');
  await shot(page, 'chords');
  // The pickers: a chord tapped on the path, and the change picker open.
  await page.getByRole('radio', { name: /^Am,/ }).click();
  await page.getByRole('button', { name: /^Second chord: / }).click();
  await expect(page.getByRole('group', { name: 'Choose the second chord' })).toBeVisible();
  await scrollTo(page, '.path__next', 110);
  await shot(page, 'chords-pick');
  await page.keyboard.press('Escape');

  await go(page, '#/results');
  await expect(page.getByTestId('minutes-chart').locator('rect.chart__bar')).toHaveCount(10);
  // Both charts in full.
  await scrollTo(page, 'section[aria-labelledby="minutes-title"]', 16);
  await shot(page, 'progress');

  // One imported song, through the (stubbed) file dialog, then the song list. The list
  // shows the file name, so the fixture gets a player-like one.
  const file = join(userData, 'Band practice.gp5');
  await copyFile(FULL_SONG, file);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, file);
  await go(page, '#/import');
  await page.getByRole('button', { name: 'Add a Guitar Pro file' }).click();
  await expect(page.getByRole('link', { name: 'Start playing' })).toBeVisible({ timeout: 20_000 });
  await go(page, '#/home');
  await go(page, '#/import');
  await expect(page.getByRole('heading', { name: 'Your songs' })).toBeVisible();
  await shot(page, 'songs');

  expect(errors).toEqual([]);
  await app.close();
});

test('setup: the level check hears the amp', async () => {
  test.setTimeout(120_000);
  const strums: StrumSpec[] = [];
  for (let k = 0; k < 40; k++)
    strums.push({ atS: 0.8 + k * 1.6, frets: [null, 0, 2, 2, 2, 0], spreadMs: 14, seed: k + 1 });
  const wav = await strumsWav('setup', 66, strums);
  const { app, page } = await launch(wav);
  const errors = watchErrors(page);
  await go(page, '#/setup');
  await page.getByRole('button', { name: /Amp with a USB cable/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Strum all six strings');
  await expect(page.locator('.level-card__state')).toHaveText('Hearing your guitar', {
    timeout: 20_000,
  });
  await page.waitForTimeout(3000);
  await shot(page, 'setup');
  expect(errors).toEqual([]);
  await app.close();
});

test('chord drill with a tip', async () => {
  test.setTimeout(120_000);
  // Am: three clean strums, then one with the 2nd thinnest string (B) not heard.
  const am = [null, 0, 2, 2, 1, 0];
  const strums: StrumSpec[] = [];
  for (let k = 0; k < 40; k++) {
    const fault = k % 4 === 3;
    strums.push({
      atS: 0.8 + k * 1.5,
      frets: am,
      spreadMs: 14,
      seed: k + 1,
      ...(fault ? withMuted(am, 4) : {}),
    });
  }
  const wav = await strumsWav('drill', 62, strums);
  const { app, page } = await launch(wav);
  const errors = watchErrors(page);
  await go(page, '#/chord-drill?set=Am,Em');
  await page.getByRole('button', { name: 'Skip to strumming Am' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 2 of 4 · Hold');
  await expect(page.getByTestId('feedback')).toContainText('Didn’t hear', { timeout: 30_000 });
  await shot(page, 'drill');
  expect(errors).toEqual([]);
  await app.close();
});

test('one-minute changes, A and D', async () => {
  test.setTimeout(120_000);
  const a = [null, 0, 2, 2, 2, 0];
  const d = [null, null, 0, 2, 3, 2];
  const strums: StrumSpec[] = [];
  for (let k = 0; k < 90; k++)
    strums.push({ atS: 0.6 + k * 0.8, frets: k % 2 ? d : a, spreadMs: 12, seed: k + 1 });
  const wav = await strumsWav('one-minute', 75, strums);
  const { app, page } = await launch(wav);
  const errors = watchErrors(page);
  await go(page, '#/one-minute?pair=A,D');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.minute__number')).toHaveText(/^(1[4-9]|2\d)$/, { timeout: 45_000 });
  await shot(page, 'one-minute');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(errors).toEqual([]);
  await app.close();
});

test('play a chord song in Wait for me, then the results', async () => {
  test.setTimeout(240_000);
  // Amazing Grace, the strummed verse. The player is still on G when C comes (twice per C
  // bar) and when D comes, then changes and strums again.
  const steps = await lessonSteps('amazing-grace', 'Verse');
  const strums: StrumSpec[] = [];
  let t = LEAD_IN_S;
  let seedN = 1;
  let lastChord = '';
  let inBar = 0;
  let lastSeq = -1;
  let gFrets: (number | null)[] = [3, 2, 0, 0, 0, 3];
  steps.forEach((st) => {
    const frets = fretsOf(st);
    const name = st.event.chordName ?? '';
    inBar = st.seq === lastSeq ? inBar + 1 : 0;
    lastSeq = st.seq;
    if (name === 'G') gFrets = frets;
    if ((name === 'C' && inBar < 2) || (name === 'D' && lastChord !== 'D')) {
      strums.push({ atS: t, frets: gFrets, spreadMs: 14, seed: seedN++ });
      t += 1.4;
    }
    strums.push({ atS: t, frets, spreadMs: 14, seed: seedN++ });
    t += 1.4;
    lastChord = name;
  });
  const wav = await strumsWav('amazing-grace', t + 60, strums);
  const { app, page } = await launch(wav);
  const opened = Date.now();
  const errors = watchErrors(page);

  await go(page, '#/play?lesson=amazing-grace');
  await expect(page.getByTestId('play-title')).toContainText('Amazing Grace');
  const select = page.getByTestId('section-select');
  const verse = await select.locator('option', { hasText: /^Verse/ }).getAttribute('value');
  await select.selectOption(verse!);
  await expect(page.getByTestId('play-title')).toContainText('Verse');
  await expect(page.getByRole('radio', { name: 'Wait for me' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  const wait = opened + (LEAD_IN_S - 2) * 1000 - Date.now();
  expect(wait).toBeGreaterThan(0);
  await page.waitForTimeout(wait);
  await page.getByTestId('play-toggle').click();

  // Mid-song: a few bars done.
  await expect(page.getByTestId('heard-count')).toHaveText(/^(1[6-9]|2\d) of \d+ heard$/, {
    timeout: 90_000,
  });
  await shot(page, 'play-chords');

  await expect(page.getByTestId('feedback')).toContainText('You reached the end', {
    timeout: 120_000,
  });
  await page.getByTestId('play-done').click();
  await expect(page.getByTestId('song-results')).toBeVisible();
  await expect(page.getByTestId('results-tip')).toBeVisible();
  await shot(page, 'results');
  expect(errors).toEqual([]);
  await app.close();
});

test('play the Ode to Joy melody', async () => {
  test.setTimeout(180_000);
  const steps = await lessonSteps('ode-to-joy', 'Melody');
  const strums: StrumSpec[] = [];
  let t = LEAD_IN_S;
  steps.slice(0, 11).forEach((st, i) => {
    strums.push({ atS: t, frets: fretsOf(st), amplitude: 0.08, seed: i + 1 });
    t += 1.1;
  });
  const wav = await strumsWav('ode-to-joy', t + 60, strums);
  const { app, page } = await launch(wav);
  const opened = Date.now();
  const errors = watchErrors(page);

  await go(page, '#/play?lesson=ode-to-joy');
  await expect(page.getByTestId('play-title')).toContainText('Ode to Joy');
  const select = page.getByTestId('section-select');
  const melody = await select.locator('option', { hasText: /^Melody/ }).getAttribute('value');
  await select.selectOption(melody!);
  await expect(page.getByTestId('play-title')).toContainText('Melody');
  const wait = opened + (LEAD_IN_S - 2) * 1000 - Date.now();
  expect(wait).toBeGreaterThan(0);
  await page.waitForTimeout(wait);
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('heard-count')).toHaveText(/^11 of \d+ heard$/, {
    timeout: 60_000,
  });
  await page.waitForTimeout(1500);
  await shot(page, 'play-melody');
  expect(errors).toEqual([]);
  await app.close();
});

test('listen to a song first', async () => {
  test.setTimeout(120_000);
  const quiet = await strumsWav('quiet-listen', 90, []);
  const { app, page } = await launch(quiet);
  const errors = watchErrors(page);
  await go(page, '#/play?lesson=amazing-grace');
  await expect(page.getByTestId('play-title')).toContainText('Amazing Grace');
  const select = page.getByTestId('section-select');
  const verse = await select.locator('option', { hasText: /^Verse/ }).getAttribute('value');
  await select.selectOption(verse!);
  await expect(page.getByTestId('play-title')).toContainText('Verse');
  await page.getByTestId('mode-listen').click();
  await expect(page.getByTestId('mode-listen')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Loading the guitar…')).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('listen-bar')).toHaveText(/^Bar [3-9] of \d+$/, {
    timeout: 60_000,
  });
  await shot(page, 'listen');
  await page.getByTestId('play-toggle').click();
  expect(errors).toEqual([]);
  await app.close();
});
