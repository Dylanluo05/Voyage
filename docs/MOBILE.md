# Mobile app (Capacitor)

The iOS and Android apps are the **same web build** wrapped by Capacitor (D-024). App id `app.voyagetravel.voyage`, name Voyage, `webDir: dist`.
Native code lives in `frontend/ios/` and `frontend/android/`; config in `frontend/capacitor.config.ts`; the web-side wrappers are in `frontend/src/utils/native.ts`
(`isNative`, `platform`, `initNative`, `openExternal`, `closeExternal`, `canPurchaseHere`, `syncStatusBar`).

**State (2026-12-21): built and covered by automated tests; not yet run end to end on a device or simulator, and not submitted to either store.** Checklist: `TESTING.md` §9.

## Build and run

```bash
cd frontend
# VITE_API_URL=https://api.voyagetravel.app  (cap:sync refuses a missing/localhost/non-https value; CAP_ALLOW_LOCAL_API=1 overrides)
npm run cap:ios        # build web, sync, open Xcode
npm run cap:android    # build web, sync, open Android Studio
npm run assets         # regenerate icon + splash from frontend/assets/ (deletes the PWA files the tool emits)
```

Env: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID` (web) and `VITE_GOOGLE_IOS_CLIENT_ID` (iOS OAuth client; its reversed id is also a URL scheme in `Info.plist`),
`VITE_WEB_URL` (public site for share links), `VITE_ENABLE_NATIVE_PURCHASES`. Backend `CLIENT_ORIGIN` must include `capacitor://localhost,https://localhost` after the website (D-028).

## What differs from the web

| Concern | Web | Native app |
|---|---|---|
| Google sign-in | popup (`@react-oauth/google`) | native account sheet (`@capgo/capacitor-social-login`, `useGoogleSignIn`); both end in an access token for `/api/auth/google` |
| Stripe / Spotify | normal redirect | in-app browser, return via `voyage://open?path=…` (`NativeLinkHandler`); Stripe returns via `/app-return` |
| Buying a plan | Upgrade buttons | hidden by default (D-026) |
| Photos | `<input type=file>` | system sheet via `@capacitor/camera` (`utils/camera.ts`) for quest proof; other uploads use file inputs |
| "Near me" | browser geolocation | `@capacitor/geolocation` with the OS permission prompt (`utils/location.ts`) |
| Live updates | SSE + visibility events | also Capacitor `appStateChange` (`useTripLiveUpdates`) |
| Calendar export | file download | share sheet (`utils/files.ts`); **unverified on device** |
| Share link | current origin | `VITE_WEB_URL` (`utils/shareLink.ts`) |
| Back button | browser | Android hardware back: history, exit from the first screen |
| Status bar | n/a | follows the theme (`syncStatusBar`); Android draws under it |
| Layout | responsive | adds `is-native`/`is-ios`/`is-android` on `<html>`; safe-area insets; bottom tab bar ≤768px |

Deep link scheme `voyage://` is registered in `Info.plist` (`CFBundleURLSchemes`) and the Android manifest (intent filter). Capacitor retains `appUrlOpen` until a listener attaches, so cold-start links are not lost.
iOS usage strings (camera, photo library, location) are in `Info.plist`; Android asks for coarse/fine location and INTERNET only (the camera plugin uses the system camera app).

## Known gaps

- Android Google sign-in may return no access token (the app now shows an error). Fix: accept ID tokens on `/api/auth/google` (needs a backend client-id setting).
- Quest proof isn't checked against where the photo was taken.
- Nothing has been tested on hardware; WebKit isn't in the e2e run.
- Store requirements not done: privacy labels/data-safety forms, review notes, billing decision for D-026, screenshots.
- `frontend/ios/App/App.xcodeproj/project.xcworkspace/…` Xcode files show as untracked; decide whether to commit them.
