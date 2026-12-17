# Google Play Console — Internal Testing Release Guide

This guide walks through uploading **FieldCast** (`com.fieldcast.chromebook`) and **FieldCast TV** (`com.fieldcast.tv`) to **Google Play Console Internal Testing** for instant family distribution (up to 100 Gmail accounts, no public Play Store review required).

---

## 1. Ready-to-Upload Release Bundles & Assets (`v1.13.0`)

All release bundles below are signed with a persistent RSA-2048 release upload key (never debug-signed) and target **Android 15 (`targetSdk 35`)**:

| App | Package ID (`applicationId`) | Version | Signed Bundle (`.aab`) |
|---|---|---|---|
| **FieldCast** (Phone / Fold / Tablet / Chromebook) | `com.fieldcast.chromebook` | `1.13.0` (`versionCode 24`) | `dist/fieldcast-app-v1.13.0.aab` |
| **FieldCast TV** (Google TV Streamer / Android TV) | `com.fieldcast.tv` | `1.13.0` (`versionCode 3`) | `dist/fieldcast-tv-v1.13.0.aab` |

### Store Graphic Assets (`store-assets/`)
- **App Icon (512×512 PNG):** `store-assets/icon-512.png` (and `store-assets/tv-icon-512.png` for TV)
- **Feature Graphic (1024×500 PNG):** `store-assets/feature-graphic-1024x500.png`
- **Android TV Banner (1280×720 PNG):** `store-assets/tv-banner-1280x720.png`
- **Privacy Policy Page:** `public/privacy.html` (served at `https://<your-fieldcast-url>/privacy.html`)

*(Tip: Download these straight from GitHub on the device where you're signed into Play Console, or pull the repo locally with `git pull`.)*

---

## 2. Step-by-Step: Upload App 1 — FieldCast (Phone / Fold / Chromebook)

1. Open [Google Play Console](https://play.google.com/console) → **Create app**:
   - **App name:** `FieldCast`
   - **Default language:** `English (United States)`
   - **App or game:** `App`
   - **Free or paid:** `Free`
   - Accept declarations → **Create app**.
2. Go to **Test and release → Testing → Internal testing**:
   - Click **Create new release**.
   - Keep **Play App Signing** enabled (default — Google manages your production signing key).
   - Upload **`dist/fieldcast-app-v1.13.0.aab`**.
   - **Release name:** `1.13.0 (24)`
   - **Release notes:**
     ```text
     v1.13.0: Live multi-sport tracker (NFL, NCAAF, MLB, NCAAM, NCAAW, NBA, NHL, MLS, EPL) with broadcast SVG fields/courts/rinks/pitches, responsive Phone & Pixel Fold layouts, automatic timezone localization, favorite teams sync, and local tuner/TV remote integration.
     ```
   - Click **Next → Save → Start rollout to Internal testing**.
3. On the **Testers** tab of Internal testing:
   - Click **Create email list** (e.g. `Family`) and add your family members' Gmail addresses (up to 100).
   - Check the box next to the list and click **Save**.
   - Copy the **How testers join your test** link (`https://play.google.com/apps/internaltest/...`) and text/email it to each family member.
   - Once they accept the link, they can install & auto-update **FieldCast** directly from the Play Store!

---

## 3. Step-by-Step: Upload App 2 — FieldCast TV (Google TV Streamer)

1. In [Google Play Console](https://play.google.com/console) → **Create app**:
   - **App name:** `FieldCast TV`
   - **App / Free** → **Create app**.
2. **Enable the Android TV Form Factor** (required so Google TV Streamers can see & install the app):
   - Go to **Test and release → Setup → Advanced settings → Form factors**.
   - Click **+ Add form factor → Android TV**.
   - Under **Grow users → Store presence → Main store listing** (or when prompted for Android TV assets):
     - Upload `store-assets/tv-icon-512.png` (App icon)
     - Upload `store-assets/tv-banner-1280x720.png` (TV banner / feature graphic)
3. Go to **Test and release → Testing → Internal testing**:
   - Click **Create new release**.
   - Upload **`dist/fieldcast-tv-v1.13.0.aab`**.
   - **Release name:** `1.13.0 (3)`
   - **Release notes:**
     ```text
     v1.13.0: 10-foot living room FieldCast TV app for Google TV Streamer with D-pad navigation, live broadcast fields/courts/rinks, simulcast multi-view, timezone support, and multi-TV remote control.
     ```
   - Click **Next → Save → Start rollout to Internal testing**.
4. On the **Testers** tab:
   - Select the same **Family** email list and click **Save**.
   - Share the **FieldCast TV** opt-in link. After accepting the link on their phone/browser (signed into the same Google account as their Google TV Streamer), open the Play Store on the Google TV Streamer (or visit the web Play Store link and choose **Install on more devices → Google TV Streamer**).

---

## 4. Copy-Paste Store Listing Text (if Play Console prompts)

- **Short description (≤ 80 chars):**
  - FieldCast: `Live multi-sport broadcast fields, scores, and homelab TV tuner companion.`
  - FieldCast TV: `10-foot living room live sports scoreboard, fields, and simulcast viewer.`
- **Full description:**
  ```text
  FieldCast is a self-hosted live sports broadcast companion for NFL, NCAA Football, MLB, NCAA Basketball, NBA, NHL, MLS, and Premier League.

  Features:
  • Real-time broadcast SVG stadium fields, basketball courts, baseball diamonds, hockey rinks, and soccer pitches
  • Multi-game RedZone / Simulcast wall and TV mode
  • Favorite teams pinning synced with your personal FieldCast server
  • Automatic device timezone localization with manual override
  • Local Live TV tuner integration (Plex, Jellyfin, HDHomeRun) and spoiler-free graphics delay slider
  ```
- **App content / Data safety answers (Internal Testing / App Content):**
  - **Privacy policy URL:** `https://<your-fieldcast-url>/privacy.html`
  - **Ads:** No, my app does not contain ads
  - **Data safety:** No user data collected or shared with third parties
  - **Target audience:** 13+ / General audience (not designed specifically for children)

---

## 5. If Play Console Says a Package ID Is Already Taken

Play Console `applicationId`s are globally unique across all developers. If Play Console reports that `com.fieldcast.chromebook` or `com.fieldcast.tv` is already claimed by another developer, we can rebuild immediately with your own unique reverse-domain IDs (zero code edits required):

```bash
./android/build-play-bundles.sh -PplayAppId=io.rg2.fieldcast -PplayTvAppId=io.rg2.fieldcast.tv
```

## 6. Rebuilding Future Releases

Bump `versionCode` (+1) and `versionName` in `android/app/build.gradle` and/or `android/tv-display/build.gradle`, then run:

```bash
./android/build-play-bundles.sh
```

> **Security Note:** Your release upload keystore (`fieldcast-upload-keystore.jks`) and `android/keystore.properties` are strictly gitignored and stored outside the repository so private signing keys are never pushed to GitHub. Because Google Play App Signing is enabled, Google securely manages the final distribution key and your upload key can always be reset via Play Console if you ever migrate build machines.
