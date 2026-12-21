import { beforeEach, describe, expect, it, vi } from 'vitest';

const p = vi.hoisted(() => ({
  setStyle: vi.fn(async () => undefined),
  setOverlays: vi.fn(async () => undefined),
  hide: vi.fn(async () => undefined),
  addListener: vi.fn(async (_event: string, _cb: unknown) => ({ remove: vi.fn() })),
  exitApp: vi.fn(),
  open: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
}));
vi.mock('@capacitor/status-bar', () => ({
  StatusBar: { setStyle: p.setStyle, setOverlaysWebView: p.setOverlays },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}));
vi.mock('@capacitor/splash-screen', () => ({ SplashScreen: { hide: p.hide } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: p.addListener, exitApp: p.exitApp } }));
vi.mock('@capacitor/browser', () => ({ Browser: { open: p.open, close: p.close } }));

async function load(platform: 'web' | 'ios' | 'android') {
  vi.resetModules();
  vi.doMock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform },
  }));
  return import('./native');
}

beforeEach(() => {
  Object.values(p).forEach((fn) => fn.mockClear());
  document.documentElement.className = '';
  document.documentElement.removeAttribute('data-theme');
});

describe('in a browser', () => {
  it('is not native, and lets people buy plans', async () => {
    const n = await load('web');
    expect(n.isNative).toBe(false);
    expect(n.platform).toBe('web');
    expect(n.canPurchaseHere).toBe(true);
  });

  it('does nothing at startup: no CSS classes, no plugins', async () => {
    const n = await load('web');
    await n.initNative();
    expect(document.documentElement.className).toBe('');
    expect(p.setStyle).not.toHaveBeenCalled();
    expect(p.hide).not.toHaveBeenCalled();
    expect(p.addListener).not.toHaveBeenCalled();
  });

  it('opens external pages by navigating the window', async () => {
    const location = { href: '' };
    vi.stubGlobal('location', location);
    const n = await load('web');
    await n.openExternal('https://checkout.stripe.test/s');
    expect(location.href).toBe('https://checkout.stripe.test/s');
    expect(p.open).not.toHaveBeenCalled();
  });

  it('has nothing to close, and leaves the status bar alone', async () => {
    const n = await load('web');
    await n.closeExternal();
    await n.syncStatusBar('dark');
    expect(p.close).not.toHaveBeenCalled();
    expect(p.setStyle).not.toHaveBeenCalled();
  });
});

describe('in the native app', () => {
  it('hides in-app plan purchases by default, since the app stores want their own billing', async () => {
    expect((await load('ios')).canPurchaseHere).toBe(false);
    expect((await load('android')).canPurchaseHere).toBe(false);
  });

  it('allows purchases when VITE_ENABLE_NATIVE_PURCHASES=true', async () => {
    vi.stubEnv('VITE_ENABLE_NATIVE_PURCHASES', 'true');
    expect((await load('ios')).canPurchaseHere).toBe(true);
    vi.unstubAllEnvs();
  });

  it('only treats the exact string "true" as enabling purchases', async () => {
    vi.stubEnv('VITE_ENABLE_NATIVE_PURCHASES', '1');
    expect((await load('ios')).canPurchaseHere).toBe(false);
    vi.unstubAllEnvs();
  });

  it('opens Stripe and Spotify in the in-app browser instead of navigating the app away', async () => {
    const location = { href: 'capacitor://localhost/' };
    vi.stubGlobal('location', location);
    const n = await load('ios');
    await n.openExternal('https://accounts.spotify.com/authorize');
    expect(p.open).toHaveBeenCalledWith({ url: 'https://accounts.spotify.com/authorize' });
    expect(location.href).toBe('capacitor://localhost/');
  });

  it('closes the in-app browser, and shrugs off a platform that cannot', async () => {
    const n = await load('android');
    await n.closeExternal();
    expect(p.close).toHaveBeenCalled();
    p.close.mockRejectedValueOnce(new Error('not supported on android'));
    await expect(n.closeExternal()).resolves.toBeUndefined();
  });

  it('tags <html> so CSS can target the app shell and the platform', async () => {
    const n = await load('ios');
    await n.initNative();
    expect(document.documentElement).toHaveClass('is-native', 'is-ios');
    expect(document.documentElement).not.toHaveClass('is-android');
  });

  it.each([
    ['dark', 'DARK'],
    ['light', 'LIGHT'],
  ])('styles the status bar for the %s theme at launch', async (theme, style) => {
    document.documentElement.setAttribute('data-theme', theme);
    const n = await load('ios');
    await n.initNative();
    expect(p.setStyle).toHaveBeenCalledWith({ style });
  });

  it('hides the splash screen once ready', async () => {
    const n = await load('ios');
    await n.initNative();
    expect(p.hide).toHaveBeenCalled();
  });

  it('lets web content draw under the Android status bar, but not the iOS one', async () => {
    await (await load('android')).initNative();
    expect(p.setOverlays).toHaveBeenCalledWith({ overlay: true });
    p.setOverlays.mockClear();
    await (await load('ios')).initNative();
    expect(p.setOverlays).not.toHaveBeenCalled();
  });

  it('still finishes startup (and hides the splash) when the status bar plugin fails', async () => {
    p.setStyle.mockRejectedValueOnce(new Error('plugin unavailable'));
    const n = await load('ios');
    await expect(n.initNative()).resolves.toBeUndefined();
    expect(p.hide).toHaveBeenCalled();
  });

  it('keeps status bar icons readable when the theme is switched while the app is open', async () => {
    const n = await load('ios');
    await n.syncStatusBar('dark');
    expect(p.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    await n.syncStatusBar('light');
    expect(p.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });
  });

  describe('Android back button', () => {
    async function backHandler() {
      const n = await load('android');
      await n.initNative();
      const call = p.addListener.mock.calls.find((c) => c[0] === 'backButton');
      expect(call).toBeDefined();
      return call![1] as (e: { canGoBack: boolean }) => void;
    }

    it('goes back through history when there is somewhere to go', async () => {
      const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(3);
      (await backHandler())({ canGoBack: true });
      expect(back).toHaveBeenCalled();
      expect(p.exitApp).not.toHaveBeenCalled();
    });

    it('exits the app from the first screen', async () => {
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(1);
      (await backHandler())({ canGoBack: false });
      expect(p.exitApp).toHaveBeenCalled();
    });

    it('exits rather than going nowhere when the WebView says it can go back but history is empty', async () => {
      const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(1);
      (await backHandler())({ canGoBack: true });
      expect(back).not.toHaveBeenCalled();
      expect(p.exitApp).toHaveBeenCalled();
    });
  });
});
