import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../config/env';
import { appLink, httpsReturnUrl, returnUrl } from './appLinks';

const original = [...env.clientOrigins];
afterEach(() => {
  env.clientOrigins = [...original];
});

describe('appLink', () => {
  it('wraps an in-app path in the voyage:// scheme', () => {
    expect(appLink('/trips/1')).toBe('voyage://open?path=%2Ftrips%2F1');
  });

  it('keeps a path with its own query string intact through URL parsing', () => {
    const link = appLink('/trips/1?playlist_exported=https%3A%2F%2Fopen.spotify.com%2Fx&a=b');
    const parsed = new URL(link);
    expect(parsed.protocol).toBe('voyage:');
    expect(parsed.searchParams.get('path')).toBe('/trips/1?playlist_exported=https%3A%2F%2Fopen.spotify.com%2Fx&a=b');
  });
});

describe('returnUrl / httpsReturnUrl', () => {
  it('sends web clients to the web origin', () => {
    expect(returnUrl(false, '/trips/1')).toBe('https://voyagetravel.app/trips/1');
    expect(httpsReturnUrl(false, '/subscription?success=1')).toBe('https://voyagetravel.app/subscription?success=1');
  });

  it('sends native clients straight into the app', () => {
    expect(returnUrl(true, '/trips/1')).toBe('voyage://open?path=%2Ftrips%2F1');
  });

  it('routes native Stripe returns through the https /app-return page', () => {
    expect(httpsReturnUrl(true, '/subscription?success=1')).toBe(
      'https://voyagetravel.app/app-return?to=%2Fsubscription%3Fsuccess%3D1',
    );
  });

  it.each([
    ['capacitor first', ['capacitor://localhost', 'https://localhost', 'https://voyagetravel.app']],
    ['http localhost first', ['http://localhost', 'https://voyagetravel.app']],
    ['https localhost (Android default scheme) first', ['https://localhost', 'https://voyagetravel.app']],
  ])('never uses a native app origin as the web origin (%s)', (_label, origins) => {
    env.clientOrigins = origins;
    expect(returnUrl(false, '/x')).toBe('https://voyagetravel.app/x');
    expect(httpsReturnUrl(true, '/x')).toBe('https://voyagetravel.app/app-return?to=%2Fx');
  });
});
