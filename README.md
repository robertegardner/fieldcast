# FieldCast — Live Sports Broadcast & Homelab Tuner Studio

**FieldCast** is a self-hosted live sports graphical tracker (starting with **NFL** via public ESPN JSON endpoints, with an extensible sport adapter architecture) designed to fold in local network **Jellyfin Live TV**, **Plex Live TV / DVR**, **HDHomeRun**, **M3U playlists**, and **live audio/radio streams** — built for storm preemptions, out-of-market games, and living-room second-screen setups.

## Features

- **Real-Time Graphical NFL Field**: Full 120-yard broadcast SVG field with team-colored endzones, mowed turf, line of scrimmage, first-down line, Red Zone shading, animated drive play trails (pass arcs, rush vectors, sacks, touchdowns), interactive play-by-play highlighting, scorebug with timeouts, quarter linescores, Win Probability sparkline, Team Stats, and Game Leaders.
- **Three Switchable Layout Modes**:
  1. **Broadcast Gamecast (`1`, default)**: Full animated field, scorebug, telemetry tabs, play-by-play drive explorer, and dockable local tuner player.
  2. **Multi-Game RedZone Wall (`2`)**: Compact graphical mini-fields for every NFL game with Red Zone priority sorting and one-click local tuning.
  3. **TV / Wallboard Mode (`3`)**: Living-room oversized field & scorebug with auto-hiding top bar and fullscreen toggle (`F`).
- **Homelab Media & Tuner Integration (CORS-free Server Proxy)**:
  - **Jellyfin Live TV**: Lists Live TV channels with EPG "Now Playing", auto-matches NFL broadcast networks (`FOX`, `CBS`, `NBC`, `ESPN`), and proxies HLS video or low-bandwidth **Audio-Only** transcodes.
  - **Plex Live TV / DVR**: Discovers DVR tuners & channels, tunes live sessions, and proxies Plex Universal Transcoder HLS streams.
  - **HDHomeRun & M3U**: Direct `/lineup.json` discovery on your LAN + `#EXTM3U` playlist parsing.
  - **Direct URL / Live Radio**: Play any `.m3u8`, Icecast/Shoutcast MP3/AAC radio stream, or saved preset in Video or **Audio-Only Storm Bypass** mode (with live canvas audio spectrum visualizer).
  - **Detachable Draggable PiP**: Pop the player out across Gamecast, RedZone Wall, or TV Mode.
- **Dual-Direction Sync Delay Engine (`-30s` to `+45s`)**:
  - **Delay Graphics (`+1s` to `+45s`)**: Time-shifts the ESPN field & play-by-play feed via a ring buffer so a lagging Plex/Jellyfin HLS transcode never gets spoiled.
  - **Delay Audio (`-30s` to `-1s`)**: Routes local audio through a Web Audio API `DelayNode` so a fast OTA antenna or radio stream locks right onto the graphics.
- **Live / Storm Simulation Toggle (`LIVE` / `SIM`)**: Test all animations, RedZone alerts, and sync controls anytime, even on non-game days.

## Quick Start

### Option 1: One-Command Lab Installer (Recommended — Auto-Detects Free Port)

```bash
./deploy-lab.sh
```

If port `3000` is already in use on your server, `./deploy-lab.sh` automatically finds the next available port (e.g. `3001`), saves `HOST_PORT` in `.env`, and prints the exact Web UI and Chromebook APK URLs.

### Option 2: Manual Docker Compose

```bash
cp .env.example .env
# Optional: set HOST_PORT in .env if 3000 is taken (default: 3000)
docker compose up -d --build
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
- **Google TV Streamer (HDMI Capture Control)**: Enter your Google TV Streamer's LAN IP (e.g. `192.168.1.75`) and select your HDMI Capture Channel (e.g. Channel 0 on Plex/Jellyfin). Enable **Settings → System → About → tap Android TV OS build 7× → Developer Options → USB/Network Debugging** on the Streamer, click **Test ADB**, and approve the one-time *"Always allow from this computer"* prompt on Channel 0. ADB keys are persisted in `data/adb-home/.android` across container rebuilds.

## Chromebook Android App (APK)

A signed, standalone ChromeOS-optimized Android APK is built at `dist/fieldcast-chromebook-v1.3.0.apk` (also downloadable from `http://<your-lab-ip>:<port>/downloads/fieldcast-chromebook.apk`).

It runs **100% standalone** on your Chromebook using an embedded local ESPN (NFL + NCAA Basketball) + Jellyfin/Plex/HDHomeRun/M3U proxy server — or open **Tuners & Lab → Chromebook App Engine** to point it at a Docker FieldCast server on your LAN (recommended if using Google TV Streamer ADB control or FFmpeg HDHomeRun transcoding).

### Installing on a Chromebook (ADB Sideload)

1. On your Chromebook, open **Settings → Advanced → Developers → Linux development environment** and enable **Develop Android apps → Enable ADB debugging** (requires one reboot).
2. Copy `dist/fieldcast-chromebook-v1.3.0.apk` into your Chromebook's **Linux files** folder.
3. Open the Chromebook **Terminal** app and run:
   ```bash
   sudo apt update && sudo apt install -y adb
   adb connect arc
   adb -s emulator-5554 install -r fieldcast-chromebook-v1.3.0.apk
   ```
   *(If `adb devices` shows a different target ID such as `100.115.92.2:5555`, pass that ID to `-s`.)*
4. Launch **FieldCast** right from your Chromebook app launcher!

### Rebuilding the APK

```bash
cd android
gradle assembleRelease --no-daemon
```

## Keyboard Shortcuts

- `1` / `2` / `3` — Switch between Gamecast, RedZone Wall, and TV Mode
- `F` — Toggle Fullscreen
- `M` — Mute / Unmute local stream
- `[` / `]` — Nudge Stream/Data Sync Delay by `-1s` / `+1s`

