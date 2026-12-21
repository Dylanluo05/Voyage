import { describe, expect, it } from 'vitest';
import { checkApiUrl, resolveApiUrl } from './check-native-env.mjs';

describe('checkApiUrl (the guard that runs before a native build)', () => {
  it('accepts the production API', () => {
    expect(checkApiUrl('https://api.voyagetravel.app')).toBeNull();
    expect(checkApiUrl('https://api.voyagetravel.app/')).toBeNull();
  });

  it.each([
    ['nothing set', undefined, /not set/],
    ['an empty value', '', /not set/],
    ['something that is not a URL', 'api.voyagetravel.app', /not a valid URL/],
    ['localhost', 'http://localhost:4000', /phone itself/],
    ['127.0.0.1', 'http://127.0.0.1:4000', /phone itself/],
    ['0.0.0.0', 'http://0.0.0.0:4000', /phone itself/],
    ['plain http to a real host', 'http://api.voyagetravel.app', /must be https/],
  ])('rejects %s', (_label, url, message) => {
    expect(checkApiUrl(url)).toMatch(message);
  });

  it('lets a deliberate local build through when asked', () => {
    expect(checkApiUrl('http://localhost:4000', true)).toBeNull();
    expect(checkApiUrl('http://192.168.1.20:4000', true)).toBeNull();
  });

  it('still insists on a value that parses, even for a local build', () => {
    expect(checkApiUrl('nonsense', true)).toMatch(/not a valid URL/);
    expect(checkApiUrl(undefined, true)).toMatch(/not set/);
  });
});

describe('resolveApiUrl', () => {
  const files = (map) => (path) => {
    const name = path.split('/').pop();
    return map[name] ?? '';
  };

  it('prefers the environment variable', () => {
    expect(resolveApiUrl({ VITE_API_URL: 'https://env.example' }, files({ '.env': 'VITE_API_URL=https://file.example' }))).toBe('https://env.example');
  });

  it('falls back to .env.production, then .env', () => {
    expect(resolveApiUrl({}, files({ '.env.production': 'VITE_API_URL=https://prod.example', '.env': 'VITE_API_URL=http://localhost:4000' }))).toBe('https://prod.example');
    expect(resolveApiUrl({}, files({ '.env': 'FOO=1\nVITE_API_URL=http://localhost:4000\n' }))).toBe('http://localhost:4000');
  });

  it('strips quotes and whitespace around the value', () => {
    expect(resolveApiUrl({}, files({ '.env': '  VITE_API_URL = "https://q.example"  ' }))).toBe('https://q.example');
  });

  it('is undefined when it is set nowhere, or set to nothing', () => {
    expect(resolveApiUrl({}, files({}))).toBeUndefined();
    expect(resolveApiUrl({}, files({ '.env': 'VITE_API_URL=' }))).toBeUndefined();
  });
});
