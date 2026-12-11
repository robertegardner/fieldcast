/**
 * Google TV Streamer / Android TV ADB Controller
 * Controls a LAN-connected Google TV Streamer (feeding an HDMI capture card on Plex/Jellyfin)
 * over ADB TCP (port 5555 or Wireless Debugging port).
 *
 * Persists ADB RSA keys in data/adb-home/.android so device authorization survives
 * Docker container rebuilds and updates.
 */

const fs = require('fs');
const path = require('path');
const { execFile, spawnSync } = require('child_process');

const ADB_HOME = path.join(__dirname, '..', '..', 'data', 'adb-home');
const ADB_TIMEOUT_MS = 10000;

let adbAvailable = null;

const KEYCODE_MAP = {
  up: 'KEYCODE_DPAD_UP',
  down: 'KEYCODE_DPAD_DOWN',
  left: 'KEYCODE_DPAD_LEFT',
  right: 'KEYCODE_DPAD_RIGHT',
  select: 'KEYCODE_DPAD_CENTER',
  ok: 'KEYCODE_DPAD_CENTER',
  enter: 'KEYCODE_ENTER',
  back: 'KEYCODE_BACK',
  home: 'KEYCODE_HOME',
  menu: 'KEYCODE_MENU',
  guide: 'KEYCODE_GUIDE',
  play_pause: 'KEYCODE_MEDIA_PLAY_PAUSE',
  play: 'KEYCODE_MEDIA_PLAY',
  pause: 'KEYCODE_MEDIA_PAUSE',
  rew: 'KEYCODE_MEDIA_REWIND',
  ff: 'KEYCODE_MEDIA_FAST_FORWARD',
  vol_up: 'KEYCODE_VOLUME_UP',
  vol_down: 'KEYCODE_VOLUME_DOWN',
  mute: 'KEYCODE_VOLUME_MUTE',
  wake: 'KEYCODE_WAKEUP',
  sleep: 'KEYCODE_SLEEP',
  power: 'KEYCODE_POWER',
  ch_up: 'KEYCODE_CHANNEL_UP',
  ch_down: 'KEYCODE_CHANNEL_DOWN'
};

// Android TV / Google TV Streamer app packages (checked in order so TV edition wins)
const TV_APPS = {
  yttv: {
    id: 'yttv',
    name: 'YouTube TV',
    packages: ['com.google.android.youtube.tvunplugged', 'com.google.android.apps.youtube.unplugged']
  },
  prime: {
    id: 'prime',
    name: 'Prime Video',
    packages: ['com.amazon.amazonvideo.livingroom', 'com.amazon.avod.thirdpartyclient']
  },
  espn: {
    id: 'espn',
    name: 'ESPN',
    packages: ['com.espn.score_center', 'com.espn.gtv']
  },
  peacock: {
    id: 'peacock',
    name: 'Peacock',
    packages: ['com.peacocktv.peacockandroid', 'com.peacock.peacockfiretv']
  },
  paramount: {
    id: 'paramount',
    name: 'Paramount+',
    packages: ['com.cbs.ott', 'com.cbs.app']
  },
  foxsports: {
    id: 'foxsports',
    name: 'FOX Sports',
    packages: ['com.foxsports.videogo', 'com.fox.now']
  },
  nbcsports: {
    id: 'nbcsports',
    name: 'NBC Sports',
    packages: ['com.nbcsports.apps.nbcsports']
  },
  max: {
    id: 'max',
    name: 'Max (TNT/TBS)',
    packages: ['com.wbd.stream', 'com.hbo.hbonow']
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    packages: ['com.google.android.youtube.tv', 'com.google.android.youtube']
  }
};

function ensureAdbHome() {
  try {
    fs.mkdirSync(path.join(ADB_HOME, '.android'), { recursive: true });
  } catch {}
}

const resolvedTargets = new Map(); // hostIp -> lastWorking "ip:port"
let mdnsServerStarted = false;

function adbEnv() {
  ensureAdbHome();
  return {
    ...process.env,
    HOME: ADB_HOME,
    ANDROID_SDK_HOME: ADB_HOME,
    ADB_MDNS_OPENSCREEN: '1'
  };
}

function hasAdb() {
  if (adbAvailable !== null) return adbAvailable;
  try {
    const res = spawnSync('adb', ['version'], { stdio: 'ignore', timeout: 3000 });
    adbAvailable = res.status === 0;
  } catch {
    adbAvailable = false;
  }
  return adbAvailable;
}

function extractHostIp(rawHost) {
  return String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function normalizeTarget(rawHost) {
  const cleaned = String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  if (!cleaned) return '';
  // Allow only safe hostname / IPv4 / optional :port
  if (!/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/.test(cleaned)) {
    return '';
  }
  return cleaned.includes(':') ? cleaned : `${cleaned}:5555`;
}

function runAdb(args, timeoutMs = ADB_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!hasAdb()) {
      return reject(new Error('adb is not installed on the FieldCast server (rebuild Docker container or install android-tools-adb).'));
    }
    execFile('adb', args, { env: adbEnv(), timeout: timeoutMs }, (err, stdout, stderr) => {
      const out = String(stdout || '').trim();
      const errOut = String(stderr || '').trim();
      if (err) {
        const msg = errOut || out || err.message;
        return reject(new Error(msg));
      }
      resolve({ stdout: out, stderr: errOut });
    });
  });
}

async function ensureAdbServerRunning(waitIfColdMs = 1400) {
  if (!hasAdb()) return false;
  try {
    const { stdout, stderr } = await runAdb(['start-server'], 6000);
    const justStarted = !mdnsServerStarted || /daemon started/i.test(`${stdout}\n${stderr}`);
    mdnsServerStarted = true;
    if (justStarted && waitIfColdMs > 0) {
      await new Promise(r => setTimeout(r, waitIfColdMs));
    }
    return true;
  } catch {
    return false;
  }
}

function warmupMdns() {
  if (!hasAdb()) return;
  ensureAdbServerRunning(0).catch(() => {});
}

function parseMdnsOutput(stdout) {
  const devices = [];
  const seen = new Set();
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^List of/i.test(line)) continue;
    // Standard adb mdns services output:
    // adb-XXXX-YYYY\t_adb-tls-connect._tcp\t192.168.1.75:38421
    const m = line.match(/^(\S+)\s+(_adb[^\s]*)\s+([^\s:]+):(\d+)$/);
    if (!m) continue;
    const [, name, serviceType, ip, port] = m;
    const target = `${ip}:${port}`;
    const key = `${serviceType}|${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let kind = 'legacy';
    if (serviceType.includes('tls-connect')) kind = 'connect';
    else if (serviceType.includes('tls-pairing')) kind = 'pairing';
    devices.push({ name, serviceType, kind, ip, port: Number(port), target });
  }
  return devices;
}

async function discoverMdnsServices(waitIfColdMs = 1500) {
  if (!hasAdb()) {
    return {
      ok: false,
      error: 'adb is not installed on this server.',
      devices: [],
      connectTargets: [],
      pairingTargets: []
    };
  }
  await ensureAdbServerRunning(waitIfColdMs);
  let devices = [];
  try {
    const { stdout } = await runAdb(['mdns', 'services'], 5000);
    devices = parseMdnsOutput(stdout);
    // If empty on very first probe, give Openscreen one extra beat to receive multicast replies
    if (!devices.length && waitIfColdMs > 0) {
      await new Promise(r => setTimeout(r, 900));
      const second = await runAdb(['mdns', 'services'], 5000);
      devices = parseMdnsOutput(second.stdout);
    }
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      devices: [],
      connectTargets: [],
      pairingTargets: []
    };
  }

  const connectTargets = devices.filter(d => d.kind === 'connect' || d.kind === 'legacy');
  const pairingTargets = devices.filter(d => d.kind === 'pairing');

  return {
    ok: true,
    devices,
    connectTargets,
    pairingTargets
  };
}

async function findLiveTargetForHost(hostIp) {
  if (!hostIp) return '';

  // 1. Check already-attached ADB devices on this IP (instant)
  try {
    const { stdout } = await runAdb(['devices'], 4000);
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^([^\s:]+:\d+)\s+device$/);
      if (m && extractHostIp(m[1]) === hostIp) {
        return m[1];
      }
    }
  } catch {}

  // 2. Query mDNS (_adb-tls-connect._tcp / _adb._tcp)
  const mdns = await discoverMdnsServices(1200);
  if (mdns.ok && mdns.connectTargets.length) {
    const match = mdns.connectTargets.find(d => d.ip === hostIp)
      || (mdns.connectTargets.length === 1 && !/^\d+\.\d+\.\d+\.\d+$/.test(hostIp) ? mdns.connectTargets[0] : null);
    if (match) return match.target;
  }

  return '';
}

async function tryConnectTarget(target) {
  try {
    const { stdout } = await runAdb(['-s', target, 'get-state'], 3500);
    if (stdout === 'device') return { ok: true, target };
  } catch {
    // Not connected yet
  }

  const { stdout: connOut } = await runAdb(['connect', target], 6500);
  if (/cannot connect|failed to connect|unable to connect|refused/i.test(connOut)) {
    return { ok: false, refused: true, reason: connOut };
  }

  try {
    const { stdout: state } = await runAdb(['-s', target, 'get-state'], 4000);
    if (state === 'device') return { ok: true, target };
  } catch (err) {
    if (/unauthorized/i.test(err.message)) {
      return { ok: false, unauthorized: true, reason: err.message };
    }
    return { ok: false, reason: err.message };
  }
  return { ok: true, target };
}

async function ensureConnected(rawHost, opts = {}) {
  const configuredTarget = normalizeTarget(rawHost);
  if (!configuredTarget) {
    throw new Error('Google TV Streamer IP address is required (e.g. 192.168.1.75 or 192.168.1.75:38421).');
  }
  const hostIp = extractHostIp(configuredTarget);
  const cachedTarget = resolvedTargets.get(hostIp);

  // Build ordered unique candidate list: cached working port first, then configured target
  const candidates = [];
  if (cachedTarget) candidates.push(cachedTarget);
  if (!candidates.includes(configuredTarget)) candidates.push(configuredTarget);

  let lastErr = '';
  for (const cand of candidates) {
    const res = await tryConnectTarget(cand);
    if (res.ok) {
      resolvedTargets.set(hostIp, cand);
      if (cand !== configuredTarget && typeof opts.onTargetResolved === 'function') {
        try { opts.onTargetResolved(cand); } catch {}
      }
      return cand;
    }
    if (res.unauthorized) {
      throw new Error(`Connected to ${cand}, awaiting authorization — open Channel 0 (or TV screen), check "Always allow from this computer", press OK, then try again.`);
    }
    lastErr = res.reason || lastErr;
  }

  // Self-heal via ADB mDNS auto-discovery (handles Android 14 Wireless Debugging port changes after reboot!)
  const discovered = await findLiveTargetForHost(hostIp);
  if (discovered && !candidates.includes(discovered)) {
    const res = await tryConnectTarget(discovered);
    if (res.ok) {
      resolvedTargets.set(hostIp, discovered);
      if (typeof opts.onTargetResolved === 'function') {
        try { opts.onTargetResolved(discovered); } catch {}
      }
      return discovered;
    }
    if (res.unauthorized) {
      throw new Error(`Auto-discovered ${discovered}, awaiting authorization — approve "Always allow from this computer" on Channel 0, then try again.`);
    }
    lastErr = res.reason || lastErr;
  }

  throw new Error(
    `Could not connect to ${configuredTarget} and mDNS auto-discovery found no active port for ${hostIp}. ` +
    `Enter the current IP:Port from Wireless debugging (or set HOST_NETWORK=true in .env so Docker can receive LAN mDNS broadcasts).` +
    (lastErr ? ` (${lastErr})` : '')
  );
}

async function pairDevice(rawHost, pairPort, pairCode) {
  const hostOnly = extractHostIp(rawHost);
  const port = String(pairPort || '').trim();
  const code = String(pairCode || '').trim();
  if (!hostOnly || !/^\d{1,5}$/.test(port) || !/^\d{4,8}$/.test(code)) {
    return { ok: false, error: 'Host IP, numeric pairing port, and 6-digit pairing code are required.' };
  }
  try {
    const { stdout } = await runAdb(['pair', `${hostOnly}:${port}`, code], 12000);
    if (/successfully paired/i.test(stdout)) {
      // Immediately attempt mDNS lookup so the UI can auto-fill the live Wireless Debugging connect port
      const discoveredTarget = await findLiveTargetForHost(hostOnly).catch(() => '');
      return { ok: true, message: stdout, discoveredTarget };
    }
    return { ok: false, error: stdout || 'Pairing failed.' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function enableTcpip5555(rawHost, opts = {}) {
  const target = await ensureConnected(rawHost, opts);
  const hostIp = extractHostIp(target);
  const target5555 = `${hostIp}:5555`;
  await runAdb(['-s', target, 'tcpip', '5555'], 6000);
  await new Promise(r => setTimeout(r, 1200));
  const res = await tryConnectTarget(target5555);
  if (!res.ok) {
    throw new Error(`Switched adbd to port 5555, but reconnect failed (${res.reason || 'refused'}).`);
  }
  resolvedTargets.set(hostIp, target5555);
  if (typeof opts.onTargetResolved === 'function') {
    try { opts.onTargetResolved(target5555); } catch {}
  }
  return { ok: true, target: target5555 };
}

async function getDeviceInfo(target) {
  let model = 'Google TV';
  let currentApp = '';
  try {
    const { stdout } = await runAdb(['-s', target, 'shell', 'getprop', 'ro.product.model'], 4000);
    if (stdout) model = stdout.trim();
  } catch {}
  try {
    const { stdout } = await runAdb(['-s', target, 'shell', 'dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | head -n 1'], 4000);
    const m = stdout.match(/([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\//);
    if (m) currentApp = m[1];
  } catch {}
  return { model, currentApp };
}

async function testConnection(rawHost, opts = {}) {
  if (!rawHost) {
    return { ok: false, error: 'Enter your Google TV Streamer IP:Port (or click Discover).' };
  }
  if (!hasAdb()) {
    return { ok: false, error: 'adb is not installed on this server. Rebuild the Docker image or run: sudo apt install adb' };
  }
  try {
    const target = await ensureConnected(rawHost, opts);
    const info = await getDeviceInfo(target);
    return {
      ok: true,
      target,
      autoDiscovered: target !== normalizeTarget(rawHost),
      model: info.model,
      currentApp: info.currentApp
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function sendKey(rawHost, keyName, opts = {}) {
  const keycode = KEYCODE_MAP[String(keyName || '').toLowerCase()];
  if (!keycode) {
    throw new Error(`Unsupported remote key '${keyName}'.`);
  }
  const target = await ensureConnected(rawHost, opts);
  await runAdb(['-s', target, 'shell', 'input', 'keyevent', keycode], 5000);
  return { ok: true, target, key: keyName, keycode };
}

async function sendText(rawHost, rawText, opts = {}) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Text is required.');
  if (text.length > 120) throw new Error('Text is too long (max 120 chars).');
  const target = await ensureConnected(rawHost, opts);
  // ADB input text requires spaces encoded as %s and shell metacharacters stripped/escaped
  const sanitized = text.replace(/["'`$\\;|&<>()]/g, '').replace(/\s+/g, '%s');
  await runAdb(['-s', target, 'shell', 'input', 'text', sanitized], 6000);
  return { ok: true, target, text };
}

async function findInstalledPackage(target, packages) {
  if (!packages || !packages.length) return '';
  for (const pkg of packages) {
    try {
      const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'path', pkg], 4000);
      if (stdout && stdout.includes('package:')) {
        return pkg;
      }
    } catch {}
  }
  return packages[0];
}

function inferAppIdFromUrl(urlStr) {
  const u = String(urlStr || '').toLowerCase();
  if (u.includes('tv.youtube.com') || u.startsWith('yttv://')) return 'yttv';
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('espn.com') || u.startsWith('sportscenter://') || u.startsWith('espn://')) return 'espn';
  if (u.includes('amazon.com') || u.includes('primevideo.com') || u.startsWith('aiv://')) return 'prime';
  if (u.includes('peacocktv.com') || u.startsWith('peacock://')) return 'peacock';
  if (u.includes('paramountplus.com') || u.startsWith('pplus://')) return 'paramount';
  if (u.includes('foxsports.com')) return 'foxsports';
  if (u.includes('nbcsports.com')) return 'nbcsports';
  if (u.includes('max.com') || u.includes('hbomax.com')) return 'max';
  return '';
}

async function launchApp(rawHost, appId, customUrl = '', opts = {}) {
  const target = await ensureConnected(rawHost, opts);

  // Wake device first so HDMI capture gets a live signal immediately
  try {
    await runAdb(['-s', target, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 3000);
  } catch {}

  const trimmedUrl = String(customUrl || '').trim();
  if (trimmedUrl && /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmedUrl)) {
    const safeUrl = trimmedUrl.replace(/["'`$\\;|&<>()\r\n]/g, '');
    const inferredId = inferAppIdFromUrl(safeUrl) || String(appId || '').toLowerCase();
    const inferredApp = TV_APPS[inferredId] || null;

    // Prefer launching with explicit TV package (-p) to bypass Android TV browser chooser prompts
    if (inferredApp) {
      const chosenPkg = await findInstalledPackage(target, inferredApp.packages);
      if (chosenPkg) {
        try {
          const { stdout } = await runAdb(
            ['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', safeUrl, '-p', chosenPkg],
            8000
          );
          if (!/Error:|unable to resolve/i.test(stdout)) {
            return {
              ok: true,
              target,
              deepLinked: true,
              appId: inferredApp.id,
              appName: inferredApp.name,
              packageName: chosenPkg,
              launched: safeUrl
            };
          }
        } catch {}
      }
    }

    await runAdb(['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', safeUrl], 8000);
    return {
      ok: true,
      target,
      deepLinked: true,
      appId: inferredApp?.id || appId || '',
      appName: inferredApp?.name || 'Deep Link',
      launched: safeUrl
    };
  }

  const app = TV_APPS[String(appId || '').toLowerCase()];
  if (!app) {
    throw new Error(`Unknown Google TV app '${appId}'.`);
  }

  const chosenPkg = await findInstalledPackage(target, app.packages);

  // Launch Leanback TV activity first, fallback to generic launcher
  try {
    const { stdout } = await runAdb(
      ['-s', target, 'shell', 'monkey', '-p', chosenPkg, '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1'],
      8000
    );
    if (!/No activities found/i.test(stdout)) {
      return { ok: true, target, appId: app.id, appName: app.name, packageName: chosenPkg };
    }
  } catch {}

  await runAdb(['-s', target, 'shell', 'monkey', '-p', chosenPkg, '1'], 8000);
  return { ok: true, target, appId: app.id, appName: app.name, packageName: chosenPkg };
}

function listSupportedApps() {
  return Object.values(TV_APPS).map(({ id, name }) => ({ id, name }));
}

module.exports = {
  hasAdb,
  normalizeTarget,
  extractHostIp,
  warmupMdns,
  discoverMdnsServices,
  parseMdnsOutput,
  testConnection,
  pairDevice,
  enableTcpip5555,
  sendKey,
  sendText,
  launchApp,
  listSupportedApps,
  TV_APPS
};
