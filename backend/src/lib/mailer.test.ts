import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env';
import { sendOtpEmail, sendPasswordResetEmail, sendReviewRequestEmail, sendTripInviteEmail } from './mailer';

const fetchMock = vi.fn();
const lastPayload = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body as string) as { from: string; to: string; subject: string; html: string };

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, text: async () => '' });
  vi.stubGlobal('fetch', fetchMock);
  env.resendApiKey = 'resend-key';
});
afterEach(() => {
  vi.unstubAllGlobals();
  env.resendApiKey = '';
});

describe('sending', () => {
  it('skips quietly (does not throw) when no API key is configured', async () => {
    env.resendApiKey = '';
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(sendOtpEmail('a@example.com', '123456', 'login')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts to Resend with the key and sender', async () => {
    await sendOtpEmail('a@example.com', '123456', 'register');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer resend-key');
    expect(lastPayload()).toMatchObject({ to: 'a@example.com', from: env.mailFrom });
  });

  it('throws when Resend refuses, so callers can log it', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, text: async () => 'bad' });
    await expect(sendOtpEmail('a@example.com', '1', 'login')).rejects.toThrow(/Resend API error 422/);
  });
});

describe('content', () => {
  it('puts the code in a sign-in or verification email', async () => {
    await sendOtpEmail('a@example.com', '482913', 'login');
    expect(lastPayload().subject).toBe('Your Voyage sign-in code');
    expect(lastPayload().html).toContain('482913');
    await sendOtpEmail('a@example.com', '482913', 'register');
    expect(lastPayload().subject).toBe('Your Voyage verification code');
  });

  it('links a password reset to the web app, never to a native-app origin', async () => {
    await sendPasswordResetEmail('a@example.com', 'tok/en+1');
    expect(lastPayload().html).toContain('https://voyagetravel.app/reset-password?token=tok%2Fen%2B1');
    expect(lastPayload().html).not.toContain('capacitor://');
  });

  it('keeps user-supplied names out of the markup, but shows them as typed in the subject line', async () => {
    await sendTripInviteEmail('a@example.com', '<b>Eve</b> & Co', 'Trip "Alpha" <script>alert(1)</script>');
    const { subject, html } = lastPayload();
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Eve</b>');
    expect(html).toContain('&lt;script&gt;');
    // A subject is plain text: escaping it for HTML would show people "&amp;" and "&quot;".
    expect(subject).not.toMatch(/&amp;|&quot;|&lt;/);
    expect(subject).toContain('& Co');
    expect(subject).toContain('"Alpha"');
  });

  it('shows the quest title as typed in a review-request subject', async () => {
    await sendReviewRequestEmail('a@example.com', 'Sam & Pat', 'Tom\'s "big" quest');
    expect(lastPayload().subject).toBe('Photo review requested on "Tom\'s "big" quest"');
    expect(lastPayload().html).toContain('Sam &amp; Pat');
  });

  it('points an invite at sign-up with the invited address prefilled', async () => {
    await sendTripInviteEmail('new+tag@example.com', 'Olivia', 'Paris');
    expect(lastPayload().html).toContain('https://voyagetravel.app/register?email=new%2Btag%40example.com');
  });
});
