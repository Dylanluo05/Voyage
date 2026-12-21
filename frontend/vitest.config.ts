import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: false,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
      css: false,
      // Pin the build-time settings the code reads, so a developer's local .env can't change a test's outcome.
      env: {
        VITE_API_URL: 'http://api.test',
        VITE_GOOGLE_CLIENT_ID: 'test-google-client',
        VITE_GOOGLE_IOS_CLIENT_ID: 'test-google-ios-client',
        VITE_WEB_URL: 'https://voyagetravel.app',
        VITE_PLAUSIBLE_DOMAIN: '',
        VITE_SENTRY_DSN: '',
        VITE_ENABLE_NATIVE_PURCHASES: '',
      },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/main.tsx', 'src/vite-env.d.ts', 'src/types/**'],
        reporter: ['text-summary', 'lcov'],
      },
    },
  }),
);
