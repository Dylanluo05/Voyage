import { renderHook, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const web = vi.hoisted(() => ({ login: vi.fn(), opts: undefined as undefined | { onSuccess: (r: { access_token: string }) => void; onError: () => void } }));
vi.mock('@react-oauth/google', () => ({ useGoogleLogin: (o: typeof web.opts) => { web.opts = o; return web.login; } }));
const social = vi.hoisted(() => ({ initialize: vi.fn(async () => undefined), login: vi.fn() }));
vi.mock('@capgo/capacitor-social-login', () => ({ SocialLogin: { initialize: social.initialize, login: social.login } }));
const platform = vi.hoisted(() => ({ isNative: false }));
vi.mock('../utils/native', () => ({ get isNative() { return platform.isNative; } }));

import { useGoogleSignIn } from './useGoogleSignIn';

const setup = () => {
  const onToken = vi.fn();
  const onError = vi.fn();
  const { result } = renderHook(() => useGoogleSignIn({ onToken, onError }));
  return { start: result.current, onToken, onError };
};
const click = async (start: () => void) => act(async () => { start(); await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  web.login.mockReset();
  social.login.mockReset();
  social.initialize.mockClear();
  platform.isNative = false;
});

describe('on the web', () => {
  it('opens the Google popup, and passes the access token on', () => {
    const { start, onToken } = setup();
    start();
    expect(web.login).toHaveBeenCalledTimes(1);
    web.opts!.onSuccess({ access_token: 'web-token' });
    expect(onToken).toHaveBeenCalledWith('web-token');
    expect(social.login).not.toHaveBeenCalled();
  });

  it('reports popup errors', () => {
    const { onError } = setup();
    web.opts!.onError();
    expect(onError).toHaveBeenCalled();
  });
});

describe('in the native app, where popups do not work', () => {
  beforeEach(() => { platform.isNative = true; });

  it('uses the native account sheet, configured once, and passes the access token on', async () => {
    social.login.mockResolvedValue({ result: { accessToken: { token: 'native-token' } } });
    const { start, onToken } = setup();
    await click(start);
    expect(web.login).not.toHaveBeenCalled();
    expect(social.initialize).toHaveBeenCalledWith({
      google: { webClientId: 'test-google-client', iOSClientId: 'test-google-ios-client', mode: 'online' },
    });
    expect(social.login).toHaveBeenCalledWith({ provider: 'google', options: { scopes: ['email', 'profile'] } });
    expect(onToken).toHaveBeenCalledWith('native-token');
    await click(start);
    expect(social.initialize).toHaveBeenCalledTimes(1);
  });

  it('reports a sign-in that returned no access token (a known Android gap) instead of hanging', async () => {
    social.login.mockResolvedValue({ result: { idToken: 'only-an-id-token' } });
    const { start, onToken, onError } = setup();
    await click(start);
    expect(onToken).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalled();
  });

  it.each(['User cancelled the sign in', 'The sheet was dismissed'])('stays quiet when the user closes the sheet ("%s")', async (message) => {
    social.login.mockRejectedValue(new Error(message));
    const { start, onToken, onError } = setup();
    await click(start);
    expect(onToken).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports real failures', async () => {
    social.login.mockRejectedValue(new Error('Google Play services unavailable'));
    const { start, onError } = setup();
    await click(start);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports a failure in the app\'s own sign-in handling too', async () => {
    social.login.mockResolvedValue({ result: { accessToken: { token: 't' } } });
    const onToken = vi.fn().mockRejectedValue(new Error('server said no'));
    const onError = vi.fn();
    const { result } = renderHook(() => useGoogleSignIn({ onToken, onError }));
    await click(result.current);
    expect(onError).toHaveBeenCalled();
  });
});
