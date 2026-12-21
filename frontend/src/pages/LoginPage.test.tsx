import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { renderAt } from '../test/render';

const auth = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(), authWithGoogle: vi.fn(), verifyOtp: vi.fn(), resendOtp: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const google = vi.hoisted(() => ({ start: vi.fn(), options: undefined as undefined | { onToken: (t: string) => Promise<void>; onError: () => void } }));
vi.mock('../hooks/useGoogleSignIn', () => ({
  useGoogleSignIn: (opts: typeof google.options) => { google.options = opts; return google.start; },
}));

import LoginPage from './LoginPage';
import RegisterPage from './RegisterPage';

beforeEach(() => {
  Object.values(auth).forEach((f) => f.mockReset());
  google.start.mockReset();
  auth.resendOtp.mockResolvedValue(undefined);
});

const fill = async (label: RegExp | string, value: string) => userEvent.type(screen.getByLabelText(label), value);
const where = () => screen.getByTestId('where').textContent;

describe('LoginPage', () => {
  const submitLogin = async () => {
    await fill('Email', 'ann@example.com');
    await fill('Password', 'hunter2hunter2');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
  };

  it('logs in with the typed email and password, then goes home', async () => {
    auth.login.mockResolvedValue(false);
    renderAt(<LoginPage />, '/login');
    await submitLogin();
    expect(auth.login).toHaveBeenCalledWith('ann@example.com', 'hunter2hunter2');
    await waitFor(() => expect(where()).toBe('/'));
  });

  it('shows the server\'s reason when login is refused, and stays on the page', async () => {
    auth.login.mockRejectedValue(new ApiError(401, 'Invalid email or password'));
    renderAt(<LoginPage />, '/login');
    await submitLogin();
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(where()).toBe('/login');
  });

  it('shows a generic message for an unexpected failure, such as no connection', async () => {
    auth.login.mockRejectedValue(new TypeError('Failed to fetch'));
    renderAt(<LoginPage />, '/login');
    await submitLogin();
    expect(await screen.findByText('Login failed')).toBeInTheDocument();
  });

  it('disables the button while signing in, so a double tap cannot submit twice', async () => {
    let finish!: (v: boolean) => void;
    auth.login.mockReturnValue(new Promise<boolean>((r) => { finish = r; }));
    renderAt(<LoginPage />, '/login');
    await submitLogin();
    expect(screen.getByRole('button', { name: 'Logging in…' })).toBeDisabled();
    finish(false);
    await waitFor(() => expect(where()).toBe('/'));
    expect(auth.login).toHaveBeenCalledTimes(1);
  });

  it('moves to the code step when the server emails a verification code', async () => {
    auth.login.mockResolvedValue(true);
    renderAt(<LoginPage />, '/login');
    await submitLogin();
    expect(await screen.findByText(/We emailed a 6-digit code to ann@example.com/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('requires both fields before it will submit', async () => {
    renderAt(<LoginPage />, '/login');
    expect(screen.getByLabelText('Email')).toBeRequired();
    expect(screen.getByLabelText('Password')).toBeRequired();
    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
  });

  it('starts Google sign-in from its button, and signs in with the token it gets back', async () => {
    auth.authWithGoogle.mockResolvedValue(undefined);
    renderAt(<LoginPage />, '/login');
    await userEvent.click(screen.getByRole('button', { name: /Continue with Google/ }));
    expect(google.start).toHaveBeenCalled();
    await google.options!.onToken('google-access-token');
    expect(auth.authWithGoogle).toHaveBeenCalledWith('google-access-token');
    await waitFor(() => expect(where()).toBe('/'));
  });

  it.each([
    ['Google reports an error', () => google.options!.onError()],
    ['our server rejects the Google token', async () => { auth.authWithGoogle.mockRejectedValue(new Error('x')); await google.options!.onToken('t'); }],
  ])('shows a friendly message when %s', async (_label, trigger) => {
    renderAt(<LoginPage />, '/login');
    await trigger();
    expect(await screen.findByText('Google sign-in failed. Please try again.')).toBeInTheDocument();
    expect(where()).toBe('/login');
  });

  it('links to password reset and sign-up', () => {
    renderAt(<LoginPage />, '/login');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/register');
  });
});

describe('RegisterPage', () => {
  const submitRegister = async () => {
    await fill('Name', 'Ann Lee');
    await fill('Email', 'ann@example.com');
    await fill('Password', 'hunter2hunter2');
    await userEvent.click(screen.getByRole('button', { name: /Create account|Sign up|Register/i }));
  };

  it('creates the account and goes home', async () => {
    auth.register.mockResolvedValue(false);
    renderAt(<RegisterPage />, '/register');
    await submitRegister();
    expect(auth.register).toHaveBeenCalledWith('ann@example.com', 'hunter2hunter2', 'Ann Lee');
    await waitFor(() => expect(where()).toBe('/'));
  });

  it('prefills the email from an invitation link', () => {
    renderAt(<RegisterPage />, '/register?email=friend%40example.com');
    expect(screen.getByLabelText('Email')).toHaveValue('friend@example.com');
  });

  it('shows the reason when sign-up is refused (e.g. email already registered)', async () => {
    auth.register.mockRejectedValue(new ApiError(409, 'Email already registered'));
    renderAt(<RegisterPage />, '/register');
    await submitRegister();
    expect(await screen.findByText('Email already registered')).toBeInTheDocument();
  });

  it('asks for the emailed code when verification is on', async () => {
    auth.register.mockResolvedValue(true);
    renderAt(<RegisterPage />, '/register');
    await submitRegister();
    expect(await screen.findByText(/We emailed a 6-digit code to ann@example.com/)).toBeInTheDocument();
  });
});

describe('the verification code step', () => {
  async function toCodeStep() {
    auth.login.mockResolvedValue(true);
    renderAt(<LoginPage />, '/login');
    await fill('Email', 'ann@example.com');
    await fill('Password', 'hunter2hunter2');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByText(/We emailed a 6-digit code/);
  }

  it('verifies the code for a login and then goes home', async () => {
    auth.verifyOtp.mockResolvedValue(undefined);
    await toCodeStep();
    await userEvent.type(screen.getByLabelText('Code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: /Verify|Continue|Submit/i }));
    expect(auth.verifyOtp).toHaveBeenCalledWith('ann@example.com', '123456', 'login');
    await waitFor(() => expect(where()).toBe('/'));
  });

  it('shows why a wrong code was refused', async () => {
    auth.verifyOtp.mockRejectedValue(new ApiError(401, 'Invalid code'));
    await toCodeStep();
    await userEvent.type(screen.getByLabelText('Code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: /Verify|Continue|Submit/i }));
    expect(await screen.findByText('Invalid code')).toBeInTheDocument();
  });
});
