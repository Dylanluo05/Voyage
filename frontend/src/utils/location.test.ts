import { beforeEach, describe, expect, it, vi } from 'vitest';

const geo = vi.hoisted(() => ({ check: vi.fn(), request: vi.fn(), get: vi.fn() }));
vi.mock('@capacitor/geolocation', () => ({
  Geolocation: { checkPermissions: geo.check, requestPermissions: geo.request, getCurrentPosition: geo.get },
}));

async function load(native: boolean) {
  vi.resetModules();
  vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => (native ? 'ios' : 'web') } }));
  return import('./location');
}
const position = (lat: number, lng: number) => ({ coords: { latitude: lat, longitude: lng } });
beforeEach(() => Object.values(geo).forEach((f) => f.mockReset()));

describe('in a browser', () => {
  const setGeolocation = (impl: unknown) => Object.defineProperty(navigator, 'geolocation', { value: impl, configurable: true });

  it('reports "unsupported" when the browser has no geolocation', async () => {
    setGeolocation(undefined);
    const { getCurrentLocation } = await load(false);
    await expect(getCurrentLocation()).rejects.toMatchObject({ kind: 'unsupported' });
  });

  it('resolves with the position', async () => {
    setGeolocation({ getCurrentPosition: (ok: (p: unknown) => void) => ok(position(40.7, -74)) });
    const { getCurrentLocation } = await load(false);
    expect(await getCurrentLocation()).toEqual({ lat: 40.7, lng: -74 });
  });

  it('distinguishes a refusal from an unavailable position', async () => {
    setGeolocation({ getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) => fail({ code: 1, PERMISSION_DENIED: 1 }) });
    let { getCurrentLocation } = await load(false);
    await expect(getCurrentLocation()).rejects.toMatchObject({ kind: 'denied' });

    setGeolocation({ getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) => fail({ code: 2, PERMISSION_DENIED: 1 }) });
    ({ getCurrentLocation } = await load(false));
    await expect(getCurrentLocation()).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('rejects with a LocationError carrying its kind as the message', async () => {
    setGeolocation(undefined);
    const { getCurrentLocation, LocationError } = await load(false);
    const err = await getCurrentLocation().catch((e) => e);
    expect(err).toBeInstanceOf(LocationError);
    expect(err.message).toBe('unsupported');
  });
});

describe('in the native app', () => {
  it('reads the position straight away when permission is already granted', async () => {
    geo.check.mockResolvedValue({ location: 'granted' });
    geo.get.mockResolvedValue(position(1, 2));
    const { getCurrentLocation } = await load(true);
    expect(await getCurrentLocation()).toEqual({ lat: 1, lng: 2 });
    expect(geo.request).not.toHaveBeenCalled();
  });

  it('accepts approximate ("coarse") permission', async () => {
    geo.check.mockResolvedValue({ location: 'denied', coarseLocation: 'granted' });
    geo.get.mockResolvedValue(position(1, 2));
    const { getCurrentLocation } = await load(true);
    await expect(getCurrentLocation()).resolves.toEqual({ lat: 1, lng: 2 });
    expect(geo.request).not.toHaveBeenCalled();
  });

  it('shows the OS permission prompt when it has not been decided, and proceeds if allowed', async () => {
    geo.check.mockResolvedValue({ location: 'prompt' });
    geo.request.mockResolvedValue({ location: 'granted' });
    geo.get.mockResolvedValue(position(3, 4));
    const { getCurrentLocation } = await load(true);
    expect(await getCurrentLocation()).toEqual({ lat: 3, lng: 4 });
    expect(geo.request).toHaveBeenCalledWith({ permissions: ['location'] });
  });

  it('stops with "denied" if the person says no, without reading the position', async () => {
    geo.check.mockResolvedValue({ location: 'prompt' });
    geo.request.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });
    const { getCurrentLocation } = await load(true);
    await expect(getCurrentLocation()).rejects.toMatchObject({ kind: 'denied' });
    expect(geo.get).not.toHaveBeenCalled();
  });

  it.each([
    ['Location permission was denied', 'denied'],
    ['User denied permission', 'denied'],
    ['Location services are disabled', 'unavailable'],
    ['timeout', 'unavailable'],
  ])('classifies the plugin error "%s" as %s', async (message, kind) => {
    geo.check.mockResolvedValue({ location: 'granted' });
    geo.get.mockRejectedValue(new Error(message));
    const { getCurrentLocation } = await load(true);
    await expect(getCurrentLocation()).rejects.toMatchObject({ kind });
  });

  it('asks for a cheap, cached fix rather than draining the battery', async () => {
    geo.check.mockResolvedValue({ location: 'granted' });
    geo.get.mockResolvedValue(position(0, 0));
    const { getCurrentLocation } = await load(true);
    await getCurrentLocation();
    expect(geo.get).toHaveBeenCalledWith({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
  });
});
