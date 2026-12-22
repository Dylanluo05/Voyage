import { env } from '../config/env';
import { emailPageLink, oneClickUnsubscribeLink } from './emailLinks';

/** Subjects are plain text, not HTML: show names as typed, and keep line breaks out of the header. */
function plainSubject(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

const INK = '#151515';
const INK_SOFT = '#5d5d5d';
const INK_FAINT = '#868686';
const ACCENT = '#0b76dd';
const ACCENT_STRONG = '#0862b8';
const BORDER = '#e7e7e7';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function emailLayout(bodyHtml: string, footerHtml = ''): string {
  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0; padding:32px 16px; background:#f4f4f4; font-family:${FONT};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px; margin:0 auto;">
    <tr>
      <td style="padding-bottom:24px; text-align:center;">
        <span style="font-size:20px; font-weight:700; letter-spacing:-0.02em; color:${INK};">Voyage</span>
      </td>
    </tr>
    <tr>
      <td style="background:#ffffff; border:1px solid ${BORDER}; border-radius:12px; padding:32px;">
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding-top:24px; text-align:center;">
        <span style="font-size:12px; color:${INK_FAINT};">Voyage &middot; voyagetravel.app</span>${footerHtml}
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

function button(href: string, label: string): string {
  return `<a href="${href}" style="display:inline-block; background:${ACCENT}; color:#ffffff; font-weight:600; font-size:15px; text-decoration:none; padding:12px 24px; border-radius:8px;">${label}</a>`;
}

async function sendEmail(to: string, subject: string, html: string, extra: { headers?: Record<string, string>; idempotencyKey?: string } = {}): Promise<void> {
  if (!env.resendApiKey) {
    console.warn(`[mailer] RESEND_API_KEY not set; skipping email to ${to}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.resendApiKey}`, 'Content-Type': 'application/json', ...(extra.idempotencyKey && { 'Idempotency-Key': extra.idempotencyKey }) },
    body: JSON.stringify({ from: env.mailFrom, to, subject, html, ...(extra.headers && { headers: extra.headers }) }),
  });
  if (!res.ok) {
    throw new Error(`Resend API error ${res.status}: ${await res.text().catch(() => '')}`);
  }
}

export async function sendTripInviteEmail(to: string, inviterName: string, tripTitle: string): Promise<void> {
  const safeName = escapeHtml(inviterName);
  const safeTitle = escapeHtml(tripTitle);
  const link = `${env.clientOrigin}/register?email=${encodeURIComponent(to)}`;
  await sendEmail(
    to,
    plainSubject(`${inviterName} invited you to plan "${tripTitle}" on Voyage`),
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">` +
        `<strong style="color:${INK};">${safeName}</strong> invited you to collaborate on ` +
        `<strong style="color:${INK};">${safeTitle}</strong> on Voyage.</p>` +
        `<p style="margin:0 0 24px; text-align:center;">${button(link, 'Create your Voyage account')}</p>` +
        `<p style="margin:0; font-size:13px; line-height:1.5; color:${INK_FAINT};">` +
        `You'll join the trip automatically once you sign up with this email address.</p>`
    )
  );
}

export async function sendReviewRequestEmail(to: string, submitterName: string, questTitle: string): Promise<void> {
  const link = `${env.clientOrigin}/sidequests`;
  await sendEmail(
    to,
    plainSubject(`Photo review requested on "${questTitle}"`),
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">` +
        `<strong style="color:${INK};">${escapeHtml(submitterName)}</strong> submitted a photo for ` +
        `<strong style="color:${INK};">${escapeHtml(questTitle)}</strong> that our automatic check couldn't confirm, ` +
        `and is asking you to review it.</p>` +
        `<p style="margin:0 0 24px; text-align:center;">${button(link, 'Review submission')}</p>`
    )
  );
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const link = `${env.clientOrigin}/reset-password?token=${encodeURIComponent(token)}`;
  await sendEmail(
    to,
    'Reset your Voyage password',
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">` +
        `We got a request to reset the password for your Voyage account.</p>` +
        `<p style="margin:0 0 24px; text-align:center;">${button(link, 'Reset your password')}</p>` +
        `<p style="margin:0; font-size:13px; line-height:1.5; color:${INK_FAINT};">` +
        `This link expires in 1 hour. If you did not request this, you can ignore this email.</p>`
    )
  );
}

export async function sendOtpEmail(to: string, code: string, purpose: 'login' | 'register'): Promise<void> {
  const subject = purpose === 'login' ? 'Your Voyage sign-in code' : 'Your Voyage verification code';
  const intro = purpose === 'login' ? 'Use this code to finish signing in:' : 'Use this code to finish creating your account:';
  await sendEmail(
    to,
    subject,
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">${intro}</p>` +
        `<p style="margin:0 0 20px; text-align:center; font-size:36px; font-weight:700; letter-spacing:6px; color:${ACCENT_STRONG};">${code}</p>` +
        `<p style="margin:0; font-size:13px; line-height:1.5; color:${INK_FAINT};">` +
        `This code expires in 10 minutes. If you did not request this, you can ignore this email.</p>`
    )
  );
}

export async function sendWeeklyConfirmEmail(to: string, userId: string): Promise<void> {
  await sendEmail(
    to,
    'Confirm your weekly Voyage email',
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">` +
        `One email a week, with places you saved and haven't been to yet. Confirm this is your address to start.</p>` +
        `<p style="margin:0 0 24px; text-align:center;">${button(emailPageLink('confirm', userId), 'Yes, send it weekly')}</p>` +
        `<p style="margin:0; font-size:13px; line-height:1.5; color:${INK_FAINT};">` +
        `If you did not ask for this, ignore it and nothing will be sent.</p>`
    )
  );
}

export async function sendWeeklyPlacesEmail(
  to: string,
  userId: string,
  pick: { near: boolean; places: Array<{ name: string; address?: string }> },
  idempotencyKey: string
): Promise<void> {
  const { near, places } = pick;
  const footnote = `margin:8px 0 0; font-size:12px; line-height:1.5; color:${INK_FAINT};`;
  await sendEmail(
    to,
    plainSubject(places.length === 1 ? `Still want to go to ${places[0].name}?` : `${places[0].name} and ${places.length - 1} more you wanted to go to`),
    emailLayout(
      `<p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:${INK_SOFT};">` +
        `${near ? 'You saved these, and they are not far from you.' : 'You saved these. Pick a day and go.'}</p>` +
        places
          .map(
            (p) =>
              `<p style="margin:0 0 14px; font-size:16px; line-height:1.4;"><strong style="color:${INK};">${escapeHtml(p.name)}</strong>` +
              `${p.address ? `<br><span style="font-size:13px; color:${INK_FAINT};">${escapeHtml(p.address)}</span>` : ''}</p>`
          )
          .join('') +
        `<p style="margin:24px 0 0; text-align:center;">${button(`${env.clientOrigin}/saved`, 'Plan it')}</p>`,
      `<p style="${footnote}">You asked for this weekly email. <a href="${emailPageLink('unsubscribe', userId)}" style="color:${INK_FAINT};">Unsubscribe</a></p>` +
        (env.mailPostalAddress ? `<p style="${footnote}">${escapeHtml(env.mailPostalAddress)}</p>` : '')
    ),
    {
      idempotencyKey,
      headers: { 'List-Unsubscribe': `<${oneClickUnsubscribeLink(userId)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }
  );
}
