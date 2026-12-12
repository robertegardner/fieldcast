# FieldCast — Local Development & Agent Handoff

> **Current Version:** `v1.12.1` (Chromebook/Phone/Fold APK `versionCode 23`, FieldCast TV APK `v1.12.1` / `versionCode 2`, ADB Helper APK `v1.9.0` / `versionCode 1`)  
> **Repository:** `https://github.com/robertegardner/fieldcast` (`main` branch)  
> **How to resume in a local AI coding assistant:** Open this repository locally and tell the agent: *"Read `HANDOFF.md` and let's continue working on FieldCast."*

---

## 1. User's Homelab Setup & Key Preferences

- **Server:** Self-hosted on a local LAN Linux server using Docker (`deploy-lab.sh` / `docker-compose.yml` + `docker-compose.host.yml`), exposed on LAN via **Nginx Proxy Manager (NPM)** over HTTPS.
  - Port `3000` is already taken on the user's server, so FieldCast auto-detects an available host port (`deploy-lab.sh` + Node fallback).
  - Reverse proxy notes: `app.set('trust proxy', true)`, `Cache-Control: no-cache, must-revalidate` on `.html`/`.js`/`.css`, `?v=<version>` cache-busters in `public/index.html`, and bounded timeouts (e.g., 14s TCP port-scan budget) to avoid NPM `504` HTML error pages.
- **Tuners & Live TV:**
  - **Plex Live TV / DVR** and **Jellyfin Live TV** are both connected, plus direct **HDHomeRun** tuner support.
  - **HDMI Capture Card → Channel 0** on Plex/Jellyfin feeds a **Google TV Streamer (Android TV 14)** directly into FieldCast's built-in video player.
  - Stream capture/encoding introduces **~15–20 seconds of video delay**, which makes blind D-pad menu navigation painful and makes **1-click direct linking to games & channels** (plus FieldCast's `+0s..+45s` spoiler-free graphics delay slider) a top priority.
- **Client Devices:**
  - Desktop/LAN browser via NPM URL.
  - **Chromebook ("Googlebook")** running the signed Android APK (`dist/fieldcast-chromebook-v1.10.1.apk`), typically pointed at the FieldCast NPM URL via **Tuners & Lab → Chromebook App Engine** so favorites, tuners, and Google TV Streamer controls stay synced across devices.
- **Preferred Streamer Control Mode:** **ADB mode + FieldCast ADB Keep-Alive Helper App** (preferred over Android TV Remote v2 because package-pinned `adb shell am start ... -p <pkg>` deep-links work reliably on YouTube TV and all streaming apps on Android TV 14).
- **Release Discipline:** Keep version marks synced across web UI, server, Chromebook APK (`versionCode` + `versionName`), cache-busting query strings (`?v=x.y.z`), and `README.md` so the user can always confirm they are testing the latest build via the top-left version badge.

---

## 2. Repository Architecture

### Backend (`server/`)
- **`server/index.js`**: Express server, ESPN/sports API proxy, tuner & FFmpeg HLS/audio transcode routes, Google TV Streamer ADB & TV Remote v2 routes, helper app installer routes, static APK downloads (`/downloads/fieldcast-chromebook.apk`, `/downloads/fieldcast-adb-helper.apk`).
- **Sports Adapters (`server/adapters/`)**:
  - `index.js`: Sport registry (`nfl`, `ncaaf` / `cfb`, `mlb`, `ncaam` / `ncaab`, `ncaaw`, `nba`; `nhl` placeholder `comingSoon: true`).
  - `nfl.js` + `nflDemo.js`: NFL Football live scoreboard, drives, plays (`0..100` yardline), team stats, leaders, win probability, live ticking demo.
  - `ncaaf.js`: NCAA Football (FBS + FCS) — full FBS slate (`groups=80&limit=300`) with automatic Bowl/CFP postseason merge (`seasontype=3`) during transition weeks, 346 teams across 26 conferences (via FBS/FCS standings endpoints, division suffixes normalized e.g. `Sun Belt - West` → `Sun Belt`), AP/CFP Top 25 rankings, Bowl headlines, full football telemetry, and live ticking CFP demo mode.
  - `mlb.js`: MLB Baseball + live MLB Stats API direct game feed resolver (Home/Away broadcast streams + `isLive` detection).
  - `basketball.js`: Factory powering `ncaam` (2 halves, all D1 `groups=50&limit=300`), `ncaaw` (4 quarters, all D1), and `nba` (4 quarters), with court shot-chart coordinates (`x: 0..50`, `y: 0..47`), conference lookup, Top 25 rankings, and demo mode.
- **Media, Tuners & Streamer Control (`server/media/`)**:
  - `configStore.js`: Persists `data/config.json` (tuners, network bindings, Google TV settings, custom deep-links, server-synced favorites for `nfl`, `ncaaf`, `mlb`, `ncaam`, `ncaaw`, `nba`).
  - `jellyfin.js`, `plex.js`, `hdhomerun.js`, `networkMatcher.js`, `streamProxy.js`, `transcoder.js`: Local Live TV channel discovery, network matching, MPEG-TS/HLS/audio-only proxying & FFmpeg transcoding.
  - `deepLinkResolver.js`:
    - Live **ESPN Watch GraphQL API** resolver (`sportscenter://x-callback-url/showWatchStream?playID=...`) for NFL, NCAAF, MLB, NCAAM, NCAAW, NBA games airing on ESPN/ESPN2/ESPNU/SECN/ACCN/ABC/ESPN+.
    - 16 built-in permanent **YouTube TV** national sports channel URLs (`ESPN`, `ESPN2`, `ESPNU`, `ESPNEWS`, `SECN`, `ACCN`, `BTN`, `CBSSN`, `FS1`, `FS2`, `TNT`, `TBS`, `TRUTV`, `NFL NETWORK`, `NBA TV`, `GOLF`).
  - `googleTv.js`: Full ADB controller (persists RSA keys in `data/adb-home/.android`), mDNS + direct IP TCP port scan (`30000–49999`), `:5555` watchdog, installed-app scanner (`getAppsStatus`), auto-Play-Store redirect for missing apps, Android 14 domain-link unlock (`unlockAndroid14DeepLinks`), and **FieldCast ADB Keep-Alive Helper** integration (`queryHelperBridge`, `triggerHelperEnableAdb`, `getHelperStatus`, `installHelperApp`).
  - `atvRemote.js` + `proto/`: Native Android TV Remote Protocol v2 client (fixed TLS ports `6466`/`6467`, certs persisted in `data/atv-remote/`).

### Frontend (`public/`)
- `index.html`, `css/styles.css`
- `js/app.js`: Multi-sport controller, Smart Game Discovery (instant search, Conference/Division filter, Top 25 filter, TV Network filter, Date stepper, Full-Slate Game Finder Modal), Favorite Teams modal & pinning, Spoiler-Free Time-Shift ring buffer (`+0s..+45s`), 3 layouts (`Gamecast`, `Multi-Game Wall`, `TV Mode`).
- `js/mediaController.js`: Local tuner/HLS player, Web Audio API negative delay (`-30s..-1s`), Browser Tab Mirror (`getDisplayMedia`), floating draggable PiP + on-player mini remote overlay, Streamer tab (1-click direct game feeds, 1-click YTTV Live Channels grid, **Apps on Streamer** auto-scanner & Play Store installer, **⚡ Install ADB Helper** 1-click button, D-pad remote, `🔔 Auto-Tune When Live`).
- **Broadcast SVG Renderers:**
  - `js/fieldRenderer.js`: NFL & NCAAF stadium field (floodlights, dual endzone team logos, painted midfield crest, 25-yd conference/NFL stencils, wider college hashes & white-striped NCAA ball for `ncaaf`, glowing LOS/1ST/Red Zone, Bowl/CFP top banner, pregame/final matchup card, dual-color Win Probability chart).
  - `js/courtRenderer.js`: NCAAM/NCAAW/NBA maple hardwood court, center court logo, painted keys with logo watermarks, shot chart, pregame/final matchup card.
  - `js/diamondRenderer.js`: MLB ballpark, mowed grass, yellow HR wall line, centerfield & on-deck team logos, illuminated bases, B-S-O count bug, pitcher/batter card, glowing hit arcs, pregame/final matchup card.

### Android Projects (`android/`)
- **`android/app` (`com.fieldcast.chromebook`)**: ChromeOS-optimized Android WebView + embedded standalone local Java HTTP server (`LocalFieldCastServer`, `EspnNflService` supporting both `nfl` and `ncaaf`, `EspnMultiSportService`, `MediaTunerService`). Syncs `public/` into `assets/www/` automatically via Gradle `syncWebAssets`.
  - Built artifact: `dist/fieldcast-chromebook-v1.10.1.apk` (`versionCode 20`, debug-signed for immediate ADB sideloading).
- **`android/tv-helper` (`com.fieldcast.adbhelper`)**: Ultra-tiny (43 KB) pure-SDK Android TV companion app installed onto the Google TV Streamer in 1 click from FieldCast.
  - Grants `WRITE_SECURE_SETTINGS`, Doze whitelist, background execution, and disables unused-app permission auto-revoke during 1-click install.
  - Keeps `adb_wifi_enabled = 1`, `adb_enabled = 1`, and `adb_allowed_connection_time = 0` (disables 7-day ADB auth expiry) across reboots via `BootReceiver` + `AdbKeepAliveService` (`specialUse` FGS, `ConnectivityManager.NetworkCallback`, `ContentObserver`, 3-min check) + persisted `AdbWatchdogJobService`.
  - Exposes LAN HTTP bridge on **port `8765`** (`GET /status`, `POST /enable-adb`, `GET /ping`) which `server/media/googleTv.js` automatically queries to recover ADB port/state instantly after a reboot.
  - Built artifact: `dist/fieldcast-adb-helper.apk` (bundled inside Docker image via `COPY dist ./dist`).

---

## 3. Verified Google TV Streamer (Android TV 14) Findings

- **Verified Android TV Package IDs (`server/media/googleTv.js` `TV_APPS`):**
  - YouTube TV: `com.google.android.youtube.tvunplugged`
  - MLB.TV: `com.bamnetworks.mobile.android.gameday.atbat`
  - ESPN: `com.espn.score_center` (alt `com.espn.gtv`)
  - Netflix: `com.netflix.ninja`
  - Prime Video: `com.amazon.amazonvideo.livingroom`
  - Peacock: `com.peacocktv.peacockandroid`
  - Paramount+: `com.cbs.ott`
  - Max: `com.wbd.stream`
  - Apple TV+: `com.apple.atve.androidtv.appletv`
  - FOX Sports: `com.foxsports.android`
  - NBC Sports: `com.nbcsports.apps.tv`
  - YouTube: `com.google.android.youtube.tv`
- **Android TV 14 App-Links Quirk:** Google's `tv.youtube.com/.well-known/assetlinks.json` omits `com.google.android.youtube.tvunplugged`, so implicit links over TV Remote v2 fail unless unlocked via `pm set-app-links-user-selection`. In **ADB mode**, `am start -a android.intent.action.VIEW -d <url> -p <pkg>` bypasses the check cleanly and works reliably.
- **Play Store Installs:** Google TV does not permit silent background Play Store installs; clicking any missing app opens `market://details?id=<playStoreId>` on the Streamer so the user only presses **OK** once.

---

## 4. Common Build, Test & Deploy Commands

### Run Locally (Node 20+)
```bash
npm install
npm start
```

### Validate JS Syntax
```bash
node --check server/index.js server/media/googleTv.js server/adapters/ncaaf.js public/js/app.js public/js/mediaController.js public/js/fieldRenderer.js public/js/courtRenderer.js public/js/diamondRenderer.js
```

### Rebuild Android APKs (requires Android SDK 35 + Java 17 + Gradle)
```bash
# Chromebook APK (automatically runs syncWebAssets from public/)
gradle -p android :app:assembleRelease
cp android/app/build/outputs/apk/release/app-release.apk dist/fieldcast-chromebook-v<VERSION>.apk

# Google TV Streamer ADB Keep-Alive Helper APK
gradle -p android :tv-helper:assembleRelease
cp android/tv-helper/build/outputs/apk/release/tv-helper-release.apk dist/fieldcast-adb-helper.apk
```

### Deploy on Lab Server
```bash
git pull && ./deploy-lab.sh
```

### Sideload APK on Chromebook (Linux Terminal)
```bash
curl -fL -o fieldcast.apk https://github.com/robertegardner/fieldcast/raw/main/dist/fieldcast-chromebook-v1.10.1.apk
adb devices
adb -s emulator-5554 install -r fieldcast.apk
```

---

## 5. Potential Next Steps / Backlog

- **Google Play Console Internal Testing (Family Distribution — Identity Verification In Progress):**
  1. **Wait for Play Console identity verification** to complete (`https://play.google.com/console`).
  2. **Generate a persistent release upload keystore** (stored safely outside git, e.g. `~/fieldcast-upload-keystore.jks`, never committed) and wire `signingConfigs.release` in `android/app/build.gradle` and `android/tv-display/build.gradle` (note: Play Console rejects debug-signed builds).
  3. **Verify unique Play Console `applicationId`s** if `com.fieldcast.tv` or `com.fieldcast.chromebook` is already taken globally on Play Store (e.g. `io.rg2.fieldcast.tv` / `io.rg2.fieldcast` if needed — changing `applicationId` only affects Play Store package identity).
  4. **Build signed Android App Bundles (`.aab`):**
     - `gradle -p android :tv-display:bundleRelease` (for Google TV Streamers)
     - `gradle -p android :app:bundleRelease` (for Phones, Pixel Fold, Tablets & Chromebooks)
  5. **In Google Play Console:**
     - Create app(s) and enroll in **Play App Signing** (default).
     - For FieldCast TV: enable **Android TV** form factor under **Test and release → Setup → Advanced settings → Form factors** (ensure 320×180 TV banner + TV screenshots if prompted).
     - Go to **Test and release → Testing → Internal testing** → create a Family tester email list (up to 100 Gmail addresses).
     - Upload the signed `.aab` bundle(s) and roll out to **Internal testing** (available within minutes, no public Play Store review required).
     - Share the **opt-in link** with family members so they can install & auto-update straight from the Play Store on their Google TV Streamers and Android phones.
  6. *(Optional)* Automate future uploads via `app-release` skill / Google Play Developer API service account.
- **Paired Local ADB Test Devices:**
  - **Basement TV Streamer:** `192.168.152.91` (default direct server `http://darthsideous.srvr:3001`, family SD-WAN default baked into TV APK: `http://192.168.6.111:3001`)
  - **Pixel Fold:** `192.168.152.104`
- **Verify ADB Helper App live on Google TV Streamer** (`⚡ Install ADB Helper` → test Streamer reboot → verify `ADB · Helper ✓` reconnects automatically).
- **Additional Field / Broadcast Polish**: Animated play transition effects, team-themed scorebug accents, or custom Bowl/Playoff bracket view.
- **Chromebook Standalone APK `ncaaf` demo mode**: Currently `EspnNflService.java` falls back to `NflDemoService` in standalone demo mode; could add a dedicated `NcaafDemoService` if standalone offline CFP demos are wanted.
