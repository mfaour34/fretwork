// The app's 8 screens, plus the hidden "Record test takes" screen (M3), and hash-based
// routing (#/chords). Hash routes work the same from the dev server and from file:// in the
// packaged app.

export const SCREEN_IDS = [
  'home',
  'setup',
  'chords',
  'chord-drill',
  'one-minute',
  'import',
  'play',
  'results',
  'record-takes',
] as const;

export type ScreenId = (typeof SCREEN_IDS)[number];

/** Window titles. Songs is the import screen, Progress the results screen. */
export const SCREEN_TITLES: Record<ScreenId, string> = {
  home: 'Home',
  setup: 'Input setup',
  chords: 'Chords',
  'chord-drill': 'Chord drill',
  'one-minute': 'One-minute changes',
  import: 'Songs',
  play: 'Practice',
  results: 'Progress',
  'record-takes': 'Record test takes',
};

export function isScreenId(value: string): value is ScreenId {
  return (SCREEN_IDS as readonly string[]).includes(value);
}

/** "#/chords" → "chords". Anything unknown goes to Home. */
export function screenFromHash(hash: string): ScreenId {
  const id = hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? '';
  return isScreenId(id) ? id : 'home';
}

export function hrefFor(id: ScreenId): string {
  return id === 'home' ? '#/' : `#/${id}`;
}

/** The four top-navigation entries. "Songs" is the import screen, "Progress" the results. */
export const NAV_ITEMS: readonly { id: ScreenId; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'chords', label: 'Chords' },
  { id: 'import', label: 'Songs' },
  { id: 'results', label: 'Progress' },
];

/** Which top-navigation entry a screen belongs to. */
export function navSection(id: ScreenId): ScreenId {
  switch (id) {
    case 'chord-drill':
    case 'one-minute':
      return 'chords';
    case 'play':
      return 'import';
    case 'setup':
      return 'home';
    case 'record-takes':
      return 'results';
    default:
      return id;
  }
}

/** Setup, started in microphone mode (offered when the amp is unplugged). */
export const SETUP_MIC_HREF = '#/setup?input=mic';

/** The `?key=value` options after a screen in the hash ("#/setup?input=mic"). */
export function hashParams(hash: string): URLSearchParams {
  const q = hash.indexOf('?');
  return new URLSearchParams(q < 0 ? '' : hash.slice(q + 1));
}

/** Goes to a screen link ("#/one-minute?pair=A,E"); a new link starts the screen afresh. */
export function goTo(href: string): void {
  window.location.hash = href;
}
