import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function loadEnv() {
  vi.resetModules();
  return (await import('./env')).env;
}

describe('config/env', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses to start without JWT_SECRET', async () => {
    vi.stubEnv('JWT_SECRET', '');
    await expect(loadEnv()).rejects.toThrow(/JWT_SECRET/);
  });

  it('refuses a JWT_SECRET shorter than 32 characters', async () => {
    vi.stubEnv('JWT_SECRET', 'too-short');
    await expect(loadEnv()).rejects.toThrow(/at least 32/);
  });

  it('requires MONGO_URI in production but not elsewhere', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MONGO_URI', '');
    await expect(loadEnv()).rejects.toThrow(/MONGO_URI/);

    vi.stubEnv('NODE_ENV', 'development');
    delete process.env.MONGO_URI;
    const env = await loadEnv();
    expect(env.mongoUri).toContain('localhost');
  });

  it('parses a comma-separated CLIENT_ORIGIN list and trims blanks', async () => {
    vi.stubEnv('CLIENT_ORIGIN', ' https://a.example , ,capacitor://localhost ');
    const env = await loadEnv();
    expect(env.clientOrigins).toEqual(['https://a.example', 'capacitor://localhost']);
  });

  it('matches ADMIN_EMAILS case-insensitively against the lowercase emails stored on users', async () => {
    vi.stubEnv('ADMIN_EMAILS', ' Admin@Example.com , second@example.com ');
    const env = await loadEnv();
    expect(env.adminEmails.has('admin@example.com')).toBe(true);
    expect(env.adminEmails.has('second@example.com')).toBe(true);
  });

  it('uses the first non-app origin as clientOrigin, whatever order the list is in', async () => {
    vi.stubEnv('CLIENT_ORIGIN', 'capacitor://localhost,https://localhost,https://voyagetravel.app');
    const env = await loadEnv();
    expect(env.clientOrigin).toBe('https://voyagetravel.app');
  });
});
