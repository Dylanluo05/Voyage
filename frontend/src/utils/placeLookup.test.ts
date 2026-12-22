import { beforeEach, describe, expect, it, vi } from 'vitest';

const svc = { findPlaceFromQuery: vi.fn(), getDetails: vi.fn() };
const result = { name: 'Fuglen', formatted_address: 'Tokyo', place_id: 'gp1', geometry: { location: { lat: () => 35.66123456, lng: () => 139.69 } } };

beforeEach(() => {
  vi.resetModules();
  svc.findPlaceFromQuery.mockReset();
  svc.getDetails.mockReset();
  vi.stubGlobal('google', { maps: { places: { PlacesService: function () { return svc; } } } });
});

describe('lookupPlace', () => {
  it('searches with the city and country, and returns the match with its Google id', async () => {
    svc.findPlaceFromQuery.mockImplementation((_req, cb) => cb([result]));
    const { lookupPlace } = await import('./placeLookup');
    expect(await lookupPlace({ name: 'Fuglen', city: 'Tokyo', country: 'Japan' })).toEqual({ name: 'Fuglen', address: 'Tokyo', lat: 35.661235, lng: 139.69, googlePlaceId: 'gp1' });
    expect(svc.findPlaceFromQuery.mock.calls[0][0].query).toBe('Fuglen, Tokyo, Japan');
  });

  it('returns null when nothing matches, Google never answers, or Google is not loaded', async () => {
    vi.useFakeTimers();
    const { lookupPlace } = await import('./placeLookup');
    svc.findPlaceFromQuery.mockImplementationOnce((_req, cb) => cb(null));
    expect(await lookupPlace({ name: 'x' })).toBeNull();
    const pending = lookupPlace({ name: 'x' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeNull();
    vi.stubGlobal('google', undefined);
    vi.resetModules();
    expect(await (await import('./placeLookup')).lookupPlace({ name: 'x' })).toBeNull();
  });
});

describe('placePhoto', () => {
  it('returns the photo with its credit as plain text, and asks Google only once per place', async () => {
    svc.getDetails.mockImplementation((_req, cb) => cb({ photos: [{ getUrl: () => 'https://g/photo', html_attributions: ['<a href="https://x">Ann</a>'] }] }));
    const { placePhoto } = await import('./placeLookup');
    expect(await placePhoto('gp1')).toEqual({ url: 'https://g/photo', credit: 'Ann' });
    await placePhoto('gp1');
    expect(svc.getDetails).toHaveBeenCalledTimes(1);
  });
});
