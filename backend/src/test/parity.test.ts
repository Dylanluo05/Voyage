/**
 * "Keep X in sync with Y" rules that live in code comments and are easy to forget. Each test here
 * reads the other side from disk and fails with the exact mismatch, so drift is caught in CI.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { TIER_CONFIG } from '../lib/aiQuota';
import { NEARBY_KM } from '../lib/areas';
import { PLACE_XP } from '../lib/placeRewards';

const repo = (...p: string[]) => resolve(__dirname, '../../..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('saved places rules shared with the web app', () => {
  it('uses the same radius, and promises the XP that is really paid', () => {
    expect(read('frontend/src/utils/areas.ts')).toContain(`NEARBY_KM = ${NEARBY_KM};`);
    expect(read('frontend/src/utils/areas.ts')).toContain(`PLACE_XP = ${PLACE_XP};`);
  });
});

describe('pricing page copy matches the real plan limits', () => {
  const page = read('frontend/src/pages/SubscriptionPage.tsx');
  const featuresOf = (plan: string) => {
    const start = page.indexOf(`  ${plan}: [`);
    expect(start, `no feature list for "${plan}" in SubscriptionPage.tsx`).toBeGreaterThan(-1);
    return page.slice(start, page.indexOf('],', start));
  };

  for (const [plan, cfg] of Object.entries(TIER_CONFIG)) {
    it(`${plan}: promises ${cfg.aiRequestsPerDay} AI requests a day and ${cfg.maxTrips === -1 ? 'unlimited' : cfg.maxTrips} trips`, () => {
      const block = featuresOf(plan);
      expect(block).toContain(`${cfg.aiRequestsPerDay} AI requests / day`);
      expect(block).toContain(`${cfg.linkReadsPerDay} link reads / day`);
      expect(block).toContain(cfg.maxTrips === -1 ? 'Unlimited trips' : `'${cfg.maxTrips} trips'`);
    });
  }
});

describe('the native app is configured the way the backend expects', () => {
  const capacitor = read('frontend/capacitor.config.ts');
  const plist = read('frontend/ios/App/App/Info.plist');
  const manifest = read('frontend/android/app/src/main/AndroidManifest.xml');
  const envExample = read('backend/.env.example');

  it('uses the app id the stores and OAuth clients are registered under', () => {
    expect(capacitor).toContain("appId: 'app.voyagetravel.voyage'");
    expect(capacitor).toContain("webDir: 'dist'");
  });

  it('leaves Capacitor\'s default Android scheme alone, so the WebView origin stays https://localhost', () => {
    // The backend allows https://localhost for Android. Changing the scheme means changing CLIENT_ORIGIN too.
    expect(capacitor).not.toMatch(/androidScheme/);
  });

  it('documents both native origins in the backend env example, so CORS is not misconfigured on deploy', () => {
    expect(envExample).toContain('capacitor://localhost');
    expect(envExample).toContain('https://localhost');
  });

  it('registers the voyage:// link on iOS, which Spotify and Stripe return through', () => {
    expect(plist).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>[\s\S]*?<string>voyage<\/string>/);
  });

  it('registers the voyage:// link on Android', () => {
    expect(manifest).toMatch(/<data android:scheme="voyage"\s*\/>/);
    expect(manifest).toContain('android.intent.action.VIEW');
    expect(manifest).toContain('android.intent.category.BROWSABLE');
  });

  it.each(['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSLocationWhenInUseUsageDescription'])(
    'explains to iOS users why the app wants access (%s), which App Review rejects the app without',
    (key) => {
      const match = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist);
      expect(match, `${key} missing from Info.plist`).not.toBeNull();
      expect(match![1].trim().length).toBeGreaterThan(10);
    },
  );

  it('asks Android for location (for "quests near me") and the network, but not for the camera permission it does not need', () => {
    expect(manifest).toContain('android.permission.INTERNET');
    expect(manifest).toContain('android.permission.ACCESS_FINE_LOCATION');
    expect(manifest).toContain('android.permission.ACCESS_COARSE_LOCATION');
    expect(manifest).not.toContain('android.permission.CAMERA');
  });

  it('does not switch off iOS\'s ban on plain-http connections', () => {
    expect(plist).not.toContain('NSAllowsArbitraryLoads');
  });
});
