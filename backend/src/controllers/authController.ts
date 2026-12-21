import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { OAuth2Client } from 'google-auth-library';
import { User, UserDoc, hashPassword } from '../models/User';
import { signToken } from '../middleware/auth';
import { HttpError } from '../middleware/error';
import { linkPendingInvites } from '../lib/pendingInvites';
import { issueOtp, resendOtp, verifyOtp } from '../lib/otp';
import { issuePasswordReset, resetPassword } from '../lib/passwordReset';
import type { OtpPurpose } from '../models/EmailOtp';
import { env } from '../config/env';

const googleClient = new OAuth2Client();

function toUserJson(user: UserDoc) {
  return { id: user.id, email: user.email, name: user.name, isAdmin: env.adminEmails.has(user.email) };
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(1),
});

const googleAuthScheme = z.object({
  accessToken: z.string().min(1),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const otpPurposeSchema = z.enum(['login', 'register']);

const verifyOtpSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
  purpose: otpPurposeSchema,
});

const resendOtpSchema = z.object({
  email: z.string().email(),
  purpose: otpPurposeSchema,
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, password, name } = registerSchema.parse(req.body);
    const lowerEmail = email.toLowerCase();
    const existing = await User.findOne({ email: lowerEmail });
    if (existing) throw new HttpError(409, 'Email already registered');

    const passwordHash = await hashPassword(password);

    if (!env.requireEmailOtp) {
      // Ownership of the address is unproven, so don't hand over pending trip invites.
      const user = await User.create({ email: lowerEmail, passwordHash, name, emailVerified: false });
      const token = signToken({ sub: user.id, email: user.email });
      res.status(201).json({ token, user: toUserJson(user) });
      return;
    }

    await issueOtp(lowerEmail, 'register', { name, passwordHash });
    res.json({ pending: true, email: lowerEmail });
  } catch (err) {
    next(err);
  }
}

export async function googleAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { accessToken } = googleAuthScheme.parse(req.body);
    googleClient.setCredentials({ access_token: accessToken });
    let userinfoResp;
    try {
      userinfoResp = await googleClient.request<{ sub: string; email: string; email_verified?: boolean; name: string }>({
        url: 'https://www.googleapis.com/oauth2/v3/userinfo',
      });
    } catch (err) {
      // Google answers 4xx for an expired or revoked token (the caller's problem); anything else is on our side of the wire.
      const status = (err as { response?: { status?: number }; status?: number }).response?.status ?? (err as { status?: number }).status;
      if (status && status >= 400 && status < 500) throw new HttpError(401, 'Invalid Google access token');
      throw new HttpError(502, 'Could not reach Google. Try again.');
    }
    if (userinfoResp.status !== 200) throw new HttpError(401, 'Invalid Google access token');
    const { sub, name } = userinfoResp.data;
    const email = userinfoResp.data.email?.toLowerCase();
    if (!email) throw new HttpError(401, 'Google account has no email');
    if (userinfoResp.data.email_verified !== true) throw new HttpError(401, 'Your Google email address is not verified');
    let user = await User.findOne({ $or: [{ googleId: sub }, { email }] });
    if (!user) {
      user = await User.create({ email, name, googleId: sub, emailVerified: true });
      await linkPendingInvites(user._id, user.email).catch((err) => console.error('[linkPendingInvites]', err));
    } else if (!user.googleId) {
      // Google just proved ownership of this address. If the existing account was
      // created without verification, whoever made it may not be the owner, so
      // drop their password and any access it implied.
      const update: Record<string, unknown> = { $set: { googleId: sub, emailVerified: true } };
      if (user.emailVerified === false) (update as { $unset?: object }).$unset = { passwordHash: '' };
      await User.updateOne({ _id: user._id }, update);
      await linkPendingInvites(user._id, user.email).catch((err) => console.error('[linkPendingInvites]', err));
    }
    const token = signToken({ sub: user.id, email: user.email });
    res.status(200).json({
      token,
      user: toUserJson(user),
    });
  } catch (err) {
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const lowerEmail = email.toLowerCase();
    const user = await User.findOne({ email: lowerEmail });
    if (!user) throw new HttpError(401, 'Invalid email or password');

    if (!user.passwordHash) throw new HttpError(401, 'This account uses Google sign-in. Continue with Google instead.');
    const match = await user.comparePassword(password);
    if (!match) throw new HttpError(401, 'Invalid email or password');

    if (!env.requireEmailOtp) {
      const token = signToken({ sub: user.id, email: user.email });
      res.json({ token, user: toUserJson(user) });
      return;
    }

    await issueOtp(user.email, 'login');
    res.json({ pending: true, email: user.email });
  } catch (err) {
    next(err);
  }
}

export async function verifyOtpHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, code, purpose } = verifyOtpSchema.parse(req.body);
    const lowerEmail = email.toLowerCase();
    const doc = await verifyOtp(lowerEmail, purpose as OtpPurpose, code);

    let user;
    if (purpose === 'register') {
      user = await User.create({
        email: lowerEmail,
        name: doc.pendingName,
        passwordHash: doc.pendingPasswordHash,
        emailVerified: true,
      });
      await linkPendingInvites(user._id, user.email).catch((err) => console.error('[linkPendingInvites]', err));
    } else {
      user = await User.findOne({ email: lowerEmail });
      if (!user) throw new HttpError(404, 'User not found');
    }

    const token = signToken({ sub: user.id, email: user.email });
    res.json({
      token,
      user: toUserJson(user),
    });
  } catch (err) {
    next(err);
  }
}

export async function resendOtpHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email, purpose } = resendOtpSchema.parse(req.body);
    const lowerEmail = email.toLowerCase();
    await resendOtp(lowerEmail, purpose as OtpPurpose);
    res.json({ pending: true, email: lowerEmail });
  } catch (err) {
    next(err);
  }
}

export async function forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    await issuePasswordReset(email.toLowerCase());
    // Same response whether or not the email has an account, so we don't
    // reveal which emails are registered.
    res.json({ message: 'If that email has an account, a reset link is on its way.' });
  } catch (err) {
    next(err);
  }
}

export async function resetPasswordHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { token, password } = resetPasswordSchema.parse(req.body);
    const user = await resetPassword(token, password);
    const authToken = signToken({ sub: user.id, email: user.email });
    res.json({ token: authToken, user: toUserJson(user) });
  } catch (err) {
    next(err);
  }
}

export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthenticated');
    const user = await User.findById(req.user.sub);
    if (!user) throw new HttpError(404, 'User not found');
    res.json(toUserJson(user));
  } catch (err) {
    next(err);
  }
}
