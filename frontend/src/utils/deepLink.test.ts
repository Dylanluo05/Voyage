import { describe, expect, it } from 'vitest';
import { appUrlForPath, isInAppPath, pathFromAppUrl, safeInAppPath } from './deepLink';

describe('isInAppPath / safeInAppPath', () => {
  it.each(['/', '/trips', '/trips/123?x=1#top', '/a/b/c'])('accepts %s', (p) => {
    expect(isInAppPath(p)).toBe(true);
    expect(safeInAppPath(p)).toBe(p);
  });

  it.each([
    ['a protocol-relative URL', '//evil.com'],
    ['a backslash host trick', '/\\evil.com'],
    ['an absolute URL', 'https://evil.com'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a relative path', 'trips/1'],
    ['an empty string', ''],
  ])('rejects %s', (_label, p) => {
    expect(isInAppPath(p)).toBe(false);
    expect(safeInAppPath(p)).toBe('/');
  });

  it('falls back for null and undefined, and honours a custom fallback', () => {
    expect(safeInAppPath(null)).toBe('/');
    expect(safeInAppPath(undefined, '/trips')).toBe('/trips');
  });
});

describe('pathFromAppUrl', () => {
  it('extracts the in-app path, with its own query string', () => {
    expect(pathFromAppUrl('voyage://open?path=%2Ftrips%2F123%3Fx%3D1')).toBe('/trips/123?x=1');
    expect(pathFromAppUrl('voyage://open?path=%2Fsubscription%3Fsuccess%3D1')).toBe('/subscription?success=1');
  });

  it.each([
    ['another scheme', 'https://open?path=%2Ftrips'],
    ['no path', 'voyage://open'],
    ['an empty path', 'voyage://open?path='],
    ['an off-site path', 'voyage://open?path=%2F%2Fevil.com'],
    ['a backslash path', 'voyage://open?path=%2F%5Cevil.com'],
    ['an absolute URL as the path', 'voyage://open?path=https%3A%2F%2Fevil.com'],
    ['garbage', 'not a url'],
    ['an empty string', ''],
  ])('rejects %s', (_label, url) => {
    expect(pathFromAppUrl(url)).toBeNull();
  });

  it('is the inverse of appUrlForPath', () => {
    for (const path of ['/', '/trips/1', '/trips/1?playlist_exported=https%3A%2F%2Fx.com%2Fp&a=b', '/a b/ü']) {
      expect(pathFromAppUrl(appUrlForPath(path))).toBe(path);
    }
  });
});
