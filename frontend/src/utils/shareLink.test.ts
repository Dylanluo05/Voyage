import { afterEach, describe, expect, it, vi } from 'vitest';

async function load(native: boolean) {
  vi.resetModules();
  vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web') } }));
  return import('./shareLink');
}
afterEach(() => vi.doUnmock('@capacitor/core'));

describe('webOrigin / tripShareUrl', () => {
  it('uses the current origin in a browser', async () => {
    const { webOrigin, tripShareUrl } = await load(false);
    expect(webOrigin()).toBe(window.location.origin);
    expect(tripShareUrl('abc123')).toBe(`${window.location.origin}/share/abc123`);
  });

  it('uses the public site inside the native app, never the WebView\'s own capacitor:// or https://localhost', async () => {
    const { webOrigin, tripShareUrl } = await load(true);
    expect(webOrigin()).toBe('https://voyagetravel.app');
    expect(tripShareUrl('abc123')).toBe('https://voyagetravel.app/share/abc123');
    expect(tripShareUrl('abc123')).not.toMatch(/localhost|capacitor:/);
  });

  it('honours VITE_WEB_URL and ignores a trailing slash', async () => {
    vi.stubEnv('VITE_WEB_URL', 'https://staging.voyagetravel.app//');
    const { webOrigin } = await load(true);
    expect(webOrigin()).toBe('https://staging.voyagetravel.app');
    vi.unstubAllEnvs();
  });

  it('falls back to the production site when VITE_WEB_URL is unset', async () => {
    vi.stubEnv('VITE_WEB_URL', '');
    const { webOrigin } = await load(true);
    expect(webOrigin()).toBe('https://voyagetravel.app');
    vi.unstubAllEnvs();
  });
});

describe('copyText', () => {
  const setClipboard = (writeText?: (t: string) => Promise<void>) =>
    Object.defineProperty(navigator, 'clipboard', { value: writeText ? { writeText } : undefined, configurable: true });
  const setExec = (impl: () => boolean) => Object.defineProperty(document, 'execCommand', { value: vi.fn(impl), configurable: true });

  it('uses the async Clipboard API when it works', async () => {
    const writeText = vi.fn(async () => undefined);
    setClipboard(writeText);
    const { copyText } = await load(false);
    expect(await copyText('hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('falls back to a temporary textarea when the Clipboard API refuses', async () => {
    setClipboard(async () => { throw new DOMException('denied', 'NotAllowedError'); });
    setExec(() => true);
    const { copyText } = await load(false);
    expect(await copyText('hello')).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('falls back when there is no Clipboard API at all', async () => {
    setClipboard(undefined);
    setExec(() => true);
    const { copyText } = await load(false);
    expect(await copyText('x')).toBe(true);
  });

  it('reports failure rather than throwing when nothing works', async () => {
    setClipboard(undefined);
    setExec(() => { throw new Error('unsupported'); });
    const { copyText } = await load(false);
    expect(await copyText('x')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  });
});
