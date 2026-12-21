// Run before `cap sync`. A native build bakes VITE_API_URL into the app, so a missing or local value
// ships an app that can't reach the real server (on a phone, "localhost" is the phone itself).
// Set CAP_ALLOW_LOCAL_API=1 to build against a local backend on purpose (e.g. the iOS simulator).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);

/** The value vite would use: the environment wins, then .env.production, then .env (later files only fill gaps). */
export function resolveApiUrl(env = process.env, read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')) {
  if (env.VITE_API_URL) return env.VITE_API_URL;
  for (const name of ['.env.production.local', '.env.production', '.env.local', '.env']) {
    const match = read(resolve(root, name)).match(/^\s*VITE_API_URL\s*=\s*(.*?)\s*$/m);
    if (match && match[1]) return match[1].replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

export function checkApiUrl(url, allowLocal = false) {
  if (!url) return 'VITE_API_URL is not set, so the app would fall back to http://localhost:4000.';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `VITE_API_URL "${url}" is not a valid URL.`;
  }
  if (allowLocal) return null;
  if (['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'].includes(parsed.hostname)) {
    return `VITE_API_URL points at ${parsed.hostname}, which on a phone is the phone itself.`;
  }
  if (parsed.protocol !== 'https:') {
    return `VITE_API_URL must be https (iOS blocks plain http, and Android WebViews flag it as mixed content): got ${url}.`;
  }
  return null;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const problem = checkApiUrl(resolveApiUrl(), process.env.CAP_ALLOW_LOCAL_API === '1');
  if (problem) {
    console.error(`\n[cap] Refusing to build the native app: ${problem}`);
    console.error('[cap] Set VITE_API_URL=https://api.voyagetravel.app (or CAP_ALLOW_LOCAL_API=1 to build against a local backend).\n');
    process.exit(1);
  }
}
