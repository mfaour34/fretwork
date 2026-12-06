import { describe, expect, it } from 'vitest';
import { type AppLocation, isAppUrl, shouldAllow } from './permissions';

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

describe('shouldAllow', () => {
  it('allows audio capture for the app', () => {
    expect(shouldAllow({ permission: 'media', url: winPage, mediaTypes: ['audio'] }, win)).toBe(
      true,
    );
    expect(shouldAllow({ permission: 'media', url: winPage }, win)).toBe(true);
  });

  it('denies the camera', () => {
    expect(
      shouldAllow({ permission: 'media', url: winPage, mediaTypes: ['audio', 'video'] }, win),
    ).toBe(false);
  });

  it('denies media for any other page', () => {
    expect(
      shouldAllow({ permission: 'media', url: 'https://example.com', mediaTypes: ['audio'] }, win),
    ).toBe(false);
  });

  it('denies every other permission, even for the app', () => {
    for (const permission of [
      'geolocation',
      'notifications',
      'clipboard-read',
      'display-capture',
    ]) {
      expect(shouldAllow({ permission, url: winPage }, win)).toBe(false);
    }
  });
});
