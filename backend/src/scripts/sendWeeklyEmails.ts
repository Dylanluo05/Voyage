import mongoose from 'mongoose';
import { env } from '../config/env';
import { runWeeklyEmails } from '../lib/weeklyEmail';

// The weekly "places you saved" email. Run once a week by a scheduler (Render cron job, Thursdays):
//   node dist/scripts/sendWeeklyEmails.js --write
// Dry run without --write: counts who is due, sends and stores nothing. Safe to run twice in a week.
async function main() {
  const write = process.argv.includes('--write');
  if (write && !env.resendApiKey) throw new Error('RESEND_API_KEY is not set, so nothing can be sent.');
  if (write && !env.mailPostalAddress) console.warn('MAIL_POSTAL_ADDRESS is not set. US law (CAN-SPAM) expects a postal address in promotional email.');
  await mongoose.connect(env.mongoUri);
  console.log(write ? 'Sent:' : 'Dry run (use --write to send):', await runWeeklyEmails({ write }));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
