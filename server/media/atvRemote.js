/**
 * Native Android TV Remote Protocol v2 Client (TLS ports 6466 / 6467)
 *
 * Works permanently across Google TV Streamer / Android TV reboots without
 * Developer Options, ADB, mDNS, or dynamic port scanning.
 *
 * Persists client TLS certificate & paired host registry in data/atv-remote/
 * so pairing survives Docker rebuilds and Streamer restarts.
 */

const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const protobuf = require('protobufjs');
const forge = require('node-forge');

const ATV_DATA_DIR = path.join(__dirname, '..', '..', 'data', 'atv-remote');
const CERT_PATH = path.join(ATV_DATA_DIR, 'client-cert.pem');
const KEY_PATH = path.join(ATV_DATA_DIR, 'client-key.pem');
const PAIRED_HOSTS_PATH = path.join(ATV_DATA_DIR, 'paired-hosts.json');

const PAIRING_PORT = 6467;
const REMOTE_PORT = 6466;
const SERVICE_NAME = 'fieldcast';
const CLIENT_NAME = 'FieldCast';

const pairingRoot = protobuf.loadSync(path.join(__dirname, 'proto', 'pairingmessage.proto'));
const PairingMessage = pairingRoot.lookupType('pairing.PairingMessage');
const PairingStatus = pairingRoot.lookupEnum('pairing.PairingMessage.Status').values;
const RoleType = pairingRoot.lookupEnum('pairing.RoleType').values;
const EncodingType = pairingRoot.lookupEnum('pairing.PairingEncoding.EncodingType').values;

const remoteRoot = protobuf.loadSync(path.join(__dirname, 'proto', 'remotemessage.proto'));
const RemoteMessage = remoteRoot.lookupType('remote.RemoteMessage');
const RemoteKeyCode = remoteRoot.lookupEnum('remote.RemoteKeyCode').values;
const RemoteDirection = remoteRoot.lookupEnum('remote.RemoteDirection').values;

const KEYCODE_MAP = {
  up: RemoteKeyCode.KEYCODE_DPAD_UP,
  down: RemoteKeyCode.KEYCODE_DPAD_DOWN,
  left: RemoteKeyCode.KEYCODE_DPAD_LEFT,
  right: RemoteKeyCode.KEYCODE_DPAD_RIGHT,
  select: RemoteKeyCode.KEYCODE_DPAD_CENTER,
  ok: RemoteKeyCode.KEYCODE_DPAD_CENTER,
  enter: RemoteKeyCode.KEYCODE_ENTER,
  back: RemoteKeyCode.KEYCODE_BACK,
  home: RemoteKeyCode.KEYCODE_HOME,
  menu: RemoteKeyCode.KEYCODE_MENU,
  guide: RemoteKeyCode.KEYCODE_GUIDE,
  play_pause: RemoteKeyCode.KEYCODE_MEDIA_PLAY_PAUSE,
  play: RemoteKeyCode.KEYCODE_MEDIA_PLAY,
  pause: RemoteKeyCode.KEYCODE_MEDIA_PAUSE,
  rew: RemoteKeyCode.KEYCODE_MEDIA_REWIND,
  ff: RemoteKeyCode.KEYCODE_MEDIA_FAST_FORWARD,
  vol_up: RemoteKeyCode.KEYCODE_VOLUME_UP,
  vol_down: RemoteKeyCode.KEYCODE_VOLUME_DOWN,
  mute: RemoteKeyCode.KEYCODE_VOLUME_MUTE,
  ch_up: RemoteKeyCode.KEYCODE_CHANNEL_UP,
  ch_down: RemoteKeyCode.KEYCODE_CHANNEL_DOWN,
  power: RemoteKeyCode.KEYCODE_POWER,
  sleep: RemoteKeyCode.KEYCODE_SLEEP,
  wake: RemoteKeyCode.KEYCODE_WAKEUP,
  del: RemoteKeyCode.KEYCODE_DEL
};

const APP_LINKS = {
  yttv: { name: 'YouTube TV', url: 'https://tv.youtube.com' },
  mlbtv: { name: 'MLB.TV', url: 'mlbatbat://' },
  prime: { name: 'Prime Video', url: 'https://app.primevideo.com' },
  espn: { name: 'ESPN', url: 'sportscenter://' },
  netflix: { name: 'Netflix', url: 'https://www.netflix.com' },
  appletv: { name: 'Apple TV+', url: 'https://tv.apple.com' },
  peacock: { name: 'Peacock', url: 'https://www.peacocktv.com/deeplink' },
  paramount: { name: 'Paramount+', url: 'https://www.paramountplus.com/' },
  fox: { name: 'FOX Sports', url: 'foxsports://live' },
  foxsports: { name: 'FOX Sports', url: 'foxsports://live' },
  nbcsports: { name: 'NBC Sports', url: 'https://www.nbcsports.com/live' },
  max: { name: 'Max', url: 'https://play.max.com/sports' },
  youtube: { name: 'YouTube', url: 'https://www.youtube.com' }
};

const CHAR_KEYCODE_MAP = {
  ' ': RemoteKeyCode.KEYCODE_SPACE,
  '-': RemoteKeyCode.KEYCODE_MINUS,
  '=': RemoteKeyCode.KEYCODE_EQUALS,
  '.': RemoteKeyCode.KEYCODE_PERIOD,
  ',': RemoteKeyCode.KEYCODE_COMMA,
  '/': RemoteKeyCode.KEYCODE_SLASH,
  '@': RemoteKeyCode.KEYCODE_AT,
  '+': RemoteKeyCode.KEYCODE_PLUS,
  ';': RemoteKeyCode.KEYCODE_SEMICOLON,
  '\'': RemoteKeyCode.KEYCODE_APOSTROPHE
};

let cachedCerts = null;
let activePairing = null; // { hostIp, socket, serverName, timer, waitSecretAck }
const remoteSessions = new Map(); // hostIp -> session

function extractHostIp(rawHost) {
  return String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function hexToBuf(hex) {
  const clean = String(hex || '').replace(/^0x/i, '').replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return Buffer.alloc(0);
  const padded = clean.length % 2 === 1 ? `0${clean}` : clean;
  return Buffer.from(padded, 'hex');
}

function extractDelimitedFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset < buf.length) {
    const reader = protobuf.Reader.create(buf.subarray(offset));
    let len;
    try {
      len = reader.uint32();
    } catch {
      break;
    }
    const headerLen = reader.pos;
    if (offset + headerLen + len > buf.length) {
      break;
    }
    frames.push(buf.subarray(offset, offset + headerLen + len));
    offset += headerLen + len;
  }
  return { frames, remaining: offset > 0 ? Buffer.from(buf.subarray(offset)) : buf };
}

function loadOrCreateCerts() {
  if (cachedCerts) return cachedCerts;
  fs.mkdirSync(ATV_DATA_DIR, { recursive: true });
  if (fs.existsSync(CERT_PATH) && fs.existsSync(KEY_PATH)) {
    cachedCerts = {
      cert: fs.readFileSync(CERT_PATH, 'utf8'),
      key: fs.readFileSync(KEY_PATH, 'utf8')
    };
    return cachedCerts;
  }

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + crypto.randomBytes(19).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 86400 * 1000);
  const notAfter = new Date();
  notAfter.setUTCFullYear(2099);
  cert.validity.notAfter = notAfter;

  const attrs = [
    { name: 'commonName', value: CLIENT_NAME },
    { name: 'countryName', value: 'US' },
    { shortName: 'ST', value: 'CA' },
    { name: 'localityName', value: 'LAN' },
    { name: 'organizationName', value: 'FieldCast' },
    { shortName: 'OU', value: 'Remote' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const pemCert = forge.pki.certificateToPem(cert);
  const pemKey = forge.pki.privateKeyToPem(keys.privateKey);
  fs.writeFileSync(CERT_PATH, pemCert, { mode: 0o600 });
  fs.writeFileSync(KEY_PATH, pemKey, { mode: 0o600 });
  cachedCerts = { cert: pemCert, key: pemKey };
  return cachedCerts;
}

function loadPairedHosts() {
  try {
    if (fs.existsSync(PAIRED_HOSTS_PATH)) {
      return JSON.parse(fs.readFileSync(PAIRED_HOSTS_PATH, 'utf8')) || {};
    }
  } catch {}
  return {};
}

function markHostPaired(hostIp, serverName = '') {
  const map = loadPairedHosts();
  map[hostIp] = {
    pairedAt: new Date().toISOString(),
    serverName: serverName || map[hostIp]?.serverName || 'Google TV'
  };
  fs.mkdirSync(ATV_DATA_DIR, { recursive: true });
  fs.writeFileSync(PAIRED_HOSTS_PATH, JSON.stringify(map, null, 2), 'utf8');
}

function isPaired(rawHost = '') {
  if (!fs.existsSync(CERT_PATH) || !fs.existsSync(KEY_PATH)) return false;
  const hostIp = extractHostIp(rawHost);
  const map = loadPairedHosts();
  if (!hostIp) return Object.keys(map).length > 0;
  return Boolean(map[hostIp]);
}

function encodePairing(payload) {
  const err = PairingMessage.verify(payload);
  if (err) throw new Error(err);
  return Buffer.from(PairingMessage.encodeDelimited(PairingMessage.create(payload)).finish());
}

function encodeRemote(payload) {
  const err = RemoteMessage.verify(payload);
  if (err) throw new Error(err);
  return Buffer.from(RemoteMessage.encodeDelimited(RemoteMessage.create(payload)).finish());
}

function cancelActivePairing() {
  if (!activePairing) return;
  try { clearTimeout(activePairing.timer); } catch {}
  try { activePairing.socket.destroy(); } catch {}
  activePairing = null;
}

/**
 * Step 1 of Android TV Remote v2 pairing (port 6467).
 * Causes the 6-character hex pairing code to appear on the Google TV screen.
 */
async function startPairing(rawHost, port = PAIRING_PORT) {
  const hostIp = extractHostIp(rawHost);
  if (!hostIp) {
    return { ok: false, error: 'Enter your Google TV Streamer IP address first (e.g. 192.168.1.75).' };
  }

  cancelActivePairing();
  closeSession(hostIp);

  const certs = loadOrCreateCerts();

  return new Promise((resolve) => {
    let settled = false;
    let recvBuf = Buffer.alloc(0);
    let serverName = '';

    const finishInit = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const socket = tls.connect({
      host: hostIp,
      port,
      key: certs.key,
      cert: certs.cert,
      rejectUnauthorized: false
    });

    const connectTimer = setTimeout(() => {
      try { socket.destroy(); } catch {}
      finishInit({
        ok: false,
        error: `Timed out connecting to ${hostIp}:${port}. Make sure the Google TV Streamer is awake on the same LAN.`
      });
    }, 8000);

    socket.once('secureConnect', () => {
      socket.write(encodePairing({
        protocolVersion: 2,
        status: PairingStatus.STATUS_OK,
        pairingRequest: {
          serviceName: SERVICE_NAME,
          clientName: CLIENT_NAME
        }
      }));
    });

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      const { frames, remaining } = extractDelimitedFrames(recvBuf);
      recvBuf = remaining;

      for (const frame of frames) {
        let msg;
        try {
          msg = PairingMessage.decodeDelimited(frame);
        } catch (err) {
          continue;
        }

        if (msg.status && msg.status !== PairingStatus.STATUS_OK) {
          clearTimeout(connectTimer);
          const statusName = Object.keys(PairingStatus).find(k => PairingStatus[k] === msg.status) || String(msg.status);
          if (activePairing && activePairing.socket === socket && activePairing.onSecretResult) {
            const cb = activePairing.onSecretResult;
            activePairing.onSecretResult = null;
            cb({ ok: false, error: `Pairing rejected by TV (${statusName}).` });
          }
          cancelActivePairing();
          finishInit({ ok: false, error: `Pairing rejected by TV (${statusName}).` });
          return;
        }

        if (msg.pairingRequestAck) {
          serverName = msg.pairingRequestAck.serverName || serverName;
          socket.write(encodePairing({
            protocolVersion: 2,
            status: PairingStatus.STATUS_OK,
            pairingOption: {
              preferredRole: RoleType.ROLE_TYPE_INPUT,
              inputEncodings: [{
                type: EncodingType.ENCODING_TYPE_HEXADECIMAL,
                symbolLength: 6
              }]
            }
          }));
        } else if (msg.pairingOption) {
          socket.write(encodePairing({
            protocolVersion: 2,
            status: PairingStatus.STATUS_OK,
            pairingConfiguration: {
              clientRole: RoleType.ROLE_TYPE_INPUT,
              encoding: {
                type: EncodingType.ENCODING_TYPE_HEXADECIMAL,
                symbolLength: 6
              }
            }
          }));
        } else if (msg.pairingConfigurationAck) {
          clearTimeout(connectTimer);
          // TV is now displaying the 6-character hex code on screen! Keep socket open for up to 120s.
          const idleTimer = setTimeout(() => {
            if (activePairing && activePairing.socket === socket) {
              cancelActivePairing();
            }
          }, 120000);
          idleTimer.unref();

          activePairing = {
            hostIp,
            socket,
            serverName,
            timer: idleTimer,
            onSecretResult: null
          };

          finishInit({
            ok: true,
            awaitingCode: true,
            hostIp,
            serverName: serverName || 'Google TV',
            message: 'A 6-character pairing code is now on your Google TV screen (Channel 0). Enter it below and click Confirm Code.'
          });
        } else if (msg.pairingSecretAck) {
          markHostPaired(hostIp, serverName);
          const cb = activePairing?.onSecretResult;
          if (activePairing) activePairing.onSecretResult = null;
          cancelActivePairing();
          if (cb) cb({ ok: true, hostIp, serverName: serverName || 'Google TV' });
        }
      }
    });

    socket.on('error', (err) => {
      clearTimeout(connectTimer);
      const msg = err.code === 'ECONNREFUSED'
        ? `Port ${port} refused on ${hostIp}. Ensure the Google TV Streamer is awake and Android TV Remote Service is enabled.`
        : err.message;
      if (activePairing && activePairing.socket === socket) {
        const cb = activePairing.onSecretResult;
        activePairing.onSecretResult = null;
        cancelActivePairing();
        if (cb) cb({ ok: false, error: msg });
      }
      finishInit({ ok: false, error: msg });
    });

    socket.on('close', () => {
      clearTimeout(connectTimer);
      if (activePairing && activePairing.socket === socket) {
        const cb = activePairing.onSecretResult;
        activePairing.onSecretResult = null;
        cancelActivePairing();
        if (cb) cb({ ok: false, error: 'Pairing connection closed by TV (code expired or cancelled). Click Pair TV Remote to try again.' });
      }
      finishInit({ ok: false, error: 'Pairing connection closed unexpectedly by TV.' });
    });
  });
}

function computePairingSecretHash(clientCert, serverCert, cleanCode) {
  const hash = crypto.createHash('sha256');
  hash.update(hexToBuf(clientCert.modulus));
  hash.update(hexToBuf(clientCert.exponent));
  hash.update(hexToBuf(serverCert.modulus));
  hash.update(hexToBuf(serverCert.exponent));
  hash.update(hexToBuf(cleanCode.slice(2)));
  return hash.digest();
}

/**
 * Step 2 of Android TV Remote v2 pairing: confirm the 6-character hex code shown on TV.
 */
async function confirmPairing(code) {
  const cleanCode = String(code || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(cleanCode)) {
    return { ok: false, error: 'Enter the exact 6-character hex code shown on your Google TV (0–9, A–F).' };
  }
  if (!activePairing || !activePairing.socket || activePairing.socket.destroyed) {
    return { ok: false, error: 'No active pairing session — click "1. Show Code on TV" first.' };
  }

  const { socket, hostIp } = activePairing;
  const clientCert = socket.getCertificate();
  const serverCert = socket.getPeerCertificate();
  if (!clientCert?.modulus || !serverCert?.modulus) {
    cancelActivePairing();
    return { ok: false, error: 'Missing TLS certificate parameters on pairing socket. Start pairing again.' };
  }

  const codeBytes = Buffer.from(cleanCode, 'hex');
  const digest = computePairingSecretHash(clientCert, serverCert, cleanCode);

  if (digest[0] !== codeBytes[0]) {
    cancelActivePairing();
    return {
      ok: false,
      error: 'Code did not match (check 0 vs O / B vs 8). Click "1. Show Code on TV" to generate a fresh code.'
    };
  }

  const pairAck = await new Promise((resolve) => {
    const ackTimer = setTimeout(() => {
      if (activePairing && activePairing.socket === socket) {
        activePairing.onSecretResult = null;
      }
      cancelActivePairing();
      resolve({ ok: false, error: 'Timed out waiting for TV pairing confirmation.' });
    }, 8000);

    activePairing.onSecretResult = (result) => {
      clearTimeout(ackTimer);
      resolve(result);
    };

    try {
      socket.write(encodePairing({
        protocolVersion: 2,
        status: PairingStatus.STATUS_OK,
        pairingSecret: {
          secret: digest
        }
      }));
    } catch (err) {
      clearTimeout(ackTimer);
      cancelActivePairing();
      resolve({ ok: false, error: err.message });
    }
  });

  if (!pairAck.ok) return pairAck;

  // Give the TV a brief beat to save the new client cert, then warm up the port 6466 control link
  await new Promise(r => setTimeout(r, 600));
  try {
    await ensureRemoteSession(hostIp);
  } catch {}

  return {
    ok: true,
    hostIp,
    target: `${hostIp}:${REMOTE_PORT}`,
    serverName: pairAck.serverName || 'Google TV',
    message: `Paired permanently with ${pairAck.serverName || hostIp} over Android TV Remote v2 (port ${REMOTE_PORT})!`
  };
}

function closeSession(rawHost) {
  const hostIp = extractHostIp(rawHost);
  const sess = remoteSessions.get(hostIp);
  if (!sess) return;
  sess.closedByUs = true;
  if (sess.idleTimer) clearTimeout(sess.idleTimer);
  try { sess.socket?.destroy(); } catch {}
  remoteSessions.delete(hostIp);
}

function closeAllSessions() {
  cancelActivePairing();
  for (const hostIp of [...remoteSessions.keys()]) {
    closeSession(hostIp);
  }
}

async function ensureRemoteSession(rawHost, port = REMOTE_PORT) {
  const hostIp = extractHostIp(rawHost);
  if (!hostIp) {
    throw new Error('Google TV Streamer IP address is required (e.g. 192.168.1.75).');
  }
  if (!fs.existsSync(CERT_PATH) || !fs.existsSync(KEY_PATH)) {
    throw new Error('Android TV Remote is not paired yet — click "1. Show Code on TV" in Tuners & Lab to pair once.');
  }

  const existing = remoteSessions.get(hostIp);
  if (existing && existing.ready && existing.socket && !existing.socket.destroyed) {
    existing.touch();
    return existing;
  }
  if (existing && existing.connectingPromise) {
    return existing.connectingPromise;
  }

  const certs = loadOrCreateCerts();
  const sess = {
    hostIp,
    port,
    socket: null,
    ready: false,
    powered: true,
    currentApp: '',
    volume: null,
    model: loadPairedHosts()[hostIp]?.serverName || 'Google TV',
    closedByUs: false,
    idleTimer: null,
    connectingPromise: null,
    touch() {
      if (this.idleTimer) clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => {
        if (remoteSessions.get(hostIp) === this) {
          closeSession(hostIp);
        }
      }, 10 * 60 * 1000);
      this.idleTimer.unref();
    }
  };

  sess.connectingPromise = new Promise((resolve, reject) => {
    let settled = false;
    let recvBuf = Buffer.alloc(0);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      sess.connectingPromise = null;
      if (remoteSessions.get(hostIp) === sess) remoteSessions.delete(hostIp);
      try { sess.socket?.destroy(); } catch {}
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      sess.ready = true;
      sess.connectingPromise = null;
      sess.touch();
      resolve(sess);
    };

    const socket = tls.connect({
      host: hostIp,
      port,
      key: certs.key,
      cert: certs.cert,
      rejectUnauthorized: false
    });
    sess.socket = socket;

    const timer = setTimeout(() => {
      fail(new Error(`Timed out connecting to Android TV Remote at ${hostIp}:${port}.`));
    }, 7000);

    // TV sends remotePingRequest every ~5s; 20s without data means link dropped (e.g., Streamer rebooted)
    socket.setTimeout(20000);
    socket.on('timeout', () => {
      try { socket.destroy(); } catch {}
    });

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      const { frames, remaining } = extractDelimitedFrames(recvBuf);
      recvBuf = remaining;

      for (const frame of frames) {
        let msg;
        try {
          msg = RemoteMessage.decodeDelimited(frame);
        } catch {
          continue;
        }

        if (msg.remoteConfigure) {
          if (msg.remoteConfigure.deviceInfo?.model) {
            sess.model = msg.remoteConfigure.deviceInfo.model;
          }
          socket.write(encodeRemote({
            remoteConfigure: {
              code1: 622,
              deviceInfo: {
                model: CLIENT_NAME,
                vendor: CLIENT_NAME,
                unknown1: 1,
                unknown2: '1',
                packageName: 'com.fieldcast.remote',
                appVersion: '1.6.0'
              }
            }
          }));
          clearTimeout(timer);
          succeed();
        } else if (msg.remoteSetActive) {
          socket.write(encodeRemote({
            remoteSetActive: { active: 622 }
          }));
        } else if (msg.remotePingRequest) {
          socket.write(encodeRemote({
            remotePingResponse: { val1: msg.remotePingRequest.val1 }
          }));
        } else if (msg.remoteImeKeyInject?.appInfo?.appPackage) {
          sess.currentApp = msg.remoteImeKeyInject.appInfo.appPackage;
        } else if (msg.remoteStart) {
          sess.powered = Boolean(msg.remoteStart.started);
        } else if (msg.remoteSetVolumeLevel) {
          sess.volume = {
            level: msg.remoteSetVolumeLevel.volumeLevel,
            max: msg.remoteSetVolumeLevel.volumeMax,
            muted: Boolean(msg.remoteSetVolumeLevel.volumeMuted)
          };
        }
      }
    });

    socket.on('error', (err) => {
      clearTimeout(timer);
      if (err.code === 'ECONNRESET' || /alert|certificate|handshake|bad cert/i.test(err.message || '')) {
        fail(new Error(`Google TV at ${hostIp} rejected the remote certificate (not paired). Click "1. Show Code on TV" to pair once.`));
      } else if (err.code === 'ECONNREFUSED') {
        fail(new Error(`Android TV Remote port ${port} refused on ${hostIp}. Ensure the Streamer is powered on.`));
      } else {
        fail(new Error(`Android TV Remote error (${hostIp}): ${err.message}`));
      }
    });

    socket.on('close', () => {
      clearTimeout(timer);
      if (sess.idleTimer) clearTimeout(sess.idleTimer);
      sess.ready = false;
      if (remoteSessions.get(hostIp) === sess) {
        remoteSessions.delete(hostIp);
      }
      if (!settled) {
        fail(new Error(`Google TV at ${hostIp} closed the remote connection (likely unpaired — click "1. Show Code on TV" to pair once).`));
      }
    });
  });

  remoteSessions.set(hostIp, sess);
  return sess.connectingPromise;
}

async function testConnection(rawHost) {
  const hostIp = extractHostIp(rawHost);
  if (!hostIp) {
    return { ok: false, error: 'Enter your Google TV Streamer IP address (e.g. 192.168.1.75).' };
  }
  try {
    const sess = await ensureRemoteSession(hostIp);
    // Give TV 120ms to deliver initial remoteImeKeyInject / current_app packet if fresh
    if (!sess.currentApp) {
      await new Promise(r => setTimeout(r, 120));
    }
    markHostPaired(hostIp, sess.model);
    return {
      ok: true,
      mode: 'atv',
      target: `${hostIp}:${REMOTE_PORT}`,
      model: sess.model || 'Google TV',
      currentApp: sess.currentApp || '',
      powered: sess.powered
    };
  } catch (err) {
    return { ok: false, mode: 'atv', error: err.message };
  }
}

async function sendKey(rawHost, keyName) {
  const keyCode = KEYCODE_MAP[String(keyName || '').toLowerCase()];
  if (!keyCode) {
    throw new Error(`Unsupported TV Remote key '${keyName}'.`);
  }
  const sess = await ensureRemoteSession(rawHost);
  sess.socket.write(encodeRemote({
    remoteKeyInject: {
      keyCode,
      direction: RemoteDirection.SHORT
    }
  }));
  sess.touch();
  return { ok: true, mode: 'atv', target: `${sess.hostIp}:${REMOTE_PORT}`, key: keyName };
}

async function sendText(rawHost, rawText) {
  const clean = String(rawText || '').trim().slice(0, 80);
  if (!clean) {
    throw new Error('Text cannot be empty.');
  }
  const sess = await ensureRemoteSession(rawHost);
  for (const ch of clean) {
    let keyCode = null;
    const upper = ch.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') {
      keyCode = RemoteKeyCode[`KEYCODE_${upper}`];
    } else if (upper >= '0' && upper <= '9') {
      keyCode = RemoteKeyCode[`KEYCODE_${upper}`];
    } else if (CHAR_KEYCODE_MAP[ch]) {
      keyCode = CHAR_KEYCODE_MAP[ch];
    }
    if (keyCode) {
      sess.socket.write(encodeRemote({
        remoteKeyInject: {
          keyCode,
          direction: RemoteDirection.SHORT
        }
      }));
      await new Promise(r => setTimeout(r, 25));
    }
  }
  sess.touch();
  return { ok: true, mode: 'atv', target: `${sess.hostIp}:${REMOTE_PORT}`, sent: clean };
}

async function launchApp(rawHost, appId, customUrl = '') {
  const sess = await ensureRemoteSession(rawHost);
  const safeUrl = String(customUrl || '').trim();
  const app = APP_LINKS[String(appId || '').toLowerCase()];

  let appLink = '';
  let deepLinked = false;
  if (safeUrl) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(safeUrl) || /[\s"'`\\;$|<>]/.test(safeUrl)) {
      throw new Error('Invalid deep-link URL.');
    }
    appLink = safeUrl;
    deepLinked = true;
  } else if (app) {
    appLink = app.url;
  } else {
    throw new Error(`Unknown Google TV app '${appId}'.`);
  }

  sess.socket.write(encodeRemote({
    remoteAppLinkLaunchRequest: {
      appLink
    }
  }));
  sess.touch();

  return {
    ok: true,
    mode: 'atv',
    target: `${sess.hostIp}:${REMOTE_PORT}`,
    deepLinked,
    appId: app?.id || appId || '',
    appName: app?.name || 'Deep Link',
    launched: appLink
  };
}

module.exports = {
  PAIRING_PORT,
  REMOTE_PORT,
  extractHostIp,
  isPaired,
  loadOrCreateCerts,
  computePairingSecretHash,
  extractDelimitedFrames,
  startPairing,
  confirmPairing,
  cancelActivePairing,
  testConnection,
  sendKey,
  sendText,
  launchApp,
  closeSession,
  closeAllSessions
};
