import './instrument';
import * as Sentry from '@sentry/node';
import { env } from './config/env';
import { connectDb } from './config/db';
import { createApp } from './app';

async function main(): Promise<void> {
  await connectDb();

  const app = createApp();

  app.listen(env.port, () => {
    // eslint-disable-next-line no-console
    console.log(`[api] listening on http://localhost:${env.port}`);
  });
}

process.on('unhandledRejection', (reason) => {
  // eslint-disable-next-line no-console
  console.error('[unhandledRejection]', reason);
  Sentry.captureException(reason);
});

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[fatal]', err);
  process.exit(1);
});
