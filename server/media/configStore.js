const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

function parseEnvPresets(raw) {
  if (!raw) return [];
  return raw.split(',').map((entry, idx) => {
    const [name, url, mediaType] = entry.split('|').map(s => (s || '').trim());
    if (!url) return null;
    return {
      id: `env-preset-${idx}`,
      name: name || `Stream ${idx + 1}`,
      url,
      mediaType: mediaType === 'audio' ? 'audio' : 'video'
    };
  }).filter(Boolean);
}

function defaultConfig() {
  return {
    jellyfin: {
      url: (process.env.JELLYFIN_URL || '').replace(/\/+$/, ''),
      apiKey: process.env.JELLYFIN_API_KEY || '',
      userId: process.env.JELLYFIN_USER_ID || ''
    },
    plex: {
      url: (process.env.PLEX_URL || '').replace(/\/+$/, ''),
      token: process.env.PLEX_TOKEN || ''
    },
    hdhomerun: {
      url: (process.env.HDHOMERUN_URL || '').replace(/\/+$/, '')
    },
    m3u: {
      url: process.env.M3U_URL || ''
    },
    presets: parseEnvPresets(process.env.LOCAL_PRESETS),
    networkBindings: {}, // e.g. { "CBS": { source: "jellyfin", channelId: "...", name: "CBS 4.1" } }
    streamingFallback: 'smart', // 'smart' | 'yttv' | 'network' | 'gtv' | 'off'
    googleTv: {
      host: (process.env.GOOGLE_TV_HOST || '').trim(),
      mode: 'atv', // 'atv' (Android TV Remote v2 port 6466) | 'adb' (ADB Wireless Debugging)
      captureChannel: null, // e.g. { source: "plex", channelId: "1::0", number: "0", name: "Channel 0" }
      deepLinks: {}, // e.g. { "ESPN": "https://tv.youtube.com/watch/..." }
      keepTcpip5555: false
    },
    favorites: {
      nfl: [],
      ncaaf: [],
      mlb: [],
      ncaam: [],
      ncaaw: [],
      nba: [],
      nhl: [],
      mls: [],
      epl: []
    },
    preferences: {
      defaultSport: 'nfl'
    }
  };
}

function loadConfig() {
  const base = defaultConfig();
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const file = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return {
        jellyfin: { ...base.jellyfin, ...(file.jellyfin || {}) },
        plex: { ...base.plex, ...(file.plex || {}) },
        hdhomerun: { ...base.hdhomerun, ...(file.hdhomerun || {}) },
        m3u: { ...base.m3u, ...(file.m3u || {}) },
        presets: Array.isArray(file.presets) ? file.presets : base.presets,
        networkBindings: { ...base.networkBindings, ...(file.networkBindings || {}) },
        streamingFallback: file.streamingFallback || base.streamingFallback,
        googleTv: {
          ...base.googleTv,
          ...(file.googleTv || {}),
          deepLinks: { ...base.googleTv.deepLinks, ...(file.googleTv?.deepLinks || {}) }
        },
        favorites: { ...base.favorites, ...(file.favorites || {}) },
        preferences: { ...base.preferences, ...(file.preferences || {}) }
      };
    }
  } catch (err) {
    console.warn('[ConfigStore] Failed reading config.json, using defaults:', err.message);
  }
  return base;
}

function saveConfig(partial) {
  const current = loadConfig();
  const allowedFallbacks = new Set(['smart', 'yttv', 'network', 'gtv', 'off']);
  const nextFallback = allowedFallbacks.has(partial.streamingFallback)
    ? partial.streamingFallback
    : (current.streamingFallback || 'smart');

  const mergedDeepLinks = partial.googleTv && partial.googleTv.deepLinks && typeof partial.googleTv.deepLinks === 'object'
    ? { ...(current.googleTv?.deepLinks || {}), ...partial.googleTv.deepLinks }
    : { ...(current.googleTv?.deepLinks || {}) };
  for (const [k, v] of Object.entries(mergedDeepLinks)) {
    const clean = String(v || '').trim();
    if (!clean) delete mergedDeepLinks[k];
    else mergedDeepLinks[k] = clean;
  }

  const allowedGtvModes = new Set(['atv', 'adb']);
  const nextGtvMode = allowedGtvModes.has(partial.googleTv?.mode)
    ? partial.googleTv.mode
    : (allowedGtvModes.has(current.googleTv?.mode) ? current.googleTv.mode : 'atv');

  const nextGoogleTv = {
    host: (partial.googleTv?.host ?? current.googleTv?.host ?? '').trim(),
    mode: nextGtvMode,
    captureChannel: partial.googleTv && Object.prototype.hasOwnProperty.call(partial.googleTv, 'captureChannel')
      ? (partial.googleTv.captureChannel && partial.googleTv.captureChannel.channelId
          ? partial.googleTv.captureChannel
          : null)
      : (current.googleTv?.captureChannel || null),
    deepLinks: mergedDeepLinks,
    keepTcpip5555: partial.googleTv && Object.prototype.hasOwnProperty.call(partial.googleTv, 'keepTcpip5555')
      ? Boolean(partial.googleTv.keepTcpip5555)
      : Boolean(current.googleTv?.keepTcpip5555)
  };

  const next = {
    jellyfin: {
      url: (partial.jellyfin?.url ?? current.jellyfin.url)
        .trim()
        .replace(/#.*$/, '')
        .replace(/\/web(\/index\.html)?\/?$/i, '')
        .replace(/\/+$/, ''),
      apiKey: partial.jellyfin?.apiKey === '***SET***'
        ? current.jellyfin.apiKey
        : (partial.jellyfin?.apiKey ?? current.jellyfin.apiKey).trim(),
      userId: (partial.jellyfin?.userId ?? current.jellyfin.userId).trim()
    },
    plex: {
      url: (partial.plex?.url ?? current.plex.url).trim().replace(/\/+$/, ''),
      token: partial.plex?.token === '***SET***'
        ? current.plex.token
        : (partial.plex?.token ?? current.plex.token).trim()
    },
    hdhomerun: {
      url: (partial.hdhomerun?.url ?? current.hdhomerun.url).trim().replace(/\/+$/, '')
    },
    m3u: {
      url: (partial.m3u?.url ?? current.m3u.url).trim()
    },
    presets: Array.isArray(partial.presets) ? partial.presets : current.presets,
    networkBindings: (() => {
      const merged = partial.networkBindings
        ? { ...current.networkBindings, ...partial.networkBindings }
        : { ...current.networkBindings };
      for (const [k, v] of Object.entries(merged)) {
        if (!v || !v.channelId) delete merged[k];
      }
      return merged;
    })(),
    streamingFallback: nextFallback,
    googleTv: nextGoogleTv,
    favorites: partial.favorites
      ? { ...current.favorites, ...partial.favorites }
      : current.favorites,
    preferences: partial.preferences
      ? { ...current.preferences, ...partial.preferences }
      : current.preferences
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function getSafeConfigForClient() {
  const cfg = loadConfig();
  return {
    jellyfin: {
      url: cfg.jellyfin.url,
      hasApiKey: Boolean(cfg.jellyfin.apiKey),
      apiKey: cfg.jellyfin.apiKey ? '***SET***' : '',
      userId: cfg.jellyfin.userId
    },
    plex: {
      url: cfg.plex.url,
      hasToken: Boolean(cfg.plex.token),
      token: cfg.plex.token ? '***SET***' : ''
    },
    hdhomerun: {
      url: cfg.hdhomerun.url
    },
    m3u: {
      url: cfg.m3u.url
    },
    presets: cfg.presets,
    networkBindings: cfg.networkBindings,
    streamingFallback: cfg.streamingFallback || 'smart',
    googleTv: cfg.googleTv || { host: '', captureChannel: null }
  };
}

function getPreferences() {
  const cfg = loadConfig();
  return {
    favorites: cfg.favorites,
    preferences: cfg.preferences
  };
}

function savePreferences(partial) {
  const saved = saveConfig({
    favorites: partial.favorites,
    preferences: partial.preferences
  });
  return {
    favorites: saved.favorites,
    preferences: saved.preferences
  };
}

module.exports = {
  loadConfig,
  saveConfig,
  getSafeConfigForClient,
  getPreferences,
  savePreferences
};
