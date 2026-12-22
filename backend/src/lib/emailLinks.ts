import { createHmac, timingSafeEqual } from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env';

export type EmailAction = 'confirm' | 'unsubscribe';

/** Signed, so a link in an email works without signing in and can't be made for someone else. Never expires: old emails must still unsubscribe. */
function sign(action: EmailAction, userId: string): string {
  return createHmac('sha256', env.jwtSecret).update(`weekly-email:${action}:${userId}`).digest('hex');
}

const query = (action: EmailAction, userId: string) => `u=${userId}&t=${sign(action, userId)}`;

/** The page a person opens. */
export const emailPageLink = (action: EmailAction, userId: string) => `${env.clientOrigin}/email/${action}?${query(action, userId)}`;

/** The address a mail app's own Unsubscribe button posts to (RFC 8058). */
export const oneClickUnsubscribeLink = (userId: string) => `${env.apiUrl}/api/public/email/unsubscribe?${query('unsubscribe', userId)}`;

export function validEmailLink(action: EmailAction, userId: unknown, token: unknown): userId is string {
  if (typeof userId !== 'string' || typeof token !== 'string' || !Types.ObjectId.isValid(userId)) return false;
  const expected = Buffer.from(sign(action, userId));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
