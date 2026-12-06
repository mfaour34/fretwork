// Smoke test: launches the built app (out/), checks Home, visits every screen,
// goes to Chords and switches player. Run `npm run build` first.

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

const appDir = resolve(__dirname, '..');

async function launch(userData: string): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Without ELECTRON_RENDERER_URL the app loads the built page, not a dev server.
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    // Linux runners (and WSL) lack the setuid sandbox helper; Windows doesn't need this.
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), appDir],
    env,
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

let userData: string;

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-'));
});

test.afterEach(async () => {
  // Windows may hold files for a moment after the app quits; cleanup must not fail the test.
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

test('opens Home, goes to Chords and switches player', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  // Home
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(page).toHaveTitle('Fretwork');
  // No input set up on this PC yet: the pill asks for Setup (and nothing opens a device).
  await expect(page.getByTestId('ready-pill')).toHaveText('Set up your input');
  await expect(page.getByTestId('ready-pill')).toHaveAttribute('data-tone', 'attention');
  const profile = page.getByTestId('profile-button');
  await expect(profile).toHaveText('1');
  await expect(profile).toHaveAttribute('aria-label', 'Player 1. Switch player');

  // The page is isolated: no Node, only the preload's API.
  expect(
    await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require),
  ).toBe('undefined');
  expect(await page.evaluate(() => typeof window.fretwork.profiles.setActive)).toBe('function');

  // Fonts come from the app bundle.
  const fontFaces = await page.evaluate(async () => [
    (await document.fonts.load('600 36px "Space Grotesk"')).length,
    (await document.fonts.load('400 15px "Inter"')).length,
  ]);
  expect(fontFaces.every((n) => n > 0)).toBe(true);

  // Chords
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Chords' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chords');
  await expect(nav.getByRole('link', { name: 'Chords' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('milestone-note')).toContainText('M3');

  // Switch to Player 2; it is saved in the store.
  await profile.click();
  await expect(profile).toHaveText('2');
  await expect(profile).toHaveAttribute('aria-label', 'Player 2. Switch player');
  const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'));
  expect(settings).toEqual({ schemaVersion: 1, activeProfileId: 'p2' });

  // Back to Home: still Player 2.
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(profile).toHaveText('2');

  expect(errors).toEqual([]);
  await app.close();

  // A restart keeps Player 2.
  const again = await launch(userData);
  const page2 = await again.firstWindow();
  await expect(page2.getByTestId('profile-button')).toHaveText('2');
  await again.close();
});

test('every screen opens with its title', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  const screens: [string, string, string][] = [
    ['#/chords', 'Chords', 'M3'],
    ['#/chord-drill', 'Chord drill', 'M3'],
    ['#/one-minute', 'One-minute changes', 'M3'],
    ['#/import', 'Songs', 'M4'],
    ['#/play', 'Practice', 'M4'],
    ['#/results', 'Progress', 'M5'],
  ];
  for (const [hash, title, milestone] of screens) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByTestId('milestone-note')).toContainText(milestone);
  }

  // Back buttons lead somewhere sensible.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  expect(errors).toEqual([]);
  await app.close();
});

test('Setup opens at step 1 without touching audio devices', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  await page.getByTestId('ready-pill').click();
  await expect(page).toHaveTitle('Input setup · Fretwork');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How is your guitar connected?');
  await expect(page.getByLabel('Step 1 of 3')).toBeVisible();
  await expect(page.getByRole('button', { name: /Amp with a USB cable/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Microphone/ })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Not sure? Just strum and the app will find it' }),
  ).toBeVisible();

  // Back home; still nothing set up.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(page.getByTestId('ready-pill')).toHaveText('Set up your input');

  expect(errors).toEqual([]);
  await app.close();
});

test('a saved amp that is not plugged in turns the pill into a warning', async () => {
  // devices.json from an earlier setup, for an amp this machine doesn't have.
  await writeFile(
    join(userData, 'devices.json'),
    JSON.stringify({
      schemaVersion: 1,
      selectedDeviceId: 'no-such-device',
      inputs: [
        {
          deviceId: 'no-such-device',
          label: 'Internal AUX Jack (Mustang LT 25) (1ed8:0037)',
          kind: 'usb-amp',
          sampleRate: 48000,
          channels: 1,
          latencyMs: 30,
          jitterMs: 4,
          noiseFloorDb: -90,
          clarityGate: 0.9,
          timingWindowMs: 80,
          output: 'headphones',
        },
      ],
    }),
  );
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  const pill = page.getByTestId('ready-pill');
  await expect(pill).toHaveText('Amp not found');
  await expect(pill).toHaveAttribute('data-tone', 'attention');
  const alert = page.getByTestId('input-alert');
  await expect(alert).toContainText("The amp isn't connected");
  await expect(alert.getByRole('button', { name: 'Use the microphone' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Amp or mic' })).toContainText(
    'Using the amp over USB',
  );

  // The pill links to Setup.
  await pill.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How is your guitar connected?');

  expect(errors).toEqual([]);
  await app.close();
});
