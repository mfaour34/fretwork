// Accessibility checks (M5) without extra tools: on every screen, Tab reaches each control
// in turn and each one shows a clear focus ring and has a name; radio groups follow the
// arrow keys; Space opens a link; Escape closes menus; "reduce motion" stops transitions.
// No audio input is set up, so nothing opens a device.

import { mkdtemp, rm } from 'node:fs/promises';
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
let userData: string;

async function launch(): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), appDir],
    env,
  });
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-a11y-'));
});

test.afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

interface Stop {
  /** "button 'Start practice'" */
  what: string;
  /** What is wrong with it, or empty. */
  problems: string[];
}

/** Tabs through the page (at most `max` stops, until focus comes round again). */
async function tabThrough(page: Page, max = 60): Promise<Stop[]> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const stops: Stop[] = [];
  const seen = new Set<string>();
  for (let k = 0; k < max; k++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const labelledBy = el.getAttribute('aria-labelledby');
      // Roughly the accessible name: aria-label, aria-labelledby, a <label>, the text, title.
      const name = (
        el.getAttribute('aria-label') ||
        (labelledBy
          ? labelledBy
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? '')
              .join(' ')
          : '') ||
        (el as HTMLInputElement).labels?.[0]?.textContent ||
        el.textContent ||
        el.getAttribute('title') ||
        ''
      ).trim();
      const ring =
        (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2) ||
        (s.boxShadow !== 'none' && s.boxShadow !== '');
      const problems: string[] = [];
      if (!ring) problems.push('no visible focus ring');
      if (!name) problems.push('no name');
      if (r.width < 1 || r.height < 1) problems.push('not visible');
      // A stable key for the element: its path in the document.
      const path: string[] = [];
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        path.unshift(`${n.tagName}:${[...(n.parentElement?.children ?? [])].indexOf(n)}`);
      }
      return {
        key: path.join('/'),
        what: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} '${name.slice(0, 40)}'`,
        problems,
      };
    });
    if (!stop) continue;
    if (seen.has(stop.key)) break;
    seen.add(stop.key);
    stops.push({ what: stop.what, problems: stop.problems });
  }
  return stops;
}

const SCREENS: [string, RegExp | string][] = [
  ['#/', 'Welcome back'],
  ['#/chords', 'Choose what to practise'],
  ['#/chord-drill?set=A,D', 'Step 1 of 4 · String check'],
  ['#/one-minute?pair=A,D', 'One-minute changes · A and D'],
  ['#/import', 'Songs'],
  ['#/play?lesson=ode-to-joy', /Ode to Joy/],
  ['#/results', 'Progress'],
  ['#/setup', 'How is your guitar connected?'],
];

test('every screen: Tab reaches each control, each with a focus ring and a name', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  const report: string[] = [];
  for (const [hash, heading] of SCREENS) {
    await page.evaluate((h) => (window.location.hash = h), hash);
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(heading, {
      timeout: 20_000,
    });
    const stops = await tabThrough(page);
    expect(stops.length, `${hash}: nothing to tab to`).toBeGreaterThan(0);
    for (const s of stops) {
      if (s.problems.length) report.push(`${hash} ${s.what}: ${s.problems.join(', ')}`);
    }
  }
  expect(report).toEqual([]);
  await app.close();
});

test('keyboard: arrows in radio groups, Space on links, Escape closes menus', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  // Space opens a link that looks like a button.
  await page.getByRole('link', { name: 'Start practice' }).focus();
  await page.keyboard.press(' ');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 1 of 4 · String check');

  // Arrow keys choose the speed.
  const speed = page.getByRole('radiogroup', { name: 'Speed' });
  await speed.getByRole('radio', { name: '50%' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(speed.getByRole('radio', { name: '75%' })).toHaveAttribute('aria-checked', 'true');
  await expect(speed.getByRole('radio', { name: '75%' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(speed.getByRole('radio', { name: '50%' })).toHaveAttribute('aria-checked', 'true');
  // Enter and Space press buttons.
  await page.getByRole('button', { name: 'Move on: when clean' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Move on: on the beat' })).toBeFocused();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Move on: when clean' })).toBeFocused();

  // Escape closes "Pick my own chords" and puts focus back on its button.
  await page.evaluate(() => (window.location.hash = '#/chords'));
  const pick = page.getByRole('button', { name: 'Pick my own chords' });
  await pick.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: /^Pick up to/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: /^Pick up to/ })).toHaveCount(0);
  await expect(pick).toBeFocused();
  await expect(pick).toHaveAttribute('aria-expanded', 'false');

  // The chord path is a radio group: arrows move the chord shown below it.
  const path = page.getByRole('radiogroup', { name: 'Chords on your path' });
  await path.getByRole('radio', { name: /^A,/ }).click();
  await expect(path.getByRole('radio', { name: /^A,/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(path.getByRole('radio', { name: /^D,/ })).toHaveAttribute('aria-checked', 'true');
  await expect(path.getByRole('radio', { name: /^D,/ })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Practise D' })).toBeVisible();

  // Escape closes a chord picker ("Practise a change: between [A] and [D]") and puts focus back.
  const first = page.getByRole('button', { name: /^First chord: / });
  await first.focus();
  await page.keyboard.press('Enter');
  const choices = page.getByRole('group', { name: 'Choose the first chord' });
  await expect(choices).toBeVisible();
  await expect(choices.getByRole('button', { pressed: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(choices).toHaveCount(0);
  await expect(first).toBeFocused();

  // Escape closes Play's Sound menu too.
  await page.evaluate(() => (window.location.hash = '#/play?lesson=ode-to-joy'));
  await expect(page.getByTestId('play-title')).toContainText('Ode to Joy', { timeout: 20_000 });
  // The practice modes, Listen first, follow the arrow keys too.
  const modes = page.getByRole('radiogroup', { name: 'Practice mode' });
  await modes.getByRole('radio', { name: 'Wait for me' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(modes.getByRole('radio', { name: 'Listen' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(modes.getByRole('radio', { name: 'Listen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(modes.getByRole('radio', { name: 'Wait for me' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  const sound = page.getByRole('button', { name: 'Sound', exact: true });
  await sound.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('group', { name: 'Sound', exact: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(sound).toBeFocused();

  await app.close();
});

test('the feedback sentence is in a live region; reduce motion stops transitions', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  await page.evaluate(() => (window.location.hash = '#/chord-drill?set=A,D'));
  await expect(page.getByTestId('feedback')).toBeVisible();
  // The sentence sits inside a polite live region that was there before it.
  expect(
    await page
      .getByTestId('feedback')
      .evaluate((el) => el.closest('[role="status"], [aria-live]') !== null),
  ).toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const duration = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.transition = 'opacity 2s';
    document.body.append(probe);
    const d = parseFloat(getComputedStyle(probe).transitionDuration);
    probe.remove();
    return d;
  });
  expect(duration).toBeLessThan(0.01);
  await app.close();
});
