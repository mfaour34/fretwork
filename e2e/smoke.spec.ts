// Smoke test: launches the built app (out/), checks Home, visits every screen,
// goes to Chords and switches player. Run `npm run build` first.

import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
  await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Amp');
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
    ['#/setup', 'How is your guitar connected?', 'M2'],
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
