// The Play screen's options in its link, besides the song, track and level (play-link.ts):
// `mode=wait|along`, `from=<bar>&to=<bar>` (positions in the unrolled song, 0-based),
// `speed=0.7`, `loop=1`. Results' "practise the weak bars slower" uses them.

import { hashParams } from '../app/routes';
import { parsePlayLink, playHref } from '../songs/play-link';
import type { PlayLink } from '../songs/types';
import type { BarRange } from './song-practice';
import type { PlayMode } from './song-screen';

export interface PlayOptions {
  link: PlayLink | null;
  mode?: PlayMode;
  range?: BarRange;
  speed?: number;
  loop?: boolean;
}

export const SPEED_MIN = 0.4;
export const SPEED_MAX = 1.2;

export function clampSpeed(x: number): number {
  return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, x)) * 10) / 10;
}

export function parsePlayOptions(hash: string): PlayOptions {
  const p = hashParams(hash);
  const out: PlayOptions = { link: parsePlayLink(hash) };
  const mode = p.get('mode');
  if (mode === 'wait' || mode === 'along' || mode === 'listen') out.mode = mode;
  const from = Number(p.get('from'));
  const to = Number(p.get('to'));
  if (
    p.has('from') &&
    p.has('to') &&
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 0 &&
    to >= from
  )
    out.range = { from, to };
  const speed = Number(p.get('speed'));
  if (p.has('speed') && Number.isFinite(speed) && speed > 0) out.speed = clampSpeed(speed);
  if (p.get('loop') === '1') out.loop = true;
  return out;
}

export function playOptionsHref(o: PlayOptions & { link: PlayLink }): string {
  const q = new URLSearchParams();
  if (o.mode) q.set('mode', o.mode);
  if (o.range) {
    q.set('from', String(o.range.from));
    q.set('to', String(o.range.to));
  }
  if (o.speed !== undefined) q.set('speed', String(o.speed));
  if (o.loop) q.set('loop', '1');
  const extra = q.toString();
  return playHref(o.link) + (extra ? `&${extra}` : '');
}
