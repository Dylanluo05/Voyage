import { describe, expect, it, vi } from 'vitest';
import type { PublicSidequest } from '../types';
import { directionsLink, distanceKm, formatDistance, hasPlaces, mapsLink, nearestPlace } from './geo';

const quest = (places: Array<{ name: string; lat: number; lng: number }> | undefined) => ({ places }) as unknown as PublicSidequest;

describe('distanceKm', () => {
  it('is zero between a point and itself', () => {
    expect(distanceKm({ lat: 10, lng: 20 }, { lat: 10, lng: 20 })).toBe(0);
  });
  it('matches known great-circle distances', () => {
    const nyc = { lat: 40.7128, lng: -74.006 };
    const la = { lat: 34.0522, lng: -118.2437 };
    expect(distanceKm(nyc, la)).toBeGreaterThan(3925);
    expect(distanceKm(nyc, la)).toBeLessThan(3950);
    expect(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.19, 1);
  });
  it('is symmetric and survives antipodes without NaN', () => {
    const a = { lat: 48.85, lng: 2.35 };
    const b = { lat: -33.87, lng: 151.21 };
    expect(distanceKm(a, b)).toBeCloseTo(distanceKm(b, a), 6);
    expect(Number.isNaN(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 }))).toBe(false);
    expect(Number.isNaN(distanceKm({ lat: 90, lng: 0 }, { lat: -90, lng: 0 }))).toBe(false);
  });
});

describe('hasPlaces / nearestPlace', () => {
  const places = [{ name: 'Far', lat: 40.0, lng: -74.0 }, { name: 'Near', lat: 40.71, lng: -74.0 }];

  it('knows whether a quest is pinned anywhere', () => {
    expect(hasPlaces(quest(places))).toBe(true);
    expect(hasPlaces(quest([]))).toBe(false);
    expect(hasPlaces(quest(undefined))).toBe(false);
  });

  it('picks the closest pin and reports how far it is', () => {
    const best = nearestPlace(quest(places), { lat: 40.7128, lng: -74.006 });
    expect(best?.place.name).toBe('Near');
    expect(best!.km).toBeLessThan(1);
  });

  it('is null for a quest with no pins', () => {
    expect(nearestPlace(quest([]), { lat: 0, lng: 0 })).toBeNull();
    expect(nearestPlace(quest(undefined), { lat: 0, lng: 0 })).toBeNull();
  });
});

describe('formatDistance', () => {
  async function load(language: string) {
    vi.resetModules();
    vi.stubGlobal('navigator', { ...navigator, language });
    return import('./geo');
  }

  it('shows miles to US locales', async () => {
    const { formatDistance: f, UNIT_LABEL } = await load('en-US');
    expect(UNIT_LABEL).toBe('mi');
    expect(f(0.05)).toBe('right here');
    expect(f(1)).toBe('0.6 mi away');
    expect(f(16.09344)).toBe('10 mi away');
    expect(f(1609.344)).toBe('1,000 mi away');
  });

  it('shows kilometres everywhere else', async () => {
    const { formatDistance: f, UNIT_LABEL } = await load('fr-FR');
    expect(UNIT_LABEL).toBe('km');
    expect(f(0.05)).toBe('right here');
    expect(f(2.34)).toBe('2.3 km away');
    expect(f(12.4)).toBe('12 km away');
  });

  it('exists in the default locale too', () => {
    expect(formatDistance(0)).toBe('right here');
  });
});

describe('map links', () => {
  it('build Google Maps search and directions URLs', () => {
    expect(mapsLink({ lat: 1.5, lng: -2.5 })).toBe('https://www.google.com/maps/search/?api=1&query=1.5,-2.5');
    expect(directionsLink({ lat: 1.5, lng: -2.5 })).toBe('https://www.google.com/maps/dir/?api=1&destination=1.5,-2.5');
  });
});
