/**
 * FieldCast TV Displays Hub
 * Manages connected Google TV / Android TV display clients in real time via SSE,
 * persists known display names/settings, and routes remote commands from any
 * FieldCast Web UI or Chromebook APK to individual TV displays.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'tv-displays.json');

const VALID_LAYOUTS = new Set(['stage', 'wall', 'split', 'multiview']);
const VALID_SPORTS = new Set(['nfl', 'ncaaf', 'mlb', 'ncaam', 'ncaaw', 'nba', 'nhl', 'mls', 'epl']);

// Map<displayId, { id, name, online, lastSeen, connectedAt, state, clients: Set<res> }>
const displays = new Map();
// Set<res> for Web UI / Chromebook APK controllers watching TV display status
const controllerClients = new Set();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function defaultState() {
  return {
    sport: 'nfl',
    gameId: null,
    gameLabel: '',
    mode: 'live',
    layout: 'stage',
    syncDelaySec: 0,
    autoCycle: {
      enabled: false,
      intervalSec: 30,
      favoritesOnly: false
    },
    multiViewCount: 2,
    activeAudioSlot: 0,
    muted: false,
    videoSlots: [null, null, null, null]
  };
}

function loadSavedDisplays() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || !item.id) continue;
      displays.set(String(item.id), {
        id: String(item.id),
        name: String(item.name || 'FieldCast TV').slice(0, 60),
        online: false,
        lastSeen: item.lastSeen || null,
        connectedAt: null,
        userAgent: item.userAgent || '',
        state: mergeState(defaultState(), item.state || {}),
        clients: new Set()
      });
    }
  } catch (err) {
    console.warn('[TvDisplays] Failed to load saved displays:', err.message);
  }
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      ensureDataDir();
      const list = [...displays.values()].map(d => ({
        id: d.id,
        name: d.name,
        lastSeen: d.lastSeen,
        userAgent: d.userAgent,
        state: d.state
      }));
      fs.writeFileSync(STORE_PATH, JSON.stringify(list, null, 2), 'utf8');
    } catch (err) {
      console.warn('[TvDisplays] Failed to save displays:', err.message);
    }
  }, 400);
  saveTimer.unref();
}

function sanitizeSlot(slot) {
  if (!slot || typeof slot !== 'object') return null;
  const source = String(slot.source || '').trim();
  const channelId = slot.channelId != null ? String(slot.channelId) : '';
  const streamUrl = slot.streamUrl != null ? String(slot.streamUrl) : '';
  if (!source && !streamUrl) return null;
  return {
    source: source || 'direct',
    channelId,
    streamUrl,
    name: String(slot.name || slot.label || 'Live Stream').slice(0, 80),
    number: slot.number != null ? String(slot.number).slice(0, 16) : '',
    mediaType: slot.mediaType === 'audio' ? 'audio' : 'video',
    mode: slot.mode === 'audio' ? 'audio' : 'video'
  };
}

function mergeState(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  const next = {
    ...base,
    autoCycle: { ...(base.autoCycle || { enabled: false, intervalSec: 30, favoritesOnly: false }) },
    videoSlots: Array.isArray(base.videoSlots) ? [...base.videoSlots] : [null, null, null, null]
  };

  if (typeof patch.sport === 'string' && VALID_SPORTS.has(patch.sport)) {
    next.sport = patch.sport;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'gameId')) {
    next.gameId = patch.gameId ? String(patch.gameId) : null;
  }
  if (typeof patch.gameLabel === 'string') {
    next.gameLabel = patch.gameLabel.slice(0, 100);
  }
  if (patch.mode === 'live' || patch.mode === 'demo') {
    next.mode = patch.mode;
  }
  if (typeof patch.layout === 'string' && VALID_LAYOUTS.has(patch.layout)) {
    next.layout = patch.layout;
  }
  if (patch.syncDelaySec !== undefined && Number.isFinite(Number(patch.syncDelaySec))) {
    next.syncDelaySec = Math.max(0, Math.min(45, Math.round(Number(patch.syncDelaySec))));
  }
  if (patch.autoCycle && typeof patch.autoCycle === 'object') {
    if (typeof patch.autoCycle.enabled === 'boolean') next.autoCycle.enabled = patch.autoCycle.enabled;
    if (Number.isFinite(Number(patch.autoCycle.intervalSec))) {
      next.autoCycle.intervalSec = Math.max(10, Math.min(300, Math.round(Number(patch.autoCycle.intervalSec))));
    }
    if (typeof patch.autoCycle.favoritesOnly === 'boolean') {
      next.autoCycle.favoritesOnly = patch.autoCycle.favoritesOnly;
    }
  }
  if (patch.multiViewCount === 2 || patch.multiViewCount === 4) {
    next.multiViewCount = patch.multiViewCount;
  }
  if (patch.activeAudioSlot !== undefined && Number.isFinite(Number(patch.activeAudioSlot))) {
    next.activeAudioSlot = Math.max(0, Math.min(3, Math.round(Number(patch.activeAudioSlot))));
  }
  if (typeof patch.muted === 'boolean') {
    next.muted = patch.muted;
  }
  if (Array.isArray(patch.videoSlots)) {
    next.videoSlots = [0, 1, 2, 3].map(i => sanitizeSlot(patch.videoSlots[i]));
  }
  return next;
}

function serializeDisplay(d) {
  return {
    id: d.id,
    name: d.name,
    online: d.clients.size > 0,
    connections: d.clients.size,
    lastSeen: d.lastSeen,
    connectedAt: d.connectedAt,
    state: d.state
  };
}

function listDisplays() {
  return [...displays.values()]
    .map(serializeDisplay)
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return String(b.lastSeen || '').localeCompare(String(a.lastSeen || ''));
    });
}

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {}
}

function broadcastDisplaysToControllers() {
  const payload = { displays: listDisplays(), timestamp: new Date().toISOString() };
  for (const res of controllerClients) {
    sendSse(res, 'displays', payload);
  }
}

function getOrCreateDisplay(id, name, userAgent = '') {
  const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanId) return null;
  let d = displays.get(cleanId);
  if (!d) {
    d = {
      id: cleanId,
      name: String(name || 'FieldCast TV').trim().slice(0, 60) || 'FieldCast TV',
      online: false,
      lastSeen: new Date().toISOString(),
      connectedAt: null,
      userAgent,
      state: defaultState(),
      clients: new Set()
    };
    displays.set(cleanId, d);
    scheduleSave();
  } else if (name && String(name).trim() && d.name === 'FieldCast TV') {
    d.name = String(name).trim().slice(0, 60);
    scheduleSave();
  }
  if (userAgent) d.userAgent = userAgent;
  return d;
}

function handleDisplaySse(req, res) {
  const displayId = String(req.query.displayId || '').trim();
  const displayName = String(req.query.name || '').trim();
  const d = getOrCreateDisplay(displayId, displayName, req.headers['user-agent'] || '');
  if (!d) {
    return res.status(400).json({ error: 'displayId query parameter is required.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  d.clients.add(res);
  d.online = true;
  d.connectedAt = new Date().toISOString();
  d.lastSeen = d.connectedAt;
  scheduleSave();

  sendSse(res, 'init', {
    id: d.id,
    name: d.name,
    state: d.state,
    serverTime: new Date().toISOString()
  });

  broadcastDisplaysToControllers();

  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
      d.lastSeen = new Date().toISOString();
    } catch {}
  }, 20000);
  ping.unref();

  req.on('close', () => {
    clearInterval(ping);
    d.clients.delete(res);
    d.online = d.clients.size > 0;
    d.lastSeen = new Date().toISOString();
    scheduleSave();
    broadcastDisplaysToControllers();
  });
}

function handleControllerSse(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  controllerClients.add(res);
  sendSse(res, 'displays', { displays: listDisplays(), timestamp: new Date().toISOString() });

  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {}
  }, 20000);
  ping.unref();

  req.on('close', () => {
    clearInterval(ping);
    controllerClients.delete(res);
  });
}

function updateDisplayState(id, body = {}) {
  const d = getOrCreateDisplay(id, body.name);
  if (!d) return null;
  if (typeof body.name === 'string' && body.name.trim()) {
    d.name = body.name.trim().slice(0, 60);
  }
  if (body.state && typeof body.state === 'object') {
    d.state = mergeState(d.state, body.state);
  }
  d.lastSeen = new Date().toISOString();
  scheduleSave();
  broadcastDisplaysToControllers();
  return serializeDisplay(d);
}

function sendCommand(id, command = {}) {
  const d = displays.get(String(id));
  if (!d) {
    return { ok: false, error: 'TV display not found.' };
  }

  const type = String(command.type || '').trim();
  const payload = command.payload && typeof command.payload === 'object' ? command.payload : command;
  const sender = String(command.sender || 'Web UI').slice(0, 40);

  // Optimistically apply state changes on the server so offline/reconnecting TVs pick them up too
  if (type === 'rename' && typeof payload.name === 'string' && payload.name.trim()) {
    d.name = payload.name.trim().slice(0, 60);
  } else if (type === 'setGame') {
    d.state = mergeState(d.state, {
      sport: payload.sport || d.state.sport,
      gameId: payload.gameId ?? null,
      gameLabel: payload.gameLabel || '',
      mode: payload.mode || d.state.mode,
      layout: payload.layout || (d.state.layout === 'wall' ? 'stage' : d.state.layout)
    });
  } else if (type === 'setSport') {
    d.state = mergeState(d.state, { sport: payload.sport, gameId: null, gameLabel: '' });
  } else if (type === 'setLayout') {
    const patch = { layout: payload.layout };
    if (payload.multiViewCount === 2 || payload.multiViewCount === 4) {
      patch.multiViewCount = payload.multiViewCount;
    }
    d.state = mergeState(d.state, patch);
  } else if (type === 'setDelay') {
    d.state = mergeState(d.state, { syncDelaySec: payload.syncDelaySec });
  } else if (type === 'setFeedMode') {
    d.state = mergeState(d.state, { mode: payload.mode });
  } else if (type === 'setAutoCycle') {
    d.state = mergeState(d.state, { autoCycle: payload.autoCycle || payload });
  } else if (type === 'tuneSlot') {
    const idx = Math.max(0, Math.min(3, Number(payload.slotIndex ?? 0)));
    const nextSlots = [...(d.state.videoSlots || [null, null, null, null])];
    nextSlots[idx] = sanitizeSlot(payload.channel || payload);
    const patch = { videoSlots: nextSlots };
    if (payload.switchLayout && VALID_LAYOUTS.has(payload.switchLayout)) {
      patch.layout = payload.switchLayout;
    }
    if (payload.multiViewCount === 2 || payload.multiViewCount === 4) {
      patch.multiViewCount = payload.multiViewCount;
    }
    if (payload.makeAudioActive) {
      patch.activeAudioSlot = idx;
      patch.muted = false;
    }
    d.state = mergeState(d.state, patch);
  } else if (type === 'clearSlot') {
    const idx = Math.max(0, Math.min(3, Number(payload.slotIndex ?? 0)));
    const nextSlots = [...(d.state.videoSlots || [null, null, null, null])];
    nextSlots[idx] = null;
    d.state = mergeState(d.state, { videoSlots: nextSlots });
  } else if (type === 'setAudioSlot') {
    d.state = mergeState(d.state, {
      activeAudioSlot: payload.slotIndex ?? 0,
      muted: Boolean(payload.muted)
    });
  } else if (type === 'setMuted') {
    d.state = mergeState(d.state, { muted: Boolean(payload.muted) });
  } else if (type === 'setMultiViewCount') {
    d.state = mergeState(d.state, {
      layout: 'multiview',
      multiViewCount: payload.multiViewCount === 4 ? 4 : 2
    });
  }

  scheduleSave();

  const envelope = {
    type,
    payload,
    sender,
    name: d.name,
    state: d.state,
    timestamp: new Date().toISOString()
  };

  for (const res of d.clients) {
    sendSse(res, 'command', envelope);
  }
  broadcastDisplaysToControllers();

  return {
    ok: true,
    delivered: d.clients.size > 0,
    display: serializeDisplay(d)
  };
}

function removeDisplay(id) {
  const d = displays.get(String(id));
  if (!d) return false;
  for (const res of d.clients) {
    try { res.end(); } catch {}
  }
  displays.delete(String(id));
  scheduleSave();
  broadcastDisplaysToControllers();
  return true;
}

loadSavedDisplays();

module.exports = {
  listDisplays,
  handleDisplaySse,
  handleControllerSse,
  updateDisplayState,
  sendCommand,
  removeDisplay
};
