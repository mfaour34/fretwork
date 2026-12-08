// Songs end to end (M4): import a real multi-track Guitar Pro file through the file dialog,
// open it on the Play screen (a fretboard view: nothing alphaTab draws), practise in wait
// mode, and see the results; the result lands in the progress file. A bad file gives one
// plain sentence. Runs in CI without audio (the "skip this bit" path); the fake-audio test
// (FRETWORK_E2E_FAKE_AUDIO=1) feeds synthetic notes and chords matching the expected events
// and checks that wait mode hears them.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
import { convertScore, loadScore, pickDefaultTrack } from '../src/renderer/src/songs/convert';
import { scored, stepsOf } from '../src/renderer/src/practice/song-practice';

const appDir = resolve(__dirname, '..');
const FULL_SONG = resolve(appDir, 'fixtures/gp/alphatab-test-data/full-song.gp5');
const OPEN = [40, 45, 50, 55, 59, 64];
let userData: string;

async function launch(args: string[] = []): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...args, appDir],
    env,
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** The "Add a song" dialog answers with this file. */
async function chooseFile(app: ElectronApplication, file: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, file);
}

async function importFullSong(app: ElectronApplication, page: Page): Promise<void> {
  await chooseFile(app, FULL_SONG);
  await page.evaluate(() => (window.location.hash = '#/import'));
  await page.getByRole('button', { name: 'Add a Guitar Pro file' }).click();
  await expect(page.getByRole('link', { name: 'Start playing' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('radiogroup', { name: /part/i })).toBeVisible();
  await page.getByRole('link', { name: 'Start playing' }).click();
  await expect(page.getByTestId('play-title')).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-songs-'));
});

test.afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

test('import a Guitar Pro file, practise in wait mode, see the results', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await importFullSong(app, page);

  // A fretboard view: the chord box or note picture, the bar strip, the chips. No tab:
  // nothing alphaTab draws is on the page.
  await expect(page.getByTestId('song-diagram')).toBeVisible();
  await expect(page.getByTestId('bar-strip').locator('.bar-tile').first()).toBeVisible();
  await expect(page.getByTestId('pick-chips')).toBeVisible();
  await expect(page.locator('.at-surface, .at-cursors, .at-main')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Wait for me' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  // Without a guitar the song still moves on with "Skip this bit".
  await page.getByTestId('play-toggle').click();
  const heard = page.getByTestId('heard-count');
  const before = await heard.textContent();
  for (let i = 0; i < 4; i++) await page.getByTestId('skip-bit').click();
  await expect(heard).toHaveText(before!);
  await expect(page.getByTestId('feedback')).toBeVisible();

  await page.getByTestId('play-done').click();
  await expect(page.getByTestId('song-results')).toBeVisible();
  await expect(page.getByTestId('results-score')).toHaveText('0%');
  await expect(page.getByTestId('results-bars').locator('.result-bar').first()).toHaveAttribute(
    'data-state',
    'work',
  );
  await expect(page.getByTestId('results-tip')).toContainText('skipped');
  await expect(page.getByTestId('practise-slower')).toHaveAttribute('href', /loop=1/);

  // Saved in the player's progress file.
  const progress = JSON.parse(
    await readFile(join(userData, 'profiles', 'p1', 'progress', 'chords.json'), 'utf8'),
  ) as { songs: { id: string; plays: number; bestScore: number }[] };
  expect(progress.songs).toHaveLength(1);
  expect(progress.songs[0]!.id).toMatch(/^imp-/);
  expect(progress.songs[0]!.plays).toBe(1);

  // The Progress page lists it.
  await page.evaluate(() => (window.location.hash = '#/home'));
  await page.evaluate(() => (window.location.hash = '#/results'));
  await expect(page.getByTestId('songs-played')).toContainText('best 0%');

  expect(errors).toEqual([]);
  await app.close();
});

test('a bundled lesson opens on the Play screen with its sections', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await page.evaluate(() => (window.location.hash = '#/play?lesson=ode-to-joy'));
  await expect(page.getByTestId('play-title')).toContainText('Ode to Joy');
  const select = page.getByTestId('section-select');
  await expect(select.locator('option')).toHaveCount(3);
  await select.selectOption({ label: 'Chords (bars 9-12)' });
  await expect(page.getByTestId('play-title')).toContainText('Chords');
  await expect(page.getByTestId('song-diagram')).toHaveAttribute('aria-label', /C/);
  // Play along shows its controls without starting audio.
  await page.getByRole('radio', { name: 'Play along' }).click();
  await page.getByRole('button', { name: 'Sound' }).click();
  await expect(page.getByRole('group', { name: 'Sound' })).toContainText('Count-in');
  expect(errors).toEqual([]);
  await app.close();
});

test('Listen plays a lesson: the bars move on, then "Now you try"', async () => {
  // No input set up: Listen needs none (nothing is judged). The guitar is alphaTab's synth.
  test.setTimeout(120_000);
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await page.evaluate(() => (window.location.hash = '#/play?lesson=ode-to-joy&from=0&to=1'));
  await expect(page.getByTestId('play-title')).toContainText('Ode to Joy');
  const listen = page.getByTestId('mode-listen');
  await listen.click();
  await expect(listen).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Loading the guitar…')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('could not load')).toHaveCount(0);
  await expect(page.getByTestId('listen-bar')).toHaveText('Bar 1 of 2');
  // Listening needs no input, so the "can't hear your guitar" line stays away.
  await expect(page.getByText("The app can't hear your guitar yet.")).toHaveCount(0);

  await page.getByTestId('play-toggle').click();
  const strip = page.getByTestId('bar-strip');
  await expect(page.getByTestId('listen-bar')).toHaveText('Bar 2 of 2', { timeout: 30_000 });
  await expect(strip.locator('.bar-tile[data-pos="past"]')).not.toHaveCount(0);
  await expect(page.getByTestId('listen-try')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('feedback')).toContainText('That’s how it sounds');

  // "Now you try" switches to Wait for me on the same bars.
  await page.getByTestId('listen-try').click();
  await expect(page.getByRole('radio', { name: 'Wait for me' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByTestId('heard-count')).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('a file that is not a Guitar Pro song gives one plain sentence', async () => {
  const bad = join(userData, 'not-a-song.gp5');
  await writeFile(bad, 'this is not a guitar pro file');
  const app = await launch();
  const page = await app.firstWindow();
  await chooseFile(app, bad);
  await page.evaluate(() => (window.location.hash = '#/import'));
  await page.getByRole('button', { name: 'Add a Guitar Pro file' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible({ timeout: 15_000 });
  expect((await alert.textContent())!.split(/[.!?](\s|$)/).filter((s) => s.trim()).length).toBe(1);
  await app.close();
});

// ---------------------------------------------------------------- with fake audio

async function writeWav(path: string, x: Float32Array, sr: number): Promise<void> {
  const bytes = Buffer.alloc(44 + x.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + x.length * 2, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sr, 24);
  bytes.writeUInt32LE(sr * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++)
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), 44 + i * 2);
  await writeFile(path, bytes);
}

test.describe('with fake audio', () => {
  test.skip(!process.env.FRETWORK_E2E_FAKE_AUDIO, 'set FRETWORK_E2E_FAKE_AUDIO=1 to run');

  test('wait mode hears the expected notes and chords of an imported song', async () => {
    test.setTimeout(120_000);
    // The steps the Play screen will wait for: the default track, the default level.
    const score = loadScore(new Uint8Array(await readFile(FULL_SONG)));
    const song = convertScore(score, {
      trackIndex: pickDefaultTrack(score),
      difficulty: 'simplified',
    });
    // Bars 47-51: F5 four times, then C5 (power chords on the low strings). Reaching the C5s
    // needs the change heard: a C5 strum doesn't count while F5 is expected, nor the reverse.
    const range = { from: 46, to: 50 };
    const steps = stepsOf(song, range).filter(scored).slice(0, 6);
    expect(steps.map((s) => s.event.chordName)).toEqual(['F5', 'F5', 'F5', 'F5', 'C5', 'C5']);
    // Each step played three times, 0.9 s apart (the fake input loops this file).
    const sr = 48000;
    const strums: StrumSpec[] = [];
    let t = 0.6;
    steps.forEach((st, i) => {
      for (let k = 0; k < 3; k++) {
        const frets: (number | null)[] = [null, null, null, null, null, null];
        for (const n of st.event.notes) frets[n.string] = n.midi - OPEN[n.string]!;
        strums.push(
          st.kind === 'any'
            ? {
                atS: t,
                frets: [null, null, null, null, null, null],
                muted: [2, 3, 4],
                seed: i * 3 + k + 1,
              }
            : { atS: t, frets, spreadMs: 12, amplitude: 0.08, seed: i * 3 + k + 1 },
        );
        t += 0.9;
      }
    });
    const wav = join(userData, 'song.wav');
    await writeWav(wav, asInput(renderStrums(t + 1, sr, strums), sr, 'amp'), sr);
    await writeFile(
      join(userData, 'devices.json'),
      JSON.stringify({
        schemaVersion: 1,
        selectedDeviceId: 'old-id',
        inputs: [
          {
            deviceId: 'old-id',
            label: 'Fake Audio Input 1',
            kind: 'mic',
            sampleRate: 48000,
            channels: 1,
            latencyMs: 80,
            jitterMs: 10,
            noiseFloorDb: -70,
            clarityGate: 0.9,
            timingWindowMs: 120,
            output: 'headphones',
          },
        ],
      }),
    );

    const app = await launch([
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
    ]);
    const page = await app.firstWindow();
    const errors = watchErrors(page);
    await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Mic', { timeout: 15_000 });
    await importFullSong(app, page);
    // Those bars of the imported song (as Results' "practise these bars slower" opens them).
    await page.evaluate((r) => {
      window.location.hash = `${window.location.hash}&from=${r.from}&to=${r.to}`;
    }, range);
    await expect(page.getByTestId('play-title')).toContainText('Bars 47-51');
    await expect(page.getByTestId('mic-banner')).toBeVisible();
    await page.getByTestId('play-toggle').click();
    // Wait mode moves on as each expected step is heard; no skipping.
    await expect(page.getByTestId('heard-count')).toHaveText(/^([5-9]|\d\d+) of \d+ heard$/, {
      timeout: 60_000,
    });
    await page.getByTestId('play-done').click();
    await expect(page.getByTestId('song-results')).toBeVisible();
    const scoreText = (await page.getByTestId('results-score').textContent()) ?? '';
    expect(Number(scoreText.replace('%', ''))).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await app.close();
  });

  test('wait mode hears single notes (Ode to Joy), and play along starts with its backing', async () => {
    test.setTimeout(120_000);
    const sr = 48000;
    // Ode to Joy, bar 1: E E F G on the thinnest string (open, open, fret 1, fret 3).
    const melody = [0, 0, 1, 3];
    const strums: StrumSpec[] = [];
    let t = 0.6;
    melody.forEach((fret, i) => {
      for (let k = 0; k < 3; k++) {
        strums.push({
          atS: t,
          frets: [null, null, null, null, null, fret],
          amplitude: 0.08,
          seed: i * 3 + k + 1,
        });
        t += 0.8;
      }
    });
    const wav = join(userData, 'ode.wav');
    await writeWav(wav, asInput(renderStrums(t + 1, sr, strums), sr, 'amp'), sr);
    await writeFile(
      join(userData, 'devices.json'),
      JSON.stringify({
        schemaVersion: 1,
        selectedDeviceId: 'old-id',
        inputs: [
          {
            deviceId: 'old-id',
            label: 'Fake Audio Input 1',
            kind: 'usb-amp',
            sampleRate: 48000,
            channels: 1,
            latencyMs: 30,
            jitterMs: 5,
            noiseFloorDb: -80,
            clarityGate: 0.9,
            timingWindowMs: 80,
            output: 'headphones',
          },
        ],
      }),
    );
    const app = await launch([
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
    ]);
    const page = await app.firstWindow();
    const errors = watchErrors(page);
    await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Amp', { timeout: 15_000 });
    await page.evaluate(() => (window.location.hash = '#/play?song=ode-to-joy&from=0&to=0'));
    await expect(page.getByTestId('play-title')).toContainText('Bars 1-1');
    await page.getByTestId('play-toggle').click();
    await expect(page.getByTestId('song-diagram')).toHaveAttribute('aria-label', /thinnest/);
    await expect(page.getByTestId('heard-count')).toHaveText('4 of 4 heard', { timeout: 60_000 });
    await expect(page.getByTestId('feedback')).toContainText('You reached the end');

    // Play along on an imported song with other parts: the backing band loads (alphaTab's
    // synth on the capture clock), the count-in starts, nothing goes wrong.
    await importFullSong(app, page);
    await page.getByRole('radio', { name: 'Play along' }).click();
    await expect(page.getByText('Loading the backing band…')).toHaveCount(0, { timeout: 30_000 });
    await page.getByTestId('play-toggle').click();
    await expect(page.getByTestId('feedback')).toContainText('Get ready');
    await expect(page.getByText('could not load')).toHaveCount(0);
    await page.waitForTimeout(4000);
    await page.getByTestId('play-toggle').click();
    expect(errors).toEqual([]);
    await app.close();
  });
});
