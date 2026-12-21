import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, UNAUTHORIZED_EVENT, getToken, setToken } from '../api/client';
import type { User } from '../types';
import { AuthProvider, useAuth } from './AuthContext';

const api = vi.hoisted(() => ({
  fetchMe: vi.fn(), login: vi.fn(), register: vi.fn(), googleAuth: vi.fn(), verifyOtp: vi.fn(),
  resendOtp: vi.fn(), forgotPassword: vi.fn(), resetPassword: vi.fn(),
}));
vi.mock('../api/auth', () => api);
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../utils/analytics', () => analytics);

const ann: User = { id: 'u1', email: 'ann@example.com', name: 'Ann', isAdmin: false } as User;
const CACHE_KEY = 'trip_planner_user';

let ctx: ReturnType<typeof useAuth>;
function Probe() {
  ctx = useAuth();
  return null;
}
const mount = () => render(<AuthProvider><Probe /></AuthProvider>);
const settled = () => waitFor(() => expect(ctx.loading).toBe(false));
const networkDown = () => api.fetchMe.mockRejectedValue(new TypeError('Failed to fetch'));

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('starting up', () => {
  it('is signed out, without calling the server, when there is no saved token', async () => {
    mount();
    await settled();
    expect(ctx.user).toBeNull();
    expect(api.fetchMe).not.toHaveBeenCalled();
  });

  it('signs in from a saved token, and remembers the profile for offline launches', async () => {
    setToken('jwt');
    api.fetchMe.mockResolvedValue(ann);
    mount();
    await settled();
    expect(ctx.user).toEqual(ann);
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!)).toEqual(ann);
  });

  it.each([401, 403, 404])('signs out and forgets the token when the server answers %i', async (status) => {
    setToken('jwt');
    api.fetchMe.mockRejectedValue(new ApiError(status, 'nope'));
    mount();
    await settled();
    expect(ctx.user).toBeNull();
    expect(getToken()).toBeNull();
  });

  it('does NOT sign out when the server is simply unreachable (launching on a phone with no signal)', async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, JSON.stringify(ann));
    networkDown();
    mount();
    await settled();
    expect(ctx.user).toEqual(ann);
    expect(getToken()).toBe('jwt');
  });

  it('keeps the session on a server error too (a 500 or 502 says nothing about this token)', async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, JSON.stringify(ann));
    api.fetchMe.mockRejectedValue(new ApiError(502, 'Bad Gateway'));
    mount();
    await settled();
    expect(ctx.user).toEqual(ann);
    expect(getToken()).toBe('jwt');
  });

  it('keeps the token, but shows nobody, when offline with no cached profile', async () => {
    setToken('jwt');
    networkDown();
    mount();
    await settled();
    expect(ctx.user).toBeNull();
    expect(getToken()).toBe('jwt');
  });

  it('ignores a corrupted profile cache instead of crashing', async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, '{not json');
    networkDown();
    mount();
    await settled();
    expect(ctx.user).toBeNull();
  });

  it('does not overwrite the cached profile with an unverified one while offline', async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, JSON.stringify(ann));
    networkDown();
    mount();
    await settled();
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!)).toEqual(ann);
  });
});

describe('verifying a cached session once the connection returns', () => {
  beforeEach(async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, JSON.stringify(ann));
    networkDown();
    mount();
    await settled();
    api.fetchMe.mockReset();
  });

  it('refreshes the profile when the network comes back', async () => {
    api.fetchMe.mockResolvedValue({ ...ann, name: 'Ann Updated' });
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(ctx.user?.name).toBe('Ann Updated'));
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!).name).toBe('Ann Updated');
  });

  it('refreshes when the app returns to the foreground', async () => {
    api.fetchMe.mockResolvedValue({ ...ann, name: 'Back Again' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(ctx.user?.name).toBe('Back Again'));
  });

  it('signs out if the server then rejects the saved session', async () => {
    api.fetchMe.mockRejectedValue(new ApiError(401, 'expired'));
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(ctx.user).toBeNull());
    expect(getToken()).toBeNull();
  });

  it('stays signed in on the cached profile if the server is still unreachable', async () => {
    networkDown();
    act(() => void window.dispatchEvent(new Event('online')));
    await Promise.resolve();
    expect(ctx.user).toEqual(ann);
    expect(getToken()).toBe('jwt');
  });
});

describe('signing in and out', () => {
  it('logs in with a password: stores the token and user', async () => {
    api.login.mockResolvedValue({ token: 't1', user: ann });
    mount();
    await settled();
    let pending: boolean | undefined;
    await act(async () => { pending = await ctx.login('ann@example.com', 'pw'); });
    expect(pending).toBe(false);
    expect(ctx.user).toEqual(ann);
    expect(getToken()).toBe('t1');
    expect(api.login).toHaveBeenCalledWith({ email: 'ann@example.com', password: 'pw' });
  });

  it('reports "code sent" instead of signing in when email verification is required', async () => {
    api.login.mockResolvedValue({ pending: true, email: 'ann@example.com' });
    mount();
    await settled();
    let pending: boolean | undefined;
    await act(async () => { pending = await ctx.login('ann@example.com', 'pw'); });
    expect(pending).toBe(true);
    expect(ctx.user).toBeNull();
    expect(getToken()).toBeNull();
  });

  it('registers, tracks the signup, and signs in', async () => {
    api.register.mockResolvedValue({ token: 't2', user: ann });
    mount();
    await settled();
    await act(async () => { await ctx.register('ann@example.com', 'pw', 'Ann'); });
    expect(ctx.user).toEqual(ann);
    expect(analytics.track).toHaveBeenCalledWith('Signup');
  });

  it('registration that needs a code does not sign in or count as a signup yet', async () => {
    api.register.mockResolvedValue({ pending: true, email: 'ann@example.com' });
    mount();
    await settled();
    let pending: boolean | undefined;
    await act(async () => { pending = await ctx.register('ann@example.com', 'pw', 'Ann'); });
    expect(pending).toBe(true);
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('verifies a code and counts a signup only for the register purpose', async () => {
    api.verifyOtp.mockResolvedValue({ token: 't3', user: ann });
    mount();
    await settled();
    await act(async () => { await ctx.verifyOtp('ann@example.com', '123456', 'login'); });
    expect(analytics.track).not.toHaveBeenCalled();
    await act(async () => { await ctx.verifyOtp('ann@example.com', '123456', 'register'); });
    expect(analytics.track).toHaveBeenCalledWith('Signup');
    expect(getToken()).toBe('t3');
  });

  it('signs in with Google', async () => {
    api.googleAuth.mockResolvedValue({ token: 't4', user: ann });
    mount();
    await settled();
    await act(async () => { await ctx.authWithGoogle('google-access-token'); });
    expect(api.googleAuth).toHaveBeenCalledWith('google-access-token');
    expect(ctx.user).toEqual(ann);
    expect(analytics.track).toHaveBeenCalledWith('Google Auth');
  });

  it('signs in after a password reset', async () => {
    api.resetPassword.mockResolvedValue({ token: 't5', user: ann });
    mount();
    await settled();
    await act(async () => { await ctx.resetPassword('reset-token', 'newpassword1'); });
    expect(ctx.user).toEqual(ann);
    expect(api.resetPassword).toHaveBeenCalledWith('reset-token', 'newpassword1');
  });

  it('lets a failed login propagate to the form, leaving nobody signed in', async () => {
    api.login.mockRejectedValue(new ApiError(401, 'Invalid email or password'));
    mount();
    await settled();
    await expect(act(async () => { await ctx.login('a@b.co', 'bad'); })).rejects.toThrow('Invalid email or password');
    expect(ctx.user).toBeNull();
  });

  it('logs out: forgets token, user and cached profile', async () => {
    setToken('jwt');
    api.fetchMe.mockResolvedValue(ann);
    mount();
    await settled();
    act(() => ctx.logout());
    expect(ctx.user).toBeNull();
    expect(getToken()).toBeNull();
    await waitFor(() => expect(localStorage.getItem(CACHE_KEY)).toBeNull());
  });

  it('leaves no profile behind on the device when logging out after an offline launch', async () => {
    setToken('jwt');
    localStorage.setItem(CACHE_KEY, JSON.stringify(ann));
    networkDown();
    mount();
    await settled();
    act(() => ctx.logout());
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});

describe('an expired session', () => {
  afterEach(() => vi.restoreAllMocks());

  it('signs the user out when any API call reports the token was rejected', async () => {
    setToken('jwt');
    api.fetchMe.mockResolvedValue(ann);
    mount();
    await settled();
    expect(ctx.user).not.toBeNull();
    act(() => void window.dispatchEvent(new Event(UNAUTHORIZED_EVENT)));
    expect(ctx.user).toBeNull();
    expect(getToken()).toBeNull();
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});

describe('useAuth', () => {
  it('refuses to be used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/within AuthProvider/);
  });
});
