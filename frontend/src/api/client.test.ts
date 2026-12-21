import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, ApiError, UNAUTHORIZED_EVENT, apiFetch, getToken, setToken } from './client';

const respond = (body: BodyInit | null, init: ResponseInit = {}) => new Response(body, init);
type FetchFn = (url: string, init: { headers: Headers }) => Promise<Response>;
const mockFetch = (res: Response | (() => Promise<Response>)) => {
  const fn = vi.fn<FetchFn>(typeof res === 'function' ? res : async () => res);
  vi.stubGlobal('fetch', fn);
  return fn;
};
const sentHeaders = (fn: ReturnType<typeof vi.fn<FetchFn>>, call = 0) => fn.mock.calls[call][1].headers;

let unauthorized: ReturnType<typeof vi.fn>;
beforeEach(() => {
  unauthorized = vi.fn();
  window.addEventListener(UNAUTHORIZED_EVENT, unauthorized);
});
afterEach(() => window.removeEventListener(UNAUTHORIZED_EVENT, unauthorized));

describe('token storage', () => {
  it('round-trips the token and removes it when set to null', () => {
    expect(getToken()).toBeNull();
    setToken('abc');
    expect(getToken()).toBe('abc');
    expect(localStorage.getItem('trip_planner_token')).toBe('abc');
    setToken(null);
    expect(getToken()).toBeNull();
  });
});

describe('apiFetch requests', () => {
  it('calls the configured API origin', async () => {
    const fn = mockFetch(respond('{}'));
    await apiFetch('/api/health');
    expect(API_URL).toBe('http://api.test');
    expect(fn.mock.calls[0][0]).toBe('http://api.test/api/health');
  });

  it('attaches the signed-in user\'s bearer token', async () => {
    setToken('tok-1');
    const fn = mockFetch(respond('{}'));
    await apiFetch('/api/trips');
    expect(sentHeaders(fn).get('Authorization')).toBe('Bearer tok-1');
  });

  it('sends no Authorization header when signed out', async () => {
    const fn = mockFetch(respond('{}'));
    await apiFetch('/api/trips');
    expect(sentHeaders(fn).has('Authorization')).toBe(false);
  });

  it('lets a caller supply its own Authorization (the SSE token call does)', async () => {
    setToken('tok-1');
    const fn = mockFetch(respond('{}'));
    await apiFetch('/x', { headers: { Authorization: 'Bearer other' } });
    expect(sentHeaders(fn).get('Authorization')).toBe('Bearer other');
  });

  it('sets JSON content type only when there is a body', async () => {
    const fn = mockFetch(async () => respond('{}')); // a fresh Response per call: a body can only be read once
    await apiFetch('/x', { method: 'POST', body: JSON.stringify({ a: 1 }) });
    expect(sentHeaders(fn).get('Content-Type')).toBe('application/json');
    await apiFetch('/y');
    expect(sentHeaders(fn, 1).has('Content-Type')).toBe(false);
  });
});

describe('apiFetch responses', () => {
  it('returns parsed JSON', async () => {
    mockFetch(respond(JSON.stringify({ hello: 'world' }), { status: 200 }));
    expect(await apiFetch('/x')).toEqual({ hello: 'world' });
  });

  it('returns undefined for 204 and for an empty body', async () => {
    mockFetch(respond(null, { status: 204 }));
    expect(await apiFetch('/x')).toBeUndefined();
    mockFetch(respond('', { status: 200 }));
    expect(await apiFetch('/x')).toBeUndefined();
  });

  it('throws an ApiError carrying the server\'s message, status and details', async () => {
    mockFetch(respond(JSON.stringify({ error: 'Trip not found', extra: 1 }), { status: 404 }));
    const err = await apiFetch('/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, message: 'Trip not found', details: { extra: 1 } });
  });

  it('falls back to the status text when the error body has no message', async () => {
    mockFetch(respond('{}', { status: 500, statusText: 'Internal Server Error' }));
    expect(await apiFetch('/x').catch((e) => e.message)).toBe('Internal Server Error');
  });

  it('turns a gateway\'s HTML error page into an ApiError instead of leaking a JSON SyntaxError', async () => {
    mockFetch(respond('<html><body>502 Bad Gateway</body></html>', { status: 502, statusText: 'Bad Gateway' }));
    const err = await apiFetch('/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(SyntaxError);
    expect(err).toMatchObject({ status: 502, message: 'Bad Gateway' });
  });

  it('reports a successful response that is not JSON as an unexpected response', async () => {
    mockFetch(respond('<html>captive portal</html>', { status: 200 }));
    const err = await apiFetch('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toMatch(/Unexpected response/);
  });

  it('lets a network failure through as-is, so callers can tell "offline" from "rejected"', async () => {
    mockFetch(async () => { throw new TypeError('Failed to fetch'); });
    const err = await apiFetch('/x').catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe('session expiry', () => {
  it('announces a 401 on a signed request so the app can sign the user out', async () => {
    setToken('stale');
    mockFetch(respond(JSON.stringify({ error: 'Invalid or expired token' }), { status: 401 }));
    await apiFetch('/api/trips').catch(() => undefined);
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it.each(['/api/auth/login', '/api/auth/me', '/api/auth/google'])('does not announce a 401 from %s, which handles its own', async (path) => {
    setToken('stale');
    mockFetch(respond('{}', { status: 401 }));
    await apiFetch(path).catch(() => undefined);
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('does not announce a 401 when nobody was signed in', async () => {
    mockFetch(respond('{}', { status: 401 }));
    await apiFetch('/api/trips').catch(() => undefined);
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it.each([403, 404, 429, 500])('does not announce a %i', async (status) => {
    setToken('tok');
    mockFetch(respond('{}', { status }));
    await apiFetch('/api/trips').catch(() => undefined);
    expect(unauthorized).not.toHaveBeenCalled();
  });
});
