/**
 * Backend for the Playwright end-to-end tests (`npm run e2e:server`).
 *
 * It is the real Express app on a throwaway in-memory MongoDB, with every outside service
 * replaced so tests are deterministic and need no credentials:
 *   - Anthropic: a tiny fake API on ANTHROPIC_BASE_URL (replies are scripted, see fakeAnthropic)
 *   - email, Stripe, Pexels, Spotify: left unconfigured (the app already degrades without them)
 *   - the developer's real backend/.env is never read (SKIP_DOTENV)
 * Plus a few /__e2e helper routes for seeding data that has no public API.
 *
 * Never started by anything but the e2e runner; nothing here ships (tsconfig.build.json excludes src/test).
 */
import { existsSync } from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';

const API_PORT = Number(process.env.E2E_API_PORT ?? 4100);
const AI_PORT = Number(process.env.E2E_AI_PORT ?? 4101);
const WEB_ORIGIN = process.env.E2E_WEB_ORIGIN ?? 'http://localhost:5174';

Object.assign(process.env, {
  SKIP_DOTENV: '1',
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
  // The website first, then the native app's own origins (so the CORS config the phone apps need is exercised too).
  CLIENT_ORIGIN: `${WEB_ORIGIN},capacitor://localhost,https://localhost`,
  ADMIN_EMAILS: 'e2e-admin@example.com',
  REQUIRE_EMAIL_OTP: 'false',
  ANTHROPIC_API_KEY: 'e2e-not-a-real-key',
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
  RESEND_API_KEY: '',
  PEXELS_API_KEY: '',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  SENTRY_DSN: '',
  WEEKLY_EMAIL_ENABLED: 'true',
  LINK_READING_ENABLED: 'false', // never visit TikTok or Instagram from a test
});

// ── Fake Anthropic ───────────────────────────────────────────────────────────────────────────
interface Reply {
  text: string;
  tool?: { name: string; input: unknown };
}

/** Scripted replies keyed off the last user message, so a test controls what the "AI" says. */
function scriptedReply(lastUser: string): Reply {
  if (lastUser.includes('<caption>')) {
    return { text: JSON.stringify([{ name: 'E2E Coffee', city: 'Tokyo', country: 'Japan' }, { name: 'E2E Ramen', city: 'Tokyo', country: null }]) };
  }
  if (lastUser.includes('<place>')) return { text: 'YES\nThat looks like the place.' };
  if (lastUser.includes('<places>')) {
    return { text: JSON.stringify([{ place: 2, day: 1, startTime: '09:00', category: 'food' }, { place: 1, day: 1, startTime: '13:00' }]) };
  }
  if (/replace day/i.test(lastUser)) {
    return {
      text: 'Planning that day.',
      tool: { name: 'replace_day', input: { day: 1, items: [{ title: 'E2E Breakfast', startTime: '08:00' }, { title: 'E2E Museum', startTime: '10:30' }] } },
    };
  }
  if (/\badd\b/i.test(lastUser)) {
    return {
      text: 'Adding it now.',
      tool: { name: 'add_itinerary_items', input: { items: [{ title: 'E2E Louvre Visit', day: 1, startTime: '10:00', category: 'attraction' }] } },
    };
  }
  return { text: 'Paris is lovely in spring.' };
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function lastUserText(body: { messages?: Array<{ role: string; content: unknown }> }): string {
  const users = (body.messages ?? []).filter((m) => m.role === 'user');
  const last = users[users.length - 1]?.content;
  if (typeof last === 'string') return last;
  return Array.isArray(last) ? last.map((b: { text?: string }) => b.text ?? '').join(' ') : '';
}

function startFakeAnthropic(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
        res.writeHead(404).end();
        return;
      }
      const isFollowUp = Array.isArray(body.messages) && body.messages.some((m: { content: unknown }) => Array.isArray(m.content) && (m.content as Array<{ type: string }>).some((b) => b.type === 'tool_result'));
      const reply: Reply = isFollowUp ? { text: 'All done!' } : scriptedReply(lastUserText(body));
      const message = {
        id: 'msg_e2e', type: 'message', role: 'assistant', model: body.model ?? 'claude-sonnet-4-6', stop_sequence: null,
        stop_reason: reply.tool ? 'tool_use' : 'end_turn',
        usage: { input_tokens: 12, output_tokens: 8 },
        content: [
          { type: 'text', text: reply.text },
          ...(reply.tool ? [{ type: 'tool_use', id: 'toolu_e2e', name: reply.tool.name, input: reply.tool.input }] : []),
        ],
      };

      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(sse('message_start', { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 1 } } }));
      res.write(sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
      for (const word of reply.text.split(/(?<= )/)) {
        res.write(sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } }));
      }
      res.write(sse('content_block_stop', { type: 'content_block_stop', index: 0 }));
      if (reply.tool) {
        res.write(sse('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_e2e', name: reply.tool.name, input: {} } }));
        res.write(sse('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(reply.tool.input) } }));
        res.write(sse('content_block_stop', { type: 'content_block_stop', index: 1 }));
      }
      res.write(sse('message_delta', { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 8 } }));
      res.write(sse('message_stop', { type: 'message_stop' }));
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(AI_PORT, '127.0.0.1', () => resolve(server)));
}

// ── The app ────────────────────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  let mongoUri = process.env.E2E_MONGO_URI;
  let stopMongo: (() => Promise<unknown>) | undefined;
  if (!mongoUri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core');
    const systemBinary =
      process.env.MONGOMS_SYSTEM_BINARY ?? ['/opt/homebrew/bin/mongod', '/usr/local/bin/mongod', '/usr/bin/mongod'].find((p) => existsSync(p));
    const mongod = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
    mongoUri = mongod.getUri();
    stopMongo = () => mongod.stop();
  }
  process.env.MONGO_URI = mongoUri;

  const [{ default: express }, { default: mongoose }] = await Promise.all([import('express'), import('mongoose')]);
  mongoose.set('strictQuery', true);
  await mongoose.connect(mongoUri, { dbName: 'voyage_e2e' });

  const [{ createApp }, { PublicSidequest }, { User }] = await Promise.all([
    import('../app'),
    import('../models/PublicSidequest'),
    import('../models/User'),
  ]);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const root = express();
  const helpers = express.Router();
  helpers.use(express.json());

  helpers.get('/health', (_req, res) => res.json({ ok: true }));

  /** Inserts N official quests so list/pagination/filter behaviour can be tested at realistic volume. */
  helpers.post('/seed/quests', async (req, res) => {
    const count = Math.min(Number(req.body?.count ?? 25), 200);
    const prefix = String(req.body?.prefix ?? 'E2E Quest');
    // A per-test location lets a test filter the shared board down to just the quests it seeded.
    const location = String(req.body?.location ?? 'Testville');
    const seeder = await User.findOneAndUpdate(
      { email: 'e2e-seeder@example.com' },
      { $setOnInsert: { email: 'e2e-seeder@example.com', name: 'Seeder', emailVerified: true } },
      { upsert: true, new: true },
    );
    const suits = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
    const interests = [['food'], ['outdoors'], ['music'], ['friends']];
    await PublicSidequest.insertMany(
      Array.from({ length: count }, (_, i) => ({
        title: `${prefix} ${i + 1}`,
        description: 'Seeded by the e2e harness.',
        location,
        interests: interests[i % interests.length],
        cardSuit: suits[i % 4],
        cardRank: 'J',
        xpReward: 250,
        official: true,
        createdBy: { userId: seeder!._id, userName: 'Seeder' },
        claims: [],
        completions: [],
      })),
    );
    res.json({ inserted: count });
  });

  /** Moves a user to a plan, as the Stripe webhook would after a purchase. */
  helpers.post('/plan', async (req, res) => {
    await User.updateOne({ email: String(req.body?.email).toLowerCase() }, { 'aiUsage.plan': req.body?.plan ?? 'pro' });
    res.json({ ok: true });
  });

  root.use('/__e2e', helpers);
  root.use(createApp({ disableRateLimit: true, quiet: true }));

  const ai = await startFakeAnthropic();
  const api = root.listen(API_PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`[e2e] api http://localhost:${(api.address() as AddressInfo).port}  fake-anthropic http://127.0.0.1:${AI_PORT}  web-origin ${WEB_ORIGIN}`);
  });

  const shutdown = async () => {
    api.close();
    ai.close();
    await mongoose.disconnect();
    await stopMongo?.();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[e2e] failed to start', err);
  process.exit(1);
});
