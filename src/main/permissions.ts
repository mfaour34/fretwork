// Permission handling. Only the app's own pages may use the microphone or the amp's USB
// input ("media", audio only). Everything else is denied. M2 opens the input stream.

import { fileURLToPath } from 'node:url';
import { posix, win32 } from 'node:path';
import type { Session } from 'electron';

export interface AppLocation {
  /** The dev server URL in `npm run dev` (ELECTRON_RENDERER_URL), else undefined. */
  devServerUrl?: string | undefined;
  /** The folder holding the built renderer (out/renderer) for file:// loads. */
  rendererDir: string;
  /** Defaults to process.platform; tests pass it to cover Windows paths. */
  platform?: NodeJS.Platform;
}

function isInside(dir: string, path: string, platform: NodeJS.Platform): boolean {
  const p = platform === 'win32' ? win32 : posix;
  // Windows paths are case-insensitive, and Chromium may change the drive letter's case.
  const a = platform === 'win32' ? dir.toLowerCase() : dir;
  const b = platform === 'win32' ? path.toLowerCase() : path;
  const rel = p.relative(a, b);
  return rel !== '' && !rel.startsWith('..') && !p.isAbsolute(rel);
}

/** True if `url` is one of the app's own pages. */
export function isAppUrl(url: string | undefined, app: AppLocation): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (app.devServerUrl) {
    try {
      if (parsed.origin === new URL(app.devServerUrl).origin) return true;
    } catch {
      // A bad dev server URL matches nothing.
    }
  }
  if (parsed.protocol === 'file:') {
    const platform = app.platform ?? process.platform;
    parsed.hash = '';
    parsed.search = '';
    let path: string;
    try {
      path = fileURLToPath(parsed, { windows: platform === 'win32' });
    } catch {
      return false;
    }
    return isInside(app.rendererDir, path, platform);
  }
  return false;
}

type MediaType = 'audio' | 'video' | 'unknown';

export interface MediaRequest {
  permission: string;
  url: string | undefined;
  /** The media types asked for. */
  mediaTypes?: readonly MediaType[] | undefined;
}

export interface MediaCheck {
  permission: string;
  url: string | undefined;
  /** The one media type being checked. */
  mediaType?: MediaType | undefined;
}

/**
 * Permission requests (getUserMedia): audio capture only, from the app's own pages.
 * A request must name its media types, and every one must be audio.
 */
export function shouldAllowRequest(request: MediaRequest, app: AppLocation): boolean {
  if (request.permission !== 'media') return false;
  const types = request.mediaTypes;
  if (!types?.length || !types.every((t) => t === 'audio')) return false;
  return isAppUrl(request.url, app);
}

/**
 * Permission checks (permissions.query, enumerateDevices labels): the same rule, one type at
 * a time. enumerateDevices checks audio for microphone and speaker labels and video for
 * camera labels, so allowing only 'audio' keeps device names visible in M2's input list.
 */
export function shouldAllowCheck(check: MediaCheck, app: AppLocation): boolean {
  if (check.permission !== 'media' || check.mediaType !== 'audio') return false;
  return isAppUrl(check.url, app);
}

export function installPermissionHandlers(session: Session, app: AppLocation): void {
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    const url = details.requestingUrl || webContents.getURL();
    const allowed = shouldAllowRequest({ permission, url, mediaTypes }, app);
    if (process.env.FRETWORK_DEBUG_PERMISSIONS) {
      console.log('[permissions] request', permission, mediaTypes, url, allowed);
    }
    callback(allowed);
  });

  session.setPermissionCheckHandler((webContents, permission, _origin, details) => {
    const url = details.requestingUrl ?? webContents?.getURL();
    const allowed = shouldAllowCheck({ permission, url, mediaType: details.mediaType }, app);
    if (process.env.FRETWORK_DEBUG_PERMISSIONS) {
      console.log('[permissions] check', permission, details.mediaType, url, allowed);
    }
    return allowed;
  });
}
