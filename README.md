# FieldCast — Live Sports Broadcast & Homelab Tuner Studio

**FieldCast** is a self-hosted multi-sport live graphical broadcast tracker (**NFL**, **MLB**, **NCAA Men's & Women's Basketball**, and **NBA** via public ESPN JSON endpoints) designed to fold in local network **Jellyfin Live TV**, **Plex Live TV / DVR**, **HDHomeRun**, **M3U playlists**, **live audio/radio streams**, **streaming app launchers**, and **Google TV Streamer ADB remote control** — built for storm preemptions, out-of-market games, and living-room second-screen setups.

## Features

- **5 Live Sports with Custom Graphical Broadcast Stages**:
  - **NFL Football**: 120-yard broadcast SVG field with team endzones, animated drive play trails, Red Zone alerts, timeouts, Win Probability, and Team Stats.
  - **MLB Baseball**: Interactive SVG baseball diamond with live baserunners, B-S-O count, R/H/E box score, inning linescores, and pitcher/batter matchup.
  - **NCAA Men's (All D1), NCAA Women's (All D1), & NBA Basketball**: Hardwood shot-chart court renderer, full D1 conference groupings, and AP Top 25 rankings.
- **Smart Game Discovery & Favorite Teams**:
  - Instant search (`/`), Conference/Division & TV Network filters, Date Stepper (Prev/Today/Next), and Full-Slate Game Finder Modal (`G`) for 100+ game NCAA slates.
  - Server-persisted **Favorite Teams Manager (`S`)** across all 5 sports with automatic favorite-first pinning.
- **Three Switchable Layout Modes**:
  1. **Broadcast Gamecast (`1`, default)**: Full animated field/court/diamond, scorebug, telemetry tabs, play-by-play explorer, and dockable local tuner player.
  2. **Multi-Game Wall (`2`)**: Compact graphical mini-fields/courts/diamonds with Favorites-Only filter and one-click local tuning.
  3. **TV / Wallboard Mode (`3`)**: Living-room oversized broadcast stage with auto-hiding top bar and fullscreen toggle (`F`).
- **Homelab Media, Streaming Apps & Google TV Streamer Control**:
  - **Jellyfin Live TV**, **Plex Live TV / DVR**, **Direct HDHomeRun** (with built-in FFmpeg HLS/MP3 transcoding), **M3U**, and **Direct URL / Live Radio** with Audio-Only Storm Bypass mode.
  - **Smart Broadcast Network Mapping**: Auto-matches ~400 US affiliate callsigns + manual Network → Local Channel / Streaming App (`YouTube TV`, `Prime Video`, `ESPN Watch`, `Peacock`, `Paramount+`) mapping.
  - **Google TV Streamer ADB Remote & Deep-Link Tuning**: Built-in remote tab beneath the player, toggleable **on-player mini remote overlay** (even in floating PiP), 1-click **HDMI Capture Channel (e.g. Channel 0)** auto-tuning, and optional **per-network deep-link URLs** (e.g. `https://tv.youtube.com/watch/...`) to jump straight to live channels.
  - **Mirror Browser Tab (`Mirror Tab`)**: Capture any open YouTube TV, Prime Video, or ESPN Chrome tab directly inside FieldCast's `<video>` player with full `-30s..+45s` audio/graphics sync, Audio-Only visualizer, and draggable PiP.
- **Dual-Direction Sync Delay Engine (`-30s` to `+45s`)**:
  - **Delay Graphics (`+1s` to `+45s`)**: Time-shifts the ESPN feed via a ring buffer so a lagging HLS stream never gets spoiled.
  - **Delay Audio (`-30s` to `-1s`)**: Routes local audio through a Web Audio API `DelayNode` so a fast OTA/radio stream locks right onto the graphics.
- **Live / Simulation Toggle (`LIVE` / `SIM`)**: Test all 5 sports, animations, and sync controls anytime, even on off-days.

## Quick Start

### Option 1: One-Command Lab Installer (Recommended — Auto-Detects Free Port)

```bash
./deploy-lab.sh
# Or enable host-network mode for automatic Android TV 14 Wireless Debugging mDNS discovery:
./deploy-lab.sh --host-network
```

If port `3000` is already in use on your server, `./deploy-lab.sh` automatically finds the next available port (e.g. `3001`), saves `HOST_PORT` (and `HOST_NETWORK=true` when `--host-network` is used) in `.env`, and prints the exact Web UI and Chromebook APK URLs.

### Option 2: Manual Docker Compose

```bash
cp .env.example .env
# Optional: set HOST_PORT in .env if 3000 is taken (default: 3000)
docker compose up -d --build
# Or for LAN mDNS auto-discovery: docker compose -f docker-compose.host.yml up -d --build
```

Open `http://<your-lab-ip>:<port>` (default `3000`).

### Option 3: Node.js (v20+)

```bash
npm install
npm start
```

When run directly with Node.js, FieldCast also automatically increments from `PORT` (default `3000`) to the next available port if it is already in use.

## Connecting Your Lab Tuners

Click **Tuners & Lab** in the top-right header (saved to `data/config.json`, tokens never exposed back to the browser):

- **Jellyfin**: Enter your server URL (e.g. `http://192.168.1.10:8096`) and generate an API key in Jellyfin under **Dashboard → API Keys**.
- **Plex**: Enter your server URL (e.g. `http://192.168.1.10:32400`) and your `X-Plex-Token` (in Plex Web, open any item → *Get Info → View XML* and copy the `X-Plex-Token` query param).
- **HDHomeRun**: Enter your tuner's LAN URL (e.g. `http://192.168.1.50`).
- **Google TV Streamer (HDMI Capture Control)**: Enter your Streamer's LAN IP (e.g. `192.168.1.75`). **ADB + FieldCast ADB Helper (Recommended)** delivers the most reliable package-pinned direct deep-links (YouTube TV live channels, ESPN Watch, MLB.TV, Netflix, Prime) and includes a 1-click **Install ADB Helper** button (`dist/fieldcast-adb-helper.apk`, 43 KB) that sideloads `com.fieldcast.adbhelper`, grants `WRITE_SECURE_SETTINGS`, keeps Wireless Debugging ON automatically across reboots, disables the 7-day ADB timeout, and exposes a `:8765` LAN bridge for instant reconnection. **Android TV Remote v2** (fixed TLS port `6466`, persisted in `data/atv-remote/`) is also available if you prefer not to enable Developer Options.

## Reverse Proxy with Nginx Proxy Manager (NPM)

FieldCast is reverse-proxy ready (`trust proxy` enabled, all stream/HLS/audio routes relative, `X-Accel-Buffering: no` set for zero-lag live streaming):

1. Create a local DNS A/CNAME record pointing `fieldcast.<yourdomain>` to your Nginx Proxy Manager host.
2. In **Nginx Proxy Manager → Proxy Hosts → Add Proxy Host**:
   - **Domain Names:** `fieldcast.<yourdomain>`
   - **Scheme:** `http`
   - **Forward Hostname / IP:** your FieldCast LAN server IP (or `fieldcast` if on the same Docker network)
   - **Forward Port:** your FieldCast `HOST_PORT` (check `.env` on your server, e.g. `3001`; or `3000` if using Docker network hostname)
   - **Websockets Support:** On
   - **Block Common Exploits:** Off *(optional, avoids false positives on HLS proxy query URLs)*
   - **SSL tab:** Request/select your SSL cert, enable **Force SSL** and **HTTP/2 Support**.
   - **Access List:** Keep LAN-only (or attach an NPM Access List) since **Tuners & Lab** controls local tuners and Google TV.
3. Optional **Advanced** tab snippet (keeps long-running live audio/MPEG-TS streams from timing out):
   ```nginx
   proxy_buffering off;
   proxy_request_buffering off;
   proxy_read_timeout 3600s;
   proxy_send_timeout 3600s;
   ```

## Chromebook Android App (APK)

A signed, standalone ChromeOS-optimized Android APK is built at `dist/fieldcast-chromebook-v1.11.0.apk` (also downloadable from `https://fieldcast.<yourdomain>/downloads/fieldcast-chromebook.apk`).

## FieldCast TV (Google TV / Android TV Leanback App)

A dedicated 10-foot Google TV / Android TV app is built at `dist/fieldcast-tv-v1.11.0.apk` (also downloadable from `https://fieldcast.<yourdomain>/downloads/fieldcast-tv.apk`, or previewable in any browser at `/tv`).

- **D-Pad Remote Navigation**: Press **OK** or **Menu** to open the 10-foot control drawer (Layout, Sport, Games, Simulcast Tuner Slots, Delay, Auto-Cycle, and Server/TV Name setup).
- **4 TV Layouts**: **Broadcast Stage**, **Multi-Game Wall**, **Split Stage + Tuner Video**, and **Simulcast Multi-View (2-Up / 4-Up)** playing multiple Plex, Jellyfin, HDHomeRun, M3U, or Preset streams simultaneously with switchable audio focus.
- **Multi-TV Remote Control**: Any FieldCast Web UI or Chromebook APK automatically discovers connected FieldCast TV displays via **📺 TVs** (and 1-click **📺 Send to TV**) to push games, switch layouts, adjust spoiler-free delay, and tune simulcast video slots remotely.

### Sideloading FieldCast TV onto a Google TV Streamer

```bash
adb connect <streamer-ip>:<port>
adb install -r dist/fieldcast-tv-v1.11.0.apk
```

It runs **100% standalone** on your Chromebook using an embedded local ESPN (NFL, MLB, NCAAM, NCAAW, NBA) + Jellyfin/Plex/HDHomeRun/M3U proxy server — or open **Tuners & Lab → Chromebook App Engine** to point it at your FieldCast NPM/LAN URL (recommended for shared favorites, Google TV Streamer Remote control, and FFmpeg HDHomeRun transcoding). If you already saved favorites while in Standalone mode, click **★ Push Standalone Favorites → Server** right after switching to your remote URL!

### Installing on a Chromebook (ADB Sideload)

1. On your Chromebook, open **Settings → Advanced → Developers → Linux development environment** and enable **Develop Android apps → Enable ADB debugging** (requires one reboot).
2. Copy `dist/fieldcast-chromebook-v1.10.1.apk` into your Chromebook's **Linux files** folder.
3. Open the Chromebook **Terminal** app and run:
   ```bash
   sudo apt update && sudo apt install -y adb
   adb connect arc
   adb -s emulator-5554 install -r fieldcast-chromebook-v1.10.1.apk
   ```
   *(If `adb devices` shows a different target ID such as `100.115.92.2:5555`, pass that ID to `-s`.)*
4. Launch **FieldCast** right from your Chromebook app launcher!

### Rebuilding the APK

```bash
cd android
gradle assembleRelease --no-daemon
```

## Keyboard Shortcuts

- `/` — Focus Game Search
- `G` — Open Full-Slate Game Finder
- `S` — Open Favorite Teams Manager
- `1` / `2` / `3` — Switch between Gamecast, Multi-Game Wall, and TV Mode
- `F` — Toggle Fullscreen
- `M` — Mute / Unmute local stream
- `[` / `]` — Nudge Stream/Data Sync Delay by `-1s` / `+1s`

