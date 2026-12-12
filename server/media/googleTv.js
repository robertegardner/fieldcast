/**
 * Google TV Streamer / Android TV ADB Controller
 * Controls a LAN-connected Google TV Streamer (feeding an HDMI capture card on Plex/Jellyfin)
 * over ADB TCP (port 5555 or Wireless Debugging port).
 *
 * Persists ADB RSA keys in data/adb-home/.android so device authorization survives
 * Docker container rebuilds and updates.
 */

const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { execFile, spawnSync } = require('child_process');

const ADB_HOME = path.join(__dirname, '..', '..', 'data', 'adb-home');
const ADB_TIMEOUT_MS = 10000;
const HELPER_PACKAGE = 'com.fieldcast.adbhelper';
const HELPER_BRIDGE_PORT = 8765;
const HELPER_APK_PATH = path.join(__dirname, '..', '..', 'dist', 'fieldcast-adb-helper.apk');

let adbAvailable = null;
const activePortScans = new Map(); // hostIp -> Promise<result>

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
    playStoreId: 'com.google.android.youtube.tvunplugged',
    packages: ['com.google.android.youtube.tvunplugged', 'com.google.android.apps.youtube.unplugged']
  },
  mlbtv: {
    id: 'mlbtv',
    name: 'MLB.TV',
    playStoreId: 'com.bamnetworks.mobile.android.gameday.atbat',
    packages: ['com.bamnetworks.mobile.android.gameday.atbat']
  },
  espn: {
    id: 'espn',
    name: 'ESPN',
    playStoreId: 'com.espn.score_center',
    packages: ['com.espn.score_center', 'com.espn.gtv']
  },
  netflix: {
    id: 'netflix',
    name: 'Netflix',
    playStoreId: 'com.netflix.ninja',
    packages: ['com.netflix.ninja', 'com.netflix.mediaclient']
  },
  prime: {
    id: 'prime',
    name: 'Prime Video',
    playStoreId: 'com.amazon.amazonvideo.livingroom',
    packages: ['com.amazon.amazonvideo.livingroom', 'com.amazon.avod.thirdpartyclient']
  },
  peacock: {
    id: 'peacock',
    name: 'Peacock',
    playStoreId: 'com.peacocktv.peacockandroid',
    packages: ['com.peacocktv.peacockandroid', 'com.peacock.peacockfiretv']
  },
  paramount: {
    id: 'paramount',
    name: 'Paramount+',
    playStoreId: 'com.cbs.ott',
    packages: ['com.cbs.ott', 'com.cbs.app']
  },
  max: {
    id: 'max',
    name: 'Max (TNT/TBS)',
    playStoreId: 'com.wbd.stream',
    packages: ['com.wbd.stream', 'com.hbo.hbonow']
  },
  appletv: {
    id: 'appletv',
    name: 'Apple TV+',
    playStoreId: 'com.apple.atve.androidtv.appletv',
    packages: ['com.apple.atve.androidtv.appletv']
  },
  foxsports: {
    id: 'foxsports',
    name: 'FOX Sports',
    playStoreId: 'com.foxsports.android',
    packages: ['com.foxsports.android', 'com.foxsports.videogo', 'com.fox.now']
  },
  nbcsports: {
    id: 'nbcsports',
    name: 'NBC Sports',
    playStoreId: 'com.nbcsports.apps.tv',
    packages: ['com.nbcsports.apps.tv', 'com.nbcsports.apps.nbcsports']
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    playStoreId: 'com.google.android.youtube.tv',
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

function probePortState(hostIp, port, timeoutMs = 200) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (state) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(state);
    };
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done('open'));
    socket.once('timeout', () => done('timeout'));
    socket.once('error', (err) => {
      if (err && err.code === 'ECONNREFUSED') return done('refused');
      done('timeout');
    });
    try {
      socket.connect(port, hostIp);
    } catch {
      done('timeout');
    }
  });
}

async function probeSingleTcpPort(hostIp, port, timeoutMs = 200) {
  return (await probePortState(hostIp, port, timeoutMs)) === 'open';
}

async function probeOpenTcpPorts(hostIp, startPort, endPort, opts = {}) {
  const concurrency = Math.max(1, Math.min(250, opts.concurrency || 160));
  const timeoutMs = opts.timeoutMs || 120;
  const deadline = opts.deadline || (Date.now() + 12000);
  const openPorts = [];
  let nextPort = startPort;
  let timedOutCount = 0;
  let totalChecked = 0;
  let aborted = false;

  const worker = async () => {
    while (!aborted && nextPort <= endPort) {
      if (Date.now() >= deadline) {
        aborted = true;
        break;
      }
      const port = nextPort++;
      const state = await probePortState(hostIp, port, timeoutMs);
      totalChecked++;
      if (state === 'open') {
        openPorts.push(port);
      } else if (state === 'timeout') {
        timedOutCount++;
        // If host starts dropping/blackholing SYNs mid-scan, stop early rather than stalling
        if (totalChecked >= 250 && timedOutCount / totalChecked > 0.85) {
          aborted = true;
          break;
        }
      }
    }
  };

  const workerCount = Math.min(concurrency, endPort - startPort + 1);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return {
    openPorts: openPorts.sort((a, b) => a - b),
    aborted,
    timedOut: Date.now() >= deadline,
    filtered: aborted && totalChecked >= 250 && (timedOutCount / totalChecked > 0.85)
  };
}

async function getAttachedTargets(hostIp = '') {
  const list = [];
  try {
    const { stdout } = await runAdb(['devices'], 4000);
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^([^\s:]+):(\d+)\s+device$/);
      if (!m) continue;
      const [, ip, portStr] = m;
      if (hostIp && ip !== hostIp) continue;
      // Verify the attached port is actually still reachable (avoids stale pre-reboot entries)
      const alive = await probeSingleTcpPort(ip, Number(portStr), 250);
      if (!alive) continue;
      list.push({
        name: `connected-${ip}`,
        serviceType: 'adb-devices',
        kind: 'connected',
        via: 'attached',
        ip,
        port: Number(portStr),
        target: `${ip}:${portStr}`
      });
    }
  } catch {}
  return list;
}

async function scanHostForAdbPort(hostIp, opts = {}) {
  if (!hostIp || !/^[a-zA-Z0-9._-]+$/.test(hostIp)) return null;
  if (activePortScans.has(hostIp)) {
    return activePortScans.get(hostIp);
  }

  const scanPromise = (async () => {
    const deadline = Date.now() + (opts.maxDurationMs || 14000);
    const tested = new Set(opts.skipTargets || []);
    const tryCandidatePort = async (port) => {
      if (Date.now() >= deadline) return null;
      const cand = `${hostIp}:${port}`;
      if (tested.has(cand)) return null;
      tested.add(cand);
      const res = await tryConnectTarget(cand, 2800);
      if (res.ok) return { target: cand, port, method: 'tcp-scan', hostOnline: true };
      if (res.unauthorized) return { target: cand, port, unauthorized: true, method: 'tcp-scan', hostOnline: true };
      await runAdb(['disconnect', cand], 1500).catch(() => {});
      return null;
    };

    // 1. Fast parallel liveness & RST check (~350ms total)
    const [s5555, s8008, s8009, s6466, r1, r2, r3, r4] = await Promise.all([
      probePortState(hostIp, 5555, 300),
      probePortState(hostIp, 8008, 300),
      probePortState(hostIp, 8009, 300),
      probePortState(hostIp, 6466, 300),
      probePortState(hostIp, 30001, 250),
      probePortState(hostIp, 30002, 250),
      probePortState(hostIp, 30003, 250),
      probePortState(hostIp, 30004, 250)
    ]);

    const atvRemoteAvailable = s6466 === 'open';
    const refusedCount = [s5555, s8008, s8009, s6466, r1, r2, r3, r4].filter(s => s === 'refused').length;
    const hostOnline = s5555 === 'open' || s8008 === 'open' || s8009 === 'open' || atvRemoteAvailable || refusedCount > 0;

    if (s5555 === 'open') {
      const hit = await tryCandidatePort(5555);
      if (hit) return hit;
    }

    if (!hostOnline) {
      return {
        target: '',
        hostOnline: false,
        atvRemoteAvailable: false,
        diagnostic: `Streamer at ${hostIp} did not respond (still rebooting or offline). Wait 20 seconds and try again.`
      };
    }

    if (refusedCount === 0) {
      return {
        target: '',
        hostOnline: true,
        filtered: true,
        atvRemoteAvailable,
        diagnostic: `Streamer is online at ${hostIp}${atvRemoteAvailable ? ' (Android TV Remote port 6466 is active)' : ''}, but closed ports are filtered so fast port scanning cannot complete. Check Developer Options → Wireless debugging on your TV.`
      };
    }

    // 2. Sweep Android 11+/14 Wireless Debugging ephemeral port ranges within strict 14s budget
    // Linux ip_local_port_range on Android TV is primarily 32768-49151, then 49152-60999.
    const ranges = opts.ranges || [
      [32768, 49151],
      [49152, 60999],
      [30000, 32767]
    ];
    let anyTimedOut = false;
    let anyFiltered = false;
    for (const [startPort, endPort] of ranges) {
      if (Date.now() >= deadline) {
        anyTimedOut = true;
        break;
      }
      const sweep = await probeOpenTcpPorts(hostIp, startPort, endPort, {
        concurrency: opts.concurrency || 160,
        timeoutMs: opts.timeoutMs || 120,
        deadline
      });
      if (sweep.timedOut) anyTimedOut = true;
      if (sweep.filtered) anyFiltered = true;
      for (const port of sweep.openPorts) {
        const hit = await tryCandidatePort(port);
        if (hit) return hit;
      }
      if (sweep.aborted) break;
    }

    return {
      target: '',
      hostOnline: true,
      atvRemoteAvailable,
      scanTimedOut: anyTimedOut,
      filtered: anyFiltered,
      diagnostic: atvRemoteAvailable
        ? `Streamer is online at ${hostIp} (Android TV Remote port 6466 is up), but no active ADB port was found. Android TV 14 often toggles Wireless debugging OFF after a reboot — check Settings → Developer Options → Wireless debugging on the Streamer.`
        : `Streamer is online at ${hostIp}, but no active ADB port was found. Check that Wireless debugging is toggled ON in Developer Options.`
    };
  })();

  activePortScans.set(hostIp, scanPromise);
  try {
    return await scanPromise;
  } finally {
    activePortScans.delete(hostIp);
  }
}

async function findLiveTargetForHost(hostIp, opts = {}) {
  if (!hostIp) return '';

  // 1. Check already-attached ADB devices on this IP (instant + liveness verified)
  const attached = await getAttachedTargets(hostIp);
  if (attached.length) {
    const pref = attached.find(d => d.port === 5555) || attached[0];
    return pref.target;
  }

  // 2. Query mDNS (_adb-tls-connect._tcp / _adb._tcp)
  const mdns = await discoverMdnsServices(900);
  if (mdns.ok && mdns.connectTargets.length) {
    const match = mdns.connectTargets.find(d => d.ip === hostIp)
      || (mdns.connectTargets.length === 1 && !/^\d+\.\d+\.\d+\.\d+$/.test(hostIp) ? mdns.connectTargets[0] : null);
    if (match) return match.target;
  }

  // 3. Fallback: Deadline-bounded direct unicast TCP port scan on the Streamer's IP
  if (opts.allowPortScan !== false) {
    const scanned = await scanHostForAdbPort(hostIp, {
      skipTargets: opts.skipTargets,
      maxDurationMs: opts.maxDurationMs || 14000
    });
    if (scanned && scanned.target) {
      return scanned.target;
    }
  }

  return '';
}

async function discoverDevices(rawHost = '') {
  if (!hasAdb()) {
    return {
      ok: false,
      error: 'adb is not installed on this server.',
      devices: [],
      connectTargets: [],
      pairingTargets: []
    };
  }

  const hostIp = extractHostIp(rawHost);
  const byTarget = new Map();
  const addTarget = (entry) => {
    if (!entry || !entry.target) return;
    if (!byTarget.has(entry.target)) {
      byTarget.set(entry.target, entry);
    }
  };

  // 1. Already-attached live ADB devices
  const attached = await getAttachedTargets('');
  for (const d of attached) addTarget(d);

  // 2. ADB mDNS services (short timeout so HTTP stays snappy)
  const mdns = await discoverMdnsServices(900);
  const pairingTargets = mdns.ok ? (mdns.pairingTargets || []) : [];
  if (mdns.ok) {
    for (const d of (mdns.connectTargets || [])) {
      addTarget({ ...d, via: 'mdns' });
    }
  }

  // 3. Direct IP TCP port scan (strict 14s budget — never hits Nginx 60s 504 timeout!)
  let tcpScanned = false;
  let scanInfo = null;
  if (hostIp) {
    const hasForIp = [...byTarget.values()].some(d => d.ip === hostIp);
    if (!hasForIp) {
      tcpScanned = true;
      scanInfo = await scanHostForAdbPort(hostIp, { maxDurationMs: 14000 });
      if (scanInfo && scanInfo.target) {
        addTarget({
          name: `scanned-${hostIp}`,
          serviceType: 'tcp-scan',
          kind: 'connect',
          via: 'tcp-scan',
          ip: hostIp,
          port: scanInfo.port,
          target: scanInfo.target
        });
      }
    }
  }

  const connectTargets = [...byTarget.values()];
  return {
    ok: true,
    devices: [...connectTargets, ...pairingTargets],
    connectTargets,
    pairingTargets,
    scannedHost: tcpScanned ? hostIp : '',
    hostOnline: scanInfo ? Boolean(scanInfo.hostOnline) : connectTargets.length > 0,
    atvRemoteAvailable: Boolean(scanInfo?.atvRemoteAvailable),
    diagnostic: scanInfo?.diagnostic || ''
  };
}

async function tryConnectTarget(target, connectTimeoutMs = 5500) {
  try {
    const { stdout } = await runAdb(['-s', target, 'get-state'], 2500);
    if (stdout === 'device') return { ok: true, target };
  } catch {
    // Not connected yet
  }

  const { stdout: connOut } = await runAdb(['connect', target], connectTimeoutMs);
  if (/cannot connect|failed to connect|unable to connect|refused/i.test(connOut)) {
    return { ok: false, refused: true, reason: connOut };
  }

  try {
    const { stdout: state } = await runAdb(['-s', target, 'get-state'], 3000);
    if (state === 'device') return { ok: true, target };
  } catch (err) {
    if (/unauthorized/i.test(err.message)) {
      return { ok: false, unauthorized: true, reason: err.message };
    }
    return { ok: false, reason: err.message };
  }
  return { ok: true, target };
}

async function promoteToTcpip5555(activeTarget, opts = {}) {
  const hostIp = extractHostIp(activeTarget);
  const target5555 = `${hostIp}:5555`;
  if (activeTarget === target5555) return target5555;
  try {
    await runAdb(['-s', activeTarget, 'tcpip', '5555'], 6000);
    await new Promise(r => setTimeout(r, 1200));
    const res = await tryConnectTarget(target5555);
    if (res.ok) {
      resolvedTargets.set(hostIp, target5555);
      if (typeof opts.onTargetResolved === 'function') {
        try { opts.onTargetResolved(target5555); } catch {}
      }
      return target5555;
    }
  } catch {}
  return activeTarget;
}

function queryHelperBridge(rawHost, endpoint = '/status', { method = 'GET', timeoutMs = 1300 } = {}) {
  const hostIp = extractHostIp(rawHost);
  if (!hostIp) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const req = http.request({
      host: hostIp,
      port: HELPER_BRIDGE_PORT,
      path: endpoint,
      method,
      timeout: timeoutMs,
      headers: { Accept: 'application/json' }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 32768) body += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          finish({ statusCode: res.statusCode, ...parsed });
        } catch {
          finish(null);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

async function triggerHelperEnableAdb(rawHost, { forceToggle = false } = {}) {
  const endpoint = forceToggle ? '/enable-adb?toggle=1' : '/enable-adb';
  return queryHelperBridge(rawHost, endpoint, { method: 'POST', timeoutMs: 3500 });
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

  const finalizeConnected = async (connectedTarget) => {
    let finalTarget = connectedTarget;
    if (opts.keepTcpip5555 && !connectedTarget.endsWith(':5555')) {
      finalTarget = await promoteToTcpip5555(connectedTarget, opts);
    }
    resolvedTargets.set(hostIp, finalTarget);
    if (finalTarget !== configuredTarget && typeof opts.onTargetResolved === 'function') {
      try { opts.onTargetResolved(finalTarget); } catch {}
    }
    return finalTarget;
  };

  let lastErr = '';
  for (const cand of candidates) {
    const res = await tryConnectTarget(cand);
    if (res.ok) {
      return finalizeConnected(cand);
    }
    if (res.unauthorized) {
      throw new Error(`Connected to ${cand}, awaiting authorization — open Channel 0 (or TV screen), check "Always allow from this computer", press OK, then try again.`);
    }
    lastErr = res.reason || lastErr;
  }

  // Fast path via FieldCast ADB Helper app on :8765 (instant port lookup + on-demand Wireless Debugging re-enable!)
  const helperStatus = await queryHelperBridge(hostIp, '/status', { timeoutMs: 1200 });
  if (helperStatus) {
    let activeStatus = helperStatus;
    if (helperStatus.hasWriteSecureSettings && helperStatus.adbWifiEnabled !== 1) {
      const triggered = await triggerHelperEnableAdb(hostIp, { forceToggle: false });
      if (triggered) activeStatus = triggered;
      await new Promise(r => setTimeout(r, 1200));
      const refreshed = await queryHelperBridge(hostIp, '/status', { timeoutMs: 1200 });
      if (refreshed) activeStatus = refreshed;
    }

    const helperPorts = [activeStatus.adbTlsPort, activeStatus.adbTcpPort]
      .filter(p => Number.isInteger(p) && p > 0 && p <= 65535);
    for (const p of helperPorts) {
      const helperTarget = `${hostIp}:${p}`;
      if (candidates.includes(helperTarget)) continue;
      const res = await tryConnectTarget(helperTarget);
      if (res.ok) {
        return finalizeConnected(helperTarget);
      }
      if (res.unauthorized) {
        throw new Error(`Helper reported ${helperTarget}, awaiting authorization — approve "Always allow from this computer" on Channel 0, then try again.`);
      }
      lastErr = res.reason || lastErr;
    }
  }

  // Self-heal via attached ADB devices -> mDNS -> Direct IP TCP port scan (works without mDNS!)
  const discovered = await findLiveTargetForHost(hostIp, {
    allowPortScan: true,
    skipTargets: candidates
  });
  if (discovered && !candidates.includes(discovered)) {
    const res = await tryConnectTarget(discovered);
    if (res.ok) {
      return finalizeConnected(discovered);
    }
    if (res.unauthorized) {
      throw new Error(`Auto-discovered ${discovered}, awaiting authorization — approve "Always allow from this computer" on Channel 0, then try again.`);
    }
    lastErr = res.reason || lastErr;
  }

  // Final self-heal: if FieldCast ADB Helper is present with WRITE_SECURE_SETTINGS, force-toggle Wireless Debugging (0 -> 1) and retry once
  if (helperStatus && helperStatus.hasWriteSecureSettings) {
    const toggled = await triggerHelperEnableAdb(hostIp, { forceToggle: true });
    await new Promise(r => setTimeout(r, 1600));
    const toggledPort = (toggled && Number.isInteger(toggled.adbTlsPort) && toggled.adbTlsPort > 0)
      ? `${hostIp}:${toggled.adbTlsPort}`
      : await findLiveTargetForHost(hostIp, { allowPortScan: true });
    if (toggledPort) {
      const res = await tryConnectTarget(toggledPort);
      if (res.ok) {
        return finalizeConnected(toggledPort);
      }
    }
  }

  throw new Error(
    `Could not connect to ${configuredTarget} and auto-discovery (mDNS + direct TCP port scan) found no active ADB port on ${hostIp}. ` +
    `Check that Wireless debugging is toggled ON in Developer Options on your Google TV Streamer.` +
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
      // Immediately attempt mDNS + direct IP TCP scan so the UI auto-fills the live Wireless Debugging connect port
      const discoveredTarget = await findLiveTargetForHost(hostOnly, { allowPortScan: true }).catch(() => '');
      return { ok: true, message: stdout, discoveredTarget };
    }
    return { ok: false, error: stdout || 'Pairing failed.' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function enableTcpip5555(rawHost, opts = {}) {
  const target = await ensureConnected(rawHost, { ...opts, keepTcpip5555: false });
  const hostIp = extractHostIp(target);
  const target5555 = `${hostIp}:5555`;
  if (target === target5555) {
    resolvedTargets.set(hostIp, target5555);
    return { ok: true, target: target5555, alreadyOn5555: true };
  }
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

async function checkAndMaintainTcpip5555(rawHost, opts = {}) {
  const hostIp = extractHostIp(rawHost);
  if (!hostIp || !hasAdb()) return { ok: false, skipped: true };
  // Fast zero-noise check: if :5555 is already accepting TCP connections, nothing to do!
  if (await probeSingleTcpPort(hostIp, 5555, 250)) {
    return { ok: true, target: `${hostIp}:5555`, recovered: false };
  }
  // Port 5555 dropped (Streamer likely rebooted) -> scan for new Wireless Debugging port and re-enable :5555!
  try {
    const target = await ensureConnected(rawHost, { ...opts, keepTcpip5555: true });
    return { ok: true, target, recovered: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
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

async function findInstalledPackageStrict(target, packages) {
  if (!packages || !packages.length) return '';
  for (const pkg of packages) {
    try {
      const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'path', pkg], 4000);
      if (stdout && stdout.includes('package:')) {
        return pkg;
      }
    } catch {}
  }
  return '';
}

async function findInstalledPackage(target, packages) {
  const found = await findInstalledPackageStrict(target, packages);
  return found || (packages && packages[0]) || '';
}

function inferAppIdFromUrl(urlStr) {
  const u = String(urlStr || '').toLowerCase();
  if (u.includes('tv.youtube.com') || u.startsWith('yttv://')) return 'yttv';
  if (u.includes('mlb.com/tv') || u.includes('mlb.com/live-stream-games') || u.startsWith('mlbatbat://') || u.startsWith('mlb://')) return 'mlbtv';
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('espn.com') || u.startsWith('sportscenter://') || u.startsWith('espn://')) return 'espn';
  if (u.includes('amazon.com') || u.includes('primevideo.com') || u.startsWith('aiv://')) return 'prime';
  if (u.includes('peacocktv.com') || u.startsWith('peacock://')) return 'peacock';
  if (u.includes('paramountplus.com') || u.startsWith('pplus://')) return 'paramount';
  if (u.includes('foxsports.com') || u.startsWith('foxsports://')) return 'foxsports';
  if (u.includes('nbcsports.com')) return 'nbcsports';
  if (u.includes('max.com') || u.includes('hbomax.com')) return 'max';
  if (u.includes('netflix.com') || u.startsWith('netflix://')) return 'netflix';
  if (u.includes('tv.apple.com')) return 'appletv';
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
      const installedPkg = await findInstalledPackageStrict(target, inferredApp.packages);
      if (!installedPkg && inferredApp.playStoreId) {
        const marketUrl = `market://details?id=${inferredApp.playStoreId}`;
        await runAdb(['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', marketUrl], 8000);
        return {
          ok: true,
          target,
          needsInstall: true,
          appId: inferredApp.id,
          appName: inferredApp.name,
          playStoreId: inferredApp.playStoreId,
          opened: marketUrl
        };
      }
      if (installedPkg) {
        try {
          const { stdout } = await runAdb(
            ['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', safeUrl, '-p', installedPkg],
            8000
          );
          if (!/Error:|unable to resolve/i.test(stdout)) {
            return {
              ok: true,
              target,
              deepLinked: true,
              appId: inferredApp.id,
              appName: inferredApp.name,
              packageName: installedPkg,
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

  const installedPkg = await findInstalledPackageStrict(target, app.packages);
  if (!installedPkg) {
    const storeId = app.playStoreId || app.packages[0];
    const marketUrl = `market://details?id=${storeId}`;
    await runAdb(['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', marketUrl], 8000);
    return {
      ok: true,
      target,
      needsInstall: true,
      appId: app.id,
      appName: app.name,
      playStoreId: storeId,
      opened: marketUrl
    };
  }

  // Launch Leanback TV activity first, fallback to generic launcher
  try {
    const { stdout } = await runAdb(
      ['-s', target, 'shell', 'monkey', '-p', installedPkg, '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1'],
      8000
    );
    if (!/No activities found/i.test(stdout)) {
      return { ok: true, target, appId: app.id, appName: app.name, packageName: installedPkg };
    }
  } catch {}

  await runAdb(['-s', target, 'shell', 'monkey', '-p', installedPkg, '1'], 8000);
  return { ok: true, target, appId: app.id, appName: app.name, packageName: installedPkg };
}

async function unlockAndroid14DeepLinks(rawHost, opts = {}) {
  const target = await ensureConnected(rawHost, opts);
  const targets = [
    {
      name: 'YouTube TV',
      packages: ['com.google.android.youtube.tvunplugged', 'com.google.android.apps.youtube.unplugged'],
      domains: ['tv.youtube.com']
    },
    {
      name: 'MLB.TV',
      packages: ['com.bamnetworks.mobile.android.gameday.atbat'],
      domains: ['www.mlb.com', 'mlb.com']
    },
    {
      name: 'Peacock',
      packages: ['com.peacocktv.peacockandroid'],
      domains: ['www.peacocktv.com', 'peacocktv.com']
    },
    {
      name: 'Paramount+',
      packages: ['com.cbs.ott', 'com.cbs.app'],
      domains: ['www.paramountplus.com', 'paramountplus.com']
    },
    {
      name: 'ESPN',
      packages: ['com.espn.gtv', 'com.espn.score_center'],
      domains: ['www.espn.com', 'espn.com']
    },
    {
      name: 'FOX Sports',
      packages: ['com.foxsports.videogo', 'com.foxsports.android'],
      domains: ['www.foxsports.com', 'foxsports.com']
    },
    {
      name: 'NBC Sports',
      packages: ['com.nbcsports.apps.tv', 'com.nbcsports.apps.nbcsports'],
      domains: ['www.nbcsports.com', 'nbcsports.com']
    }
  ];

  // Fetch all installed packages in one fast ADB call
  const installedSet = new Set();
  try {
    const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'list', 'packages'], 8000);
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const m = line.trim().match(/^package:(.+)$/);
      if (m && m[1]) installedSet.add(m[1].trim());
    }
  } catch {}

  const unlocked = [];
  const details = [];
  for (const app of targets) {
    let matchedPkgs = app.packages.filter(p => installedSet.has(p));
    if (!matchedPkgs.length) {
      // Fallback: probe pm path directly if pm list packages was restricted
      for (const pkg of app.packages) {
        try {
          const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'path', pkg], 4000);
          if (stdout && stdout.includes('package:')) {
            matchedPkgs.push(pkg);
            break;
          }
        } catch {}
      }
    }
    if (!matchedPkgs.length) continue;

    for (const pkg of matchedPkgs) {
      const cmdsOk = [];
      const cmdsErr = [];
      try {
        await runAdb(['-s', target, 'shell', 'pm', 'set-app-links-allowed', '--user', '0', '--package', pkg, 'true'], 5000);
        cmdsOk.push('allowed');
      } catch (e) { cmdsErr.push(e.message); }
      try {
        await runAdb(['-s', target, 'shell', 'pm', 'set-app-links-user-selection', '--user', '0', '--package', pkg, 'true', 'all'], 5000);
        cmdsOk.push('all');
      } catch (e) { cmdsErr.push(e.message); }
      for (const dom of (app.domains || [])) {
        try {
          await runAdb(['-s', target, 'shell', 'pm', 'set-app-links-user-selection', '--user', '0', '--package', pkg, 'true', dom], 5000);
          cmdsOk.push(dom);
        } catch {}
      }
      if (cmdsOk.length) {
        unlocked.push(`${app.name} (${pkg})`);
      }
      details.push({ app: app.name, package: pkg, ok: cmdsOk, errors: cmdsErr });
    }
  }

  return {
    ok: true,
    target,
    installedCount: installedSet.size,
    unlocked,
    details,
    message: unlocked.length
      ? `Permanently unlocked Android 14 deep-links on ${target} for: ${unlocked.join(', ')}`
      : `Connected to ${target} (${installedSet.size} packages visible), but none of the target streaming apps were detected.`
  };
}

async function getAppsStatus(rawHost, opts = {}) {
  const target = await ensureConnected(rawHost, opts);
  const installedSet = new Set();
  try {
    const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'list', 'packages'], 8000);
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const m = line.trim().match(/^package:(.+)$/);
      if (m && m[1]) installedSet.add(m[1].trim());
    }
  } catch {}

  const apps = [];
  for (const app of Object.values(TV_APPS)) {
    let installedPackage = app.packages.find(p => installedSet.has(p)) || '';
    if (!installedPackage && installedSet.size === 0) {
      for (const pkg of app.packages) {
        try {
          const { stdout } = await runAdb(['-s', target, 'shell', 'pm', 'path', pkg], 3500);
          if (stdout && stdout.includes('package:')) {
            installedPackage = pkg;
            break;
          }
        } catch {}
      }
    }
    apps.push({
      id: app.id,
      name: app.name,
      installed: Boolean(installedPackage),
      installedPackage,
      playStoreId: app.playStoreId || app.packages[0] || ''
    });
  }

  return {
    ok: true,
    target,
    apps,
    installedCount: apps.filter(a => a.installed).length,
    missingCount: apps.filter(a => !a.installed).length
  };
}

async function openPlayStoreForApp(rawHost, appId, opts = {}) {
  const app = TV_APPS[String(appId || '').toLowerCase()];
  if (!app) {
    throw new Error(`Unknown Google TV app '${appId}'.`);
  }
  const pkg = app.playStoreId || app.packages[0];
  const target = await ensureConnected(rawHost, opts);
  try {
    await runAdb(['-s', target, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 3000);
  } catch {}
  const marketUrl = `market://details?id=${pkg}`;
  await runAdb(['-s', target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', marketUrl], 8000);
  return {
    ok: true,
    target,
    appId: app.id,
    appName: app.name,
    playStoreId: pkg,
    opened: marketUrl
  };
}

function getHelperApkPath() {
  return fs.existsSync(HELPER_APK_PATH) ? HELPER_APK_PATH : '';
}

async function getHelperStatus(rawHost, opts = {}) {
  const apkPath = getHelperApkPath();
  const hostIp = extractHostIp(rawHost);
  const base = {
    ok: true,
    packageName: HELPER_PACKAGE,
    bridgePort: HELPER_BRIDGE_PORT,
    apkAvailable: Boolean(apkPath),
    reachable: false,
    installed: false,
    hasWriteSecureSettings: false,
    adbWifiEnabled: null,
    adbTlsPort: 0,
    adbTcpPort: 0,
    serviceRunning: false,
    version: ''
  };
  if (!hostIp) return base;

  // 1. Fast LAN HTTP bridge probe (works even when ADB is currently disconnected!)
  const bridge = await queryHelperBridge(hostIp, '/status', { timeoutMs: 1400 });
  if (bridge && bridge.app === HELPER_PACKAGE) {
    return {
      ...base,
      reachable: true,
      installed: true,
      hasWriteSecureSettings: Boolean(bridge.hasWriteSecureSettings),
      adbWifiEnabled: bridge.adbWifiEnabled,
      adbEnabled: bridge.adbEnabled,
      adbAllowedConnectionTime: bridge.adbAllowedConnectionTime,
      adbTlsPort: bridge.adbTlsPort || 0,
      adbTcpPort: bridge.adbTcpPort || 0,
      serviceRunning: Boolean(bridge.serviceRunning),
      uptimeSec: bridge.uptimeSec || 0,
      applyCount: bridge.applyCount || 0,
      lastReason: bridge.lastReason || '',
      lastAppliedAt: bridge.lastAppliedAt || 0,
      version: bridge.version || '',
      model: bridge.model || ''
    };
  }

  // 2. Fallback: quick ADB check (only if explicitly allowed & ADB is available)
  if (opts.checkAdb !== false && hasAdb()) {
    try {
      const target = await ensureConnected(rawHost, { ...opts, keepTcpip5555: false });
      const { stdout: pathOut } = await runAdb(['-s', target, 'shell', 'pm', 'path', HELPER_PACKAGE], 4000).catch(() => ({ stdout: '' }));
      const installed = Boolean(pathOut && pathOut.includes('package:'));
      let hasPerm = false;
      if (installed) {
        try {
          const { stdout: dumpOut } = await runAdb(['-s', target, 'shell', 'dumpsys', 'package', HELPER_PACKAGE], 5000);
          hasPerm = /WRITE_SECURE_SETTINGS:\s*granted=true/i.test(dumpOut);
        } catch {}
      }
      let adbWifi = null;
      try {
        const { stdout: wifiOut } = await runAdb(['-s', target, 'shell', 'settings', 'get', 'global', 'adb_wifi_enabled'], 3000);
        if (/^[01]$/.test(wifiOut.trim())) adbWifi = Number(wifiOut.trim());
      } catch {}
      return {
        ...base,
        target,
        installed,
        hasWriteSecureSettings: hasPerm,
        adbWifiEnabled: adbWifi
      };
    } catch {
      // ADB unreachable and bridge unreachable -> report cleanly
    }
  }

  return base;
}

async function installHelperApp(rawHost, opts = {}) {
  const apkPath = getHelperApkPath();
  if (!apkPath) {
    throw new Error('FieldCast ADB Helper APK (dist/fieldcast-adb-helper.apk) is missing on this server.');
  }
  const target = await ensureConnected(rawHost, { ...opts, keepTcpip5555: false });
  const hostIp = extractHostIp(target);

  // 1. Sideload APK via ADB (-r replace existing, -g grant runtime permissions)
  const { stdout: installOut, stderr: installErr } = await runAdb(
    ['-s', target, 'install', '-r', '-g', apkPath],
    35000
  );
  const installCombined = `${installOut}\n${installErr}`;
  if (!/Success/i.test(installCombined)) {
    throw new Error(`ADB install did not report Success: ${installCombined.trim() || 'unknown error'}`);
  }

  // 2. Grant WRITE_SECURE_SETTINGS + battery/hibernation exemptions so BootReceiver & service survive forever
  const steps = [];
  const tryShell = async (label, args) => {
    try {
      await runAdb(['-s', target, 'shell', ...args], 6000);
      steps.push({ step: label, ok: true });
      return true;
    } catch (err) {
      steps.push({ step: label, ok: false, error: err.message });
      return false;
    }
  };

  const grantedWriteSecure = await tryShell('WRITE_SECURE_SETTINGS', [
    'pm', 'grant', HELPER_PACKAGE, 'android.permission.WRITE_SECURE_SETTINGS'
  ]);
  await tryShell('deviceidle_whitelist', ['dumpsys', 'deviceidle', 'whitelist', `+${HELPER_PACKAGE}`]);
  await tryShell('run_in_background', ['appops', 'set', HELPER_PACKAGE, 'RUN_IN_BACKGROUND', 'allow']);
  await tryShell('run_any_in_background', ['appops', 'set', HELPER_PACKAGE, 'RUN_ANY_IN_BACKGROUND', 'allow']);
  await tryShell('disable_auto_revoke', ['appops', 'set', HELPER_PACKAGE, 'AUTO_REVOKE_PERMISSIONS_IF_UNUSED', 'ignore']);
  await tryShell('post_notifications', ['pm', 'grant', HELPER_PACKAGE, 'android.permission.POST_NOTIFICATIONS']);
  await tryShell('disable_7day_auth_expiry', ['settings', 'put', 'global', 'adb_allowed_connection_time', '0']);
  await tryShell('enable_adb_wifi', ['settings', 'put', 'global', 'adb_wifi_enabled', '1']);

  // 3. Start persistent foreground service (clears fresh-install stopped state without interrupting video)
  const startedFgs = await tryShell('start_foreground_service', [
    'am', 'start-foreground-service', '-n', `${HELPER_PACKAGE}/.AdbKeepAliveService`
  ]);
  if (!startedFgs) {
    await tryShell('start_service', ['am', 'startservice', '-n', `${HELPER_PACKAGE}/.AdbKeepAliveService`]);
  }

  await new Promise(r => setTimeout(r, 1200));
  let bridge = await queryHelperBridge(hostIp, '/status', { timeoutMs: 1800 });

  // If OEM kept freshly installed package in stopped state until an Activity opens once, briefly start MainActivity
  if (!bridge) {
    await tryShell('launch_helper_once', ['am', 'start', '-n', `${HELPER_PACKAGE}/.MainActivity`]);
    await new Promise(r => setTimeout(r, 1500));
    bridge = await queryHelperBridge(hostIp, '/status', { timeoutMs: 2000 });
  }

  let finalTarget = target;
  if (opts.keepTcpip5555 && !target.endsWith(':5555')) {
    finalTarget = await promoteToTcpip5555(target, opts);
  }

  return {
    ok: true,
    target: finalTarget,
    packageName: HELPER_PACKAGE,
    bridgePort: HELPER_BRIDGE_PORT,
    grantedWriteSecureSettings: Boolean(bridge?.hasWriteSecureSettings ?? grantedWriteSecure),
    reachable: Boolean(bridge),
    bridge: bridge || null,
    steps,
    message: bridge
      ? `Installed & verified FieldCast ADB Helper v${bridge.version || '1.9.0'} on ${finalTarget} (WRITE_SECURE_SETTINGS ${bridge.hasWriteSecureSettings ? 'granted' : 'missing'}, bridge live on :${HELPER_BRIDGE_PORT}).`
      : `Installed FieldCast ADB Helper on ${finalTarget} and granted WRITE_SECURE_SETTINGS (${grantedWriteSecure ? 'OK' : 'check permissions'}).`
  };
}

function listSupportedApps() {
  return Object.values(TV_APPS).map(({ id, name, playStoreId }) => ({ id, name, playStoreId }));
}

module.exports = {
  hasAdb,
  normalizeTarget,
  extractHostIp,
  warmupMdns,
  discoverMdnsServices,
  discoverDevices,
  parseMdnsOutput,
  probeOpenTcpPorts,
  scanHostForAdbPort,
  checkAndMaintainTcpip5555,
  queryHelperBridge,
  triggerHelperEnableAdb,
  getHelperApkPath,
  getHelperStatus,
  installHelperApp,
  testConnection,
  pairDevice,
  enableTcpip5555,
  unlockAndroid14DeepLinks,
  getAppsStatus,
  openPlayStoreForApp,
  sendKey,
  sendText,
  launchApp,
  listSupportedApps,
  TV_APPS,
  HELPER_PACKAGE,
  HELPER_BRIDGE_PORT
};
