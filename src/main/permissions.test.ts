import { describe, expect, it } from 'vitest';
import { type AppLocation, isAppUrl, shouldAllowCheck, shouldAllowRequest } from './permissions';

const win: AppLocation = {
  rendererDir:
    'C:\\Users\\p\\AppData\\Local\\Programs\\Fretwork\\resources\\app.asar\\out\\renderer',
  platform: 'win32',
};
const winPage =
  'file:///C:/Users/p/AppData/Local/Programs/Fretwork/resources/app.asar/out/renderer/index.html#/chords';

const linux: AppLocation = { rendererDir: '/opt/fretwork/out/renderer', platform: 'linux' };
const dev: AppLocation = { ...linux, devServerUrl: 'http://localhost:5173/' };

describe('isAppUrl', () => {
  it('accepts the built renderer page on Windows, ignoring the hash and case', () => {
    expect(isAppUrl(winPage, win)).toBe(true);
    expect(isAppUrl(winPage.replace('file:///C:', 'file:///c:'), win)).toBe(true);
  });

  it('accepts the built renderer page on Linux', () => {
    expect(isAppUrl('file:///opt/fretwork/out/renderer/index.html', linux)).toBe(true);
  });

  it('rejects other local files', () => {
    expect(isAppUrl('file:///C:/Users/p/Downloads/evil.html', win)).toBe(false);
    expect(isAppUrl('file:///opt/fretwork/out/renderer/../../evil.html', linux)).toBe(false);
    expect(isAppUrl('file:///opt/fretwork/out/renderer-evil/index.html', linux)).toBe(false);
  });

  it('accepts the dev server only when one is running', () => {
    expect(isAppUrl('http://localhost:5173/#/setup', dev)).toBe(true);
    expect(isAppUrl('http://localhost:5173/#/setup', linux)).toBe(false);
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false);
  });

  it('rejects web pages and junk', () => {
    expect(isAppUrl('https://example.com/', dev)).toBe(false);
    expect(isAppUrl('', dev)).toBe(false);
    expect(isAppUrl(undefined, dev)).toBe(false);
    expect(isAppUrl('not a url', dev)).toBe(false);
  });
});

describe('shouldAllowRequest (getUserMedia)', () => {
  const media = (mediaTypes?: ('audio' | 'video' | 'unknown')[], url = winPage) =>
    shouldAllowRequest({ permission: 'media', url, mediaTypes }, win);

  it('allows audio capture for the app', () => {
    expect(media(['audio'])).toBe(true);
  });

  it('denies requests that do not say they are audio only', () => {
    expect(media()).toBe(false);
    expect(media([])).toBe(false);
    expect(media(['unknown'])).toBe(false);
    expect(media(['audio', 'unknown'])).toBe(false);
  });

  it('denies the camera', () => {
    expect(media(['video'])).toBe(false);
    expect(media(['audio', 'video'])).toBe(false);
  });

  it('denies media for any other page', () => {
    expect(media(['audio'], 'https://example.com')).toBe(false);
  });

  it('denies every other permission, even for the app', () => {
    for (const permission of [
      'geolocation',
      'notifications',
      'clipboard-read',
      'display-capture',
    ]) {
      expect(shouldAllowRequest({ permission, url: winPage, mediaTypes: ['audio'] }, win)).toBe(
        false,
      );
    }
  });
});

describe('shouldAllowCheck (permissions.query, device labels)', () => {
  it('allows the audio check for the app', () => {
    expect(shouldAllowCheck({ permission: 'media', url: winPage, mediaType: 'audio' }, win)).toBe(
      true,
    );
  });

  it('denies video, unknown and missing media types', () => {
    for (const mediaType of ['video', 'unknown', undefined] as const) {
      expect(shouldAllowCheck({ permission: 'media', url: winPage, mediaType }, win)).toBe(false);
    }
  });

  it('denies other pages and other permissions', () => {
    expect(
      shouldAllowCheck(
        { permission: 'media', url: 'https://example.com', mediaType: 'audio' },
        win,
      ),
    ).toBe(false);
    expect(shouldAllowCheck({ permission: 'speaker-selection', url: winPage }, win)).toBe(false);
  });
});
