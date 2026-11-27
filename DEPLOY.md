# Play Store Deployment Checklist

Track everything needed to publish Zikrukum on Google Play as an Android app.

_Last updated: Nov 27, 2026._

## Current Status (Sep 20, 2026)

Code is ready. Developer account fully active; next: create the app in Play Console + service account key.

| Step | Status |
|---|---|
| Code quality (lint + tsc) | Done |
| App assets (icon, adaptive, splash, store icon, banner) | Done |
| EAS CLI + login + `eas.json` | Done |
| Google Play developer account | Done — fee paid Sep 18, phone verified Sep 19, ID verification + developer name complete (Sep 20) |
| Service account key (`pc-api-key.json`) | In progress |
| Android keystore | Exists in EAS credentials; export securely for local Android Studio signing |
| First production AAB build | Not done |
| Device test | Not done |
| Store listing (descriptions, screenshots, forms) | Not done |
| Closed testing (12 testers × 14 days) | Not done |
| Production release | Not done |

## Next Steps In Order

1. ~~**Finish account activation**~~ — Done (Sep 20): ID verification + developer name complete.
2. **Create the app in Play Console** — name `Zikrukum`, default language Arabic, then fill listing basics (category, contact email, privacy policy URL).
3. **Create the service account** so `eas submit` can upload automatically:
   1. Google Cloud Console → new project → enable `Google Play Android Developer API`.
   2. Create a Service Account → download the JSON key → save it as `pc-api-key.json` in the repo root (path already wired in `eas.json`).
   3. Play Console → Users and permissions → add the service account email as **Admin**.
4. **Build the AAB locally**:
   1. Run `npx eas-cli credentials -p android` in a terminal and select the `production` profile, then download the existing Android keystore. Keep the keystore outside the repository.
   2. Add the four `ZIKRUKUM_UPLOAD_*` properties to `%USERPROFILE%\.gradle\gradle.properties` (see `android/app/build.gradle` for their names); set the keystore path to the downloaded file.
   3. Open the repository's `android` folder in Android Studio and sync Gradle. Run the `:app:bundleRelease` task from the Gradle tool window. The signed AAB is created at `android/app/build/outputs/bundle/release/app-release.aab`; version `1.0.1` (version code `2`).
5. **Closed testing (12-testers policy)** — new personal accounts must run a closed test with at least 12 opted-in testers for 14 continuous days, then apply for production access. The `internal` track does not count; use **Closed testing**.
6. **Complete the store listing** — phone screenshots (≥2), Data Safety form, IARC content-rating questionnaire, descriptions.
7. **Submit & release** — `eas submit -p android`, create the production release, monitor ANRs/crashes.

## Android 15–16 Release Validation (#59)

- [ ] **R8/DEX** — keep release shrinking enabled:
  - `android.enableMinifyInReleaseBuilds=true`
  - `android.enableShrinkResourcesInReleaseBuilds=true`
  - build `:app:bundleRelease` and upload the signed AAB to a Play Console internal/closed track.
  - verify the Play Console DEX obfuscation warning is resolved and the DEX content is obfuscated above the required threshold.
- [ ] **Edge-to-edge** — Android 15+ setup is enabled with `edgeToEdgeEnabled=true`, `windowOptOutEdgeToEdgeEnforcement=false`, and safe-area insets (`react-native-safe-area-context`). Expo status bars and React Native system-bar APIs must be exercised with both three-button and gesture navigation.
- [ ] **Orientation/resizing** — `app.json` no longer specifies portrait-only orientation; Android's generated activity has no `android:screenOrientation` lock. Test portrait, landscape, split-screen, resizable windows, and large screens.
- [ ] **Release smoke test** — launch, navigation, phrase reading/counters, audio, reminder scheduling and notification taps, RTL, and all themes in the signed AAB.

---

## 1. App Assets — DONE

- [x] **App icon** — `assets/icon.png` (1024×1024, real PNG; the original was a JPEG renamed to `.png` — EAS rejects mismatched formats).
- [x] **Adaptive icon** — `assets/android/adaptive-foreground.png` + sand background `#F4EEE0` in `app.json`.
- [x] **Splash** — `assets/splash-icon.png` (1284×2778) configured under `expo.splash`.
- [x] **Play Store icon** — `assets/playstore.png` (512×512).
- [x] **Feature graphic** — `assets/banner.jpeg` (1024×500).

## 2. app.json Configuration

- [x] **Android versioning** — `android.versionCode: 2`, `expo.version: 1.0.1` for the next release.
- [x] **Minimum supported Android version** — API 31 (Android 12) via `expo-build-properties` and the checked-in Gradle properties. Android API 30 and below are unsupported by future builds; existing APK/AAB files are unchanged.
- [x] **Package name** — `com.azkar.zikrukum` (final — cannot change after first publish).
- [x] **Permissions** — audio, notifications, exact alarm, boot completed. Audit the first EAS build log to confirm no unexpected permissions.
- [x] **Version sync** — `package.json` and `app.json` are both `1.0.1`.

## 3. Build Setup (EAS)

- [x] **eas-cli installed** — v24.3.0, logged in as `mosafa697`.
- [x] **`eas.json`** — `production` profile = AAB (Play requirement), `preview` profile = internal APK; submit config targets the `internal` track via `./pc-api-key.json`.
- [ ] **Service account key** — create `./pc-api-key.json` (or upload AABs manually through the Console UI instead).
- [x] **Signing keystore** — an Android keystore is configured in EAS; export the same key for local signed builds and keep it outside the repository.
- [ ] **Production AAB build** — build locally in Android Studio with the existing upload keystore.

## 4. Pre-Release Verification

- [x] **Lint clean** — `npm run lint` passes with no warnings (verified Sep 19; the old 10 warnings are resolved).
- [x] **TypeScript clean** — `npx tsc --noEmit` passes (verified Sep 19).
- [x] **Audio bundled** — 29 MP3s under `assets/audio/`, mapped in `src/audio/audioSource.ts` (`AUDIO_ASSETS`), wired for categories 3 + 4. Note: some dataset `filename` fields still point at unbundled external paths and resolve to a playback error — acceptable for v1.0.0, cleanup later.
- [ ] **Device test** — install the AAB/APK on a real Android device; check navigation, themes, counters, persistence, fonts, audio, RTL.

## 5. Play Console Setup (account level)

- [x] **Developer account** — $25 one-time fee paid Sep 18, 2026. The planned-app-count question does not affect the price or limits.
- [x] **Phone verification** — done Sep 19. International format: `+20` then the number WITHOUT the local leading 0 (e.g. `+201002049983`, not `+2001002049983`).
- [x] **ID verification + developer name** — done Sep 20; account fully active.
- [ ] **Service account linked** — Users and permissions → add service account email as Admin.
- [ ] **Privacy policy URL** — live at https://zikrukum-pp.pages.dev/ (Cloudflare Pages, separate `zikrukum-pp` repo). Paste it into the listing.
- [ ] **12-testers policy** — closed test with ≥12 opted-in testers for 14 continuous days, then apply for production access (required for personal accounts created after Nov 2023).

## 6. Store Listing & Compliance (per app)

- [ ] **Create the app** — name `Zikrukum`, default language Arabic, category, contact email.
- [ ] **Descriptions + screenshots** — short + full descriptions, phone screenshots (≥2).
- [ ] **Data Safety form** — offline app, data only on-device (AsyncStorage) → declare **"no data collected nor shared"**.
- [ ] **IARC content rating** — questionnaire (religious/reference content → low/universal in most cases).
- [ ] **Ads declaration** — "no ads".
- [ ] **App access** — fully open, no login, no demo credentials needed.
- [ ] **Target audience** — decide general vs Families (child-safety policy applies if targeting minors).
- [ ] **Content licenses** — fonts are SIL OFL (open); azkar texts and MP3 recitations need confirmed licenses.
- [ ] **Target API level** — must meet Google's 2026 requirement (~API 35+); Expo SDK 57 satisfies this, verify in the Console.

## 7. Submit

```bash
eas submit -p android                       # uploads to Play Console (needs pc-api-key.json)
```

- [ ] **Closed testing rollout** — upload to the Closed testing track, keep ≥12 testers opted in for 14 days, then apply for production access.
- [ ] **Production release** — create the production release, roll out, monitor ANRs/crashes in Play Console.

## Follow-ups (non-blocking)

- Sync `package.json` version (`0.1.0`) with `app.json` (`1.0.0`).
- `TODO.md` features (notifications, onboarding) — not blockers for v1.0.0.
