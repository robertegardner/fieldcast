const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');

const { getAdapter, listSports } = require('./adapters');
const { loadConfig, saveConfig, getSafeConfigForClient, getPreferences, savePreferences } = require('./media/configStore');
const jellyfin = require('./media/jellyfin');
const plex = require('./media/plex');
const hdhomerun = require('./media/hdhomerun');
const {
  handleHlsProxy,
  handleDirectStreamProxy,
  handleImageProxy,
  makeProxyHref
} = require('./media/streamProxy');
const transcoder = require('./media/transcoder');
const googleTv = require('./media/googleTv');
const atvRemote = require('./media/atvRemote');
const deepLinkResolver = require('./media/deepLinkResolver');
const tvDisplays = require('./media/tvDisplays');

// Load .env if present (minimal zero-dep loader)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

const pkg = require('../package.json');
const APP_VERSION = pkg.version || '1.10.1';

const app = express();
app.set('trust proxy', true);
const PREFERRED_PORT = Number(process.env.PORT || 3000);
const MAX_PORT_ATTEMPTS = 100;
const HOST = process.env.HOST || '0.0.0.0';
let activePort = PREFERRED_PORT;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'fieldcast',
    version: APP_VERSION,
    port: activePort,
    ffmpeg: transcoder.hasFfmpeg(),
    adb: googleTv.hasAdb(),
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// ========================
// SPORTS DATA API
// ========================

app.get('/api/sports', (req, res) => {
  res.json({ sports: listSports() });
});

app.get('/api/sports/:sport/teams', async (req, res) => {
  const adapter = getAdapter(req.params.sport);
  if (!adapter || typeof adapter.getTeams !== 'function') {
    return res.status(404).json({ error: `Team directory for '${req.params.sport}' is not supported.` });
  }
  try {
    const data = await adapter.getTeams();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: `Failed to fetch ${adapter.name} teams: ${err.message}` });
  }
});

app.get('/api/sports/:sport/scoreboard', async (req, res) => {
  const adapter = getAdapter(req.params.sport);
  if (!adapter) {
    return res.status(404).json({ error: `Sport '${req.params.sport}' is not yet supported.` });
  }
  const mode = req.query.mode === 'demo' ? 'demo' : 'live';
  const dates = req.query.dates ? String(req.query.dates) : null;
  try {
    const data = await adapter.getScoreboard({ mode, dates });
    if (mode === 'live' && Array.isArray(data?.games) && data.games.length) {
      await deepLinkResolver.enrichGamesWithEspnWatch(data.games, adapter.id, data.date || dates);
    }
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: `Failed to fetch ${adapter.name} scoreboard: ${err.message}` });
  }
});

app.get('/api/sports/:sport/games/:eventId', async (req, res) => {
  const adapter = getAdapter(req.params.sport);
  if (!adapter) {
    return res.status(404).json({ error: `Sport '${req.params.sport}' is not yet supported.` });
  }
  const mode = req.query.mode === 'demo' ? 'demo' : 'live';
  const dates = req.query.dates ? String(req.query.dates) : null;
  try {
    const data = await adapter.getGameSummary(req.params.eventId, { mode, dates });
    if (mode === 'live' && data?.game && !data.game.espnWatch) {
      await deepLinkResolver.enrichGamesWithEspnWatch([data.game], adapter.id, data.game.date || dates);
    }
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: `Failed to fetch game summary: ${err.message}` });
  }
});

// ========================
// USER PREFERENCES & FAVORITE TEAMS
// ========================

app.get('/api/preferences', (req, res) => {
  res.json(getPreferences());
});

app.put('/api/preferences', (req, res) => {
  try {
    const saved = savePreferences(req.body || {});
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(500).json({ error: `Failed to save preferences: ${err.message}` });
  }
});

// ========================
// HOMELAB MEDIA & TUNER API
// ========================

function decorateConfigForClient(safeCfg) {
  const host = safeCfg.googleTv?.host || '';
  return {
    ...safeCfg,
    googleTv: {
      ...(safeCfg.googleTv || {}),
      mode: safeCfg.googleTv?.mode || 'atv',
      atvPaired: atvRemote.isPaired(host)
    }
  };
}

app.get('/api/media/config', (req, res) => {
  res.json(decorateConfigForClient(getSafeConfigForClient()));
});

app.put('/api/media/config', (req, res) => {
  try {
    saveConfig(req.body || {});
    res.json({ ok: true, config: decorateConfigForClient(getSafeConfigForClient()) });
  } catch (err) {
    res.status(500).json({ error: `Failed to save config: ${err.message}` });
  }
});

app.post('/api/media/test', async (req, res) => {
  const { source, config: override } = req.body || {};
  const saved = loadConfig();

  try {
    if (source === 'jellyfin') {
      const cfg = {
        url: (override?.url ?? saved.jellyfin.url).replace(/\/+$/, ''),
        apiKey: override?.apiKey === '***SET***' ? saved.jellyfin.apiKey : (override?.apiKey ?? saved.jellyfin.apiKey),
        userId: override?.userId ?? saved.jellyfin.userId
      };
      return res.json(await jellyfin.testConnection(cfg));
    }
    if (source === 'plex') {
      const cfg = {
        url: (override?.url ?? saved.plex.url).replace(/\/+$/, ''),
        token: override?.token === '***SET***' ? saved.plex.token : (override?.token ?? saved.plex.token)
      };
      return res.json(await plex.testConnection(cfg));
    }
    if (source === 'hdhomerun') {
      const url = (override?.url ?? saved.hdhomerun.url).replace(/\/+$/, '');
      return res.json(await hdhomerun.testHdHomeRun(url));
    }
    if (source === 'm3u') {
      const url = override?.url ?? saved.m3u.url;
      if (!url) return res.json({ ok: false, error: 'M3U URL is required.' });
      const result = await hdhomerun.listM3uChannels(url);
      return res.json({ ok: true, channelCount: result.channels.length });
    }
    if (source === 'googletv') {
      const host = override?.host ?? saved.googleTv?.host ?? '';
      const mode = override?.mode || saved.googleTv?.mode || 'atv';
      if (mode === 'atv') {
        return res.json(await atvRemote.testConnection(host));
      }
      const keepTcpip5555 = override && Object.prototype.hasOwnProperty.call(override, 'keepTcpip5555')
        ? Boolean(override.keepTcpip5555)
        : Boolean(saved.googleTv?.keepTcpip5555);
      return res.json(await googleTv.testConnection(host, {
        onTargetResolved: persistResolvedHost,
        keepTcpip5555
      }));
    }
    return res.status(400).json({ ok: false, error: `Unknown source '${source}'` });
  } catch (err) {
    return res.json({ ok: false, error: err.message });
  }
});

app.get('/api/media/channels', async (req, res) => {
  const cfg = loadConfig();
  const sources = {
    jellyfin: { configured: Boolean(cfg.jellyfin.url && cfg.jellyfin.apiKey), channels: [], error: null },
    plex: { configured: Boolean(cfg.plex.url && cfg.plex.token), channels: [], error: null },
    hdhomerun: { configured: Boolean(cfg.hdhomerun.url), channels: [], error: null },
    m3u: { configured: Boolean(cfg.m3u.url), channels: [], error: null },
    presets: {
      configured: cfg.presets.length > 0,
      channels: cfg.presets.map(p => ({
        id: p.id,
        source: 'preset',
        number: '',
        name: p.name,
        networkTag: '',
        isSportsLikely: true,
        currentProgram: p.mediaType === 'audio' ? 'Live Audio / Radio Preset' : 'Saved Stream Preset',
        mediaType: p.mediaType || 'video',
        streamUrl: p.url
      })),
      error: null
    }
  };

  await Promise.all([
    sources.jellyfin.configured
      ? jellyfin.listChannels(cfg.jellyfin)
          .then(r => { sources.jellyfin.channels = r.channels; })
          .catch(err => { sources.jellyfin.error = err.message; })
      : Promise.resolve(),
    sources.plex.configured
      ? plex.listChannels(cfg.plex)
          .then(r => { sources.plex.channels = r.channels; })
          .catch(err => { sources.plex.error = err.message; })
      : Promise.resolve(),
    sources.hdhomerun.configured
      ? hdhomerun.listHdHomeRunChannels(cfg.hdhomerun.url)
          .then(r => { sources.hdhomerun.channels = r.channels; })
          .catch(err => { sources.hdhomerun.error = err.message; })
      : Promise.resolve(),
    sources.m3u.configured
      ? hdhomerun.listM3uChannels(cfg.m3u.url)
          .then(r => { sources.m3u.channels = r.channels; })
          .catch(err => { sources.m3u.error = err.message; })
      : Promise.resolve()
  ]);

  const customDeepLinks = cfg.googleTv?.deepLinks || {};
  const liveChannels = deepLinkResolver.listBuiltInLiveChannels().map(ch => {
    const customHit = Object.entries(customDeepLinks)
      .find(([k, v]) => v && deepLinkResolver.canonicalNetworkKey(k) === ch.network);
    return customHit ? { ...ch, url: String(customHit[1]).trim(), custom: true } : ch;
  });
  // Also surface user-saved local/custom deep links (e.g. local NBC/CBS/FOX/ABC on YTTV)
  for (const [net, url] of Object.entries(customDeepLinks)) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) continue;
    const key = deepLinkResolver.canonicalNetworkKey(net);
    if (!liveChannels.some(c => c.network === key)) {
      liveChannels.unshift({ network: key, label: net, url: cleanUrl, custom: true });
    }
  }

  res.json({
    sources,
    networkBindings: cfg.networkBindings || {},
    streamingFallback: cfg.streamingFallback || 'smart',
    googleTv: {
      configured: Boolean(cfg.googleTv?.host),
      mode: cfg.googleTv?.mode || 'atv',
      atvPaired: atvRemote.isPaired(cfg.googleTv?.host || ''),
      adbAvailable: googleTv.hasAdb(),
      host: cfg.googleTv?.host || '',
      captureChannel: cfg.googleTv?.captureChannel || null,
      deepLinks: customDeepLinks,
      defaultDeepLinks: deepLinkResolver.DEFAULT_YTTV_DEEP_LINKS,
      liveChannels,
      keepTcpip5555: Boolean(cfg.googleTv?.keepTcpip5555),
      helperApkAvailable: Boolean(googleTv.getHelperApkPath()),
      apps: googleTv.listSupportedApps()
    }
  });
});

app.post('/api/media/tune', async (req, res) => {
  const {
    source,
    channelId,
    streamUrl,
    mode = 'video',
    mediaType,
    keepExistingSessions = false,
    previousSessionId = null
  } = req.body || {};
  const cfg = loadConfig();

  // Release previous FFmpeg transcode session(s) before tuning.
  // Simulcast / Multi-View clients pass keepExistingSessions=true so sibling slots stay live.
  if (keepExistingSessions) {
    if (previousSessionId) {
      transcoder.stopSession(String(previousSessionId));
    }
  } else {
    transcoder.stopAllSessions();
  }

  try {
    if (source === 'jellyfin') {
      if (!cfg.jellyfin.url || !cfg.jellyfin.apiKey) {
        return res.status(400).json({ error: 'Jellyfin is not configured.' });
      }
      const stream = await jellyfin.buildStreamUrl(cfg.jellyfin, channelId, mode);
      return res.json({
        ok: true,
        source: 'jellyfin',
        mode,
        streamType: stream.isHls ? 'hls' : 'direct',
        playbackUrl: stream.isHls
          ? makeProxyHref(stream.upstreamUrl, 'jellyfin')
          : `/api/media/proxy/stream?source=jellyfin&url=${encodeURIComponent(stream.upstreamUrl)}`
      });
    }

    if (source === 'plex') {
      if (!cfg.plex.url || !cfg.plex.token) {
        return res.status(400).json({ error: 'Plex is not configured.' });
      }
      const stream = await plex.buildStreamUrl(cfg.plex, channelId, mode);
      return res.json({
        ok: true,
        source: 'plex',
        mode,
        streamType: 'hls',
        playbackUrl: makeProxyHref(stream.upstreamUrl, 'plex')
      });
    }

    if (source === 'hdhomerun' || source === 'm3u' || source === 'preset' || source === 'direct') {
      if (!streamUrl) {
        return res.status(400).json({ error: 'streamUrl is required.' });
      }
      const lower = streamUrl.toLowerCase();
      const isHls = lower.includes('.m3u8');
      const isAudio = mode === 'audio' || mediaType === 'audio' || /\.(mp3|aac|ogg|m4a|opus)(\?|$)/.test(lower);

      if (isHls) {
        return res.json({
          ok: true,
          source,
          mode,
          streamType: 'hls',
          playbackUrl: makeProxyHref(streamUrl, 'direct')
        });
      }

      // HDHomeRun & raw MPEG-TS streams (MPEG-2/HEVC + AC-3) cannot play natively in HTML5 <video>/<audio>;
      // transcode on the fly via FFmpeg into browser-native HLS (video) or stereo MP3 (audio-only).
      if (transcoder.needsTranscodeForBrowser(source, streamUrl)) {
        if (!transcoder.hasFfmpeg()) {
          return res.status(500).json({
            error: 'Direct HDHomeRun/MPEG-TS playback requires ffmpeg on the FieldCast server. Rebuild the Docker container (ffmpeg is bundled) or install ffmpeg, or tune via Jellyfin/Plex.'
          });
        }
        if (mode === 'audio') {
          return res.json({
            ok: true,
            source,
            mode: 'audio',
            streamType: 'audio',
            playbackUrl: `/api/media/proxy/audio?url=${encodeURIComponent(streamUrl)}`
          });
        }
        const session = await transcoder.startHlsSession(streamUrl);
        return res.json({
          ok: true,
          source,
          mode: 'video',
          streamType: 'hls',
          sessionId: session.sessionId,
          playbackUrl: session.playlistUrl
        });
      }

      return res.json({
        ok: true,
        source,
        mode,
        streamType: isAudio ? 'audio' : 'direct',
        playbackUrl: `/api/media/proxy/stream?source=direct&url=${encodeURIComponent(streamUrl)}`
      });
    }

    return res.status(400).json({ error: `Unsupported media source '${source}'` });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/media/stop', (req, res) => {
  const sessionId = req.body?.sessionId;
  if (sessionId) transcoder.stopSession(sessionId);
  else transcoder.stopAllSessions();
  res.json({ ok: true });
});

// ========================
// GOOGLE TV STREAMER ADB REMOTE API
// ========================

function persistResolvedHost(newTarget) {
  if (!newTarget) return;
  try {
    const cur = loadConfig();
    if (cur.googleTv?.host && cur.googleTv.host !== newTarget) {
      saveConfig({ googleTv: { host: newTarget } });
      console.log(`[GoogleTV] Auto-discovered new Wireless Debugging port: ${newTarget}`);
    }
  } catch {}
}

function googleTvOpts(cfg) {
  return {
    onTargetResolved: persistResolvedHost,
    keepTcpip5555: Boolean(cfg?.googleTv?.keepTcpip5555)
  };
}

function getStreamerMode(cfg, overrideMode) {
  if (overrideMode === 'atv' || overrideMode === 'adb') return overrideMode;
  return cfg?.googleTv?.mode === 'adb' ? 'adb' : 'atv';
}

app.post('/api/streamer/atv/pair/start', async (req, res) => {
  const cfg = loadConfig();
  const host = String(req.body?.host || cfg.googleTv?.host || '').trim();
  const result = await atvRemote.startPairing(host);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/streamer/atv/pair/confirm', async (req, res) => {
  const result = await atvRemote.confirmPairing(req.body?.code);
  if (result.ok && result.hostIp) {
    try {
      saveConfig({ googleTv: { host: result.hostIp, mode: 'atv' } });
    } catch {}
  }
  res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/streamer/discover', async (req, res) => {
  const cfg = loadConfig();
  const host = String(req.query?.host || cfg.googleTv?.host || '').trim();
  const result = await googleTv.discoverDevices(host);
  res.json({
    ...result,
    adbAvailable: googleTv.hasAdb()
  });
});

app.get('/api/streamer/status', async (req, res) => {
  const cfg = loadConfig();
  const host = cfg.googleTv?.host || '';
  const mode = getStreamerMode(cfg);
  if (!host) {
    return res.json({
      ok: true,
      configured: false,
      mode,
      atvPaired: atvRemote.isPaired(''),
      adbAvailable: googleTv.hasAdb(),
      host: ''
    });
  }
  const test = mode === 'atv'
    ? await atvRemote.testConnection(host)
    : await googleTv.testConnection(host, googleTvOpts(cfg));
  res.json({
    ...test,
    configured: true,
    mode,
    atvPaired: atvRemote.isPaired(host),
    adbAvailable: googleTv.hasAdb(),
    host: test.target || host,
    captureChannel: cfg.googleTv?.captureChannel || null
  });
});

app.post('/api/streamer/pair', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  const result = await googleTv.pairDevice(host, req.body?.pairPort, req.body?.code);
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/streamer/tcpip5555', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP:Port is required.' });
  try {
    const result = await googleTv.enableTcpip5555(host, { onTargetResolved: persistResolvedHost });
    if (req.body?.keepTcpip5555 !== undefined) {
      saveConfig({ googleTv: { keepTcpip5555: Boolean(req.body.keepTcpip5555) } });
    }
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/key', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  const mode = getStreamerMode(cfg, req.body?.mode);
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = mode === 'atv'
      ? await atvRemote.sendKey(host, req.body?.key)
      : await googleTv.sendKey(host, req.body?.key, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/text', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  const mode = getStreamerMode(cfg, req.body?.mode);
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = mode === 'atv'
      ? await atvRemote.sendText(host, req.body?.text)
      : await googleTv.sendText(host, req.body?.text, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/launch', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  const mode = getStreamerMode(cfg, req.body?.mode);
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    let targetUrl = String(req.body?.url || '').trim();
    const network = String(req.body?.network || '').trim();
    const appId = String(req.body?.appId || '').trim().toLowerCase();

    // 1. User-saved custom per-network deep-link override (e.g. local CBS/NBC/FOX/ABC affiliate URL)
    if (!targetUrl && network && cfg.googleTv?.deepLinks) {
      const targetKey = deepLinkResolver.canonicalNetworkKey(network);
      const matchedEntry = Object.entries(cfg.googleTv.deepLinks)
        .find(([k, v]) => v && deepLinkResolver.canonicalNetworkKey(k) === targetKey);
      if (matchedEntry) targetUrl = String(matchedEntry[1]).trim();
    }

    // 2. Built-in permanent YouTube TV national sports channel deep-link (FS1, TNT, TBS, ESPN, SECN, ACCN, BTN, etc.)
    if (!targetUrl && network && (!appId || appId === 'yttv')) {
      const builtIn = deepLinkResolver.getDefaultYttvChannelUrl(network);
      if (builtIn) targetUrl = builtIn;
    }

    const result = mode === 'atv'
      ? await atvRemote.launchApp(host, appId, targetUrl)
      : await googleTv.launchApp(host, appId, targetUrl, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/unlock-deeplinks', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = await googleTv.unlockAndroid14DeepLinks(host, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.get('/api/streamer/apps-status', async (req, res) => {
  const cfg = loadConfig();
  const host = req.query?.host || cfg.googleTv?.host || '';
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = await googleTv.getAppsStatus(host, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/install-app', async (req, res) => {
  const cfg = loadConfig();
  const host = req.body?.host || cfg.googleTv?.host || '';
  const mode = getStreamerMode(cfg, req.body?.mode);
  const appId = String(req.body?.appId || '').trim().toLowerCase();
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  const appDef = googleTv.TV_APPS[appId];
  if (!appDef || !appDef.playStoreId) {
    return res.status(400).json({ ok: false, error: `Unknown app '${appId}'.` });
  }
  try {
    const marketUrl = `market://details?id=${appDef.playStoreId}`;
    const result = mode === 'atv'
      ? await atvRemote.launchApp(host, appId, marketUrl)
      : await googleTv.openPlayStoreForApp(host, appId, googleTvOpts(cfg));
    res.json({ ...result, appId: appDef.id, appName: appDef.name, playStoreId: appDef.playStoreId });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.get('/api/streamer/helper-status', async (req, res) => {
  const cfg = loadConfig();
  const host = String(req.query?.host || cfg.googleTv?.host || '').trim();
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const checkAdb = req.query?.checkAdb !== '0';
    const result = await googleTv.getHelperStatus(host, { ...googleTvOpts(cfg), checkAdb });
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/install-helper', async (req, res) => {
  const cfg = loadConfig();
  const host = String(req.body?.host || cfg.googleTv?.host || '').trim();
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = await googleTv.installHelperApp(host, googleTvOpts(cfg));
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/streamer/helper-enable-adb', async (req, res) => {
  const cfg = loadConfig();
  const host = String(req.body?.host || cfg.googleTv?.host || '').trim();
  if (!host) return res.status(400).json({ ok: false, error: 'Google TV Streamer IP is not configured.' });
  try {
    const result = await googleTv.triggerHelperEnableAdb(host, { forceToggle: Boolean(req.body?.toggle) });
    if (!result) {
      return res.status(502).json({ ok: false, error: `FieldCast ADB Helper bridge on ${googleTv.extractHostIp(host)}:${googleTv.HELPER_BRIDGE_PORT} did not respond.` });
    }
    res.json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

// Stream, transcoder & image proxies
app.get('/api/media/transcode/:sessionId/:filename', transcoder.serveHlsFile);
app.get('/api/media/proxy/audio', transcoder.handleAudioTranscodeProxy);
app.get('/api/media/proxy/hls', handleHlsProxy);
app.get('/api/media/proxy/stream', handleDirectStreamProxy);
app.get('/api/media/proxy/image', handleImageProxy);

// Direct download of the latest built Chromebook Android APK
app.get('/downloads/fieldcast-chromebook.apk', (req, res) => {
  const distDir = path.join(__dirname, '..', 'dist');
  const preferred = `fieldcast-chromebook-v${APP_VERSION}.apk`;
  let fileName = preferred;
  let apkPath = path.join(distDir, preferred);
  if (!fs.existsSync(apkPath) && fs.existsSync(distDir)) {
    const candidates = fs.readdirSync(distDir)
      .filter(f => /^fieldcast-chromebook.*\.apk$/i.test(f))
      .sort()
      .reverse();
    if (candidates.length) {
      fileName = candidates[0];
      apkPath = path.join(distDir, fileName);
    }
  }
  if (!fs.existsSync(apkPath)) {
    return res.status(404).json({ error: 'Chromebook APK not built yet.' });
  }
  res.download(apkPath, fileName);
});

// Direct download of the Google TV Streamer ADB Keep-Alive Helper APK
app.get('/downloads/fieldcast-adb-helper.apk', (req, res) => {
  const apkPath = googleTv.getHelperApkPath();
  if (!apkPath) {
    return res.status(404).json({ error: 'ADB Helper APK not built yet.' });
  }
  res.download(apkPath, 'fieldcast-adb-helper.apk');
});

// Direct download of the FieldCast TV (Android TV / Google TV Leanback) APK
function sendTvApk(req, res) {
  const distDir = path.join(__dirname, '..', 'dist');
  const preferred = `fieldcast-tv-v${APP_VERSION}.apk`;
  let fileName = preferred;
  let apkPath = path.join(distDir, preferred);
  if (!fs.existsSync(apkPath) && fs.existsSync(distDir)) {
    const candidates = fs.readdirSync(distDir)
      .filter(f => /^fieldcast-tv.*\.apk$/i.test(f))
      .sort()
      .reverse();
    if (candidates.length) {
      fileName = candidates[0];
      apkPath = path.join(distDir, fileName);
    }
  }
  if (!fs.existsSync(apkPath)) {
    return res.status(404).json({ error: 'FieldCast TV APK not built yet.' });
  }
  res.download(apkPath, fileName);
}
app.get('/downloads/fieldcast-tv.apk', sendTvApk);
app.get('/tv.apk', sendTvApk);
app.get('/app.apk', (req, res) => res.redirect(302, '/downloads/fieldcast-chromebook.apk'));

// ========================
// FIELDCAST TV DISPLAYS HUB (Multi-TV Remote Control & Simulcast)
// ========================

app.post('/api/media/stop-session', (req, res) => {
  const { sessionId } = req.body || {};
  if (sessionId) {
    transcoder.stopSession(String(sessionId));
  }
  res.json({ ok: true });
});

app.get('/api/tv-displays', (req, res) => {
  res.json({ displays: tvDisplays.listDisplays() });
});

app.get('/api/tv-displays/events', tvDisplays.handleDisplaySse);
app.get('/api/tv-displays/controller-events', tvDisplays.handleControllerSse);

app.post('/api/tv-displays/:id/state', (req, res) => {
  const updated = tvDisplays.updateDisplayState(req.params.id, req.body || {});
  if (!updated) {
    return res.status(400).json({ error: 'Invalid display ID.' });
  }
  res.json({ ok: true, display: updated });
});

app.post('/api/tv-displays/:id/command', (req, res) => {
  const result = tvDisplays.sendCommand(req.params.id, req.body || {});
  if (!result.ok) {
    return res.status(404).json(result);
  }
  res.json(result);
});

app.delete('/api/tv-displays/:id', (req, res) => {
  const removed = tvDisplays.removeDisplay(req.params.id);
  res.json({ ok: removed });
});

// Clean shortcut URL for FieldCast TV 10-foot interface
app.get('/tv', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tv.html'));
});

// Local vendor bundle (offline-friendly HLS.js)
app.get('/vendor/hls.min.js', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'node_modules', 'hls.js', 'dist', 'hls.min.js'));
});

// Frontend static files (no-cache so browser/NPM picks up updates immediately after deploy)
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
}));

// SPA fallback
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found' });
  }
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

let gtvWatchdogTimer = null;
function startGoogleTvWatchdog() {
  if (gtvWatchdogTimer) return;
  const runTick = async () => {
    try {
      const cfg = loadConfig();
      // Only run ADB :5555 watchdog when explicitly in ADB mode (Android TV Remote v2 port 6466 needs no watchdog!)
      if (getStreamerMode(cfg) !== 'adb' || !cfg.googleTv?.host || !cfg.googleTv?.keepTcpip5555) return;
      const res = await googleTv.checkAndMaintainTcpip5555(cfg.googleTv.host, {
        onTargetResolved: persistResolvedHost
      });
      if (res.recovered) {
        console.log(`[GoogleTV] Watchdog recovered connection after Streamer reboot -> ${res.target}`);
      }
    } catch {}
  };
  setTimeout(runTick, 8000).unref();
  gtvWatchdogTimer = setInterval(runTick, 5 * 60 * 1000);
  gtvWatchdogTimer.unref();
}

function startServer(port, attempt = 0) {
  const server = http.createServer(app);

  server.once('error', (err) => {
    if (
      err.code === 'EADDRINUSE' &&
      process.env.STRICT_PORT !== 'true' &&
      attempt < MAX_PORT_ATTEMPTS &&
      port < 65535
    ) {
      console.warn(`Port ${port} is already in use; trying ${port + 1}...`);
      startServer(port + 1, attempt + 1);
      return;
    }
    console.error(`Failed to start FieldCast server on ${HOST}:${port}: ${err.message}`);
    process.exit(1);
  });

  server.once('listening', () => {
    const addr = server.address();
    activePort = typeof addr === 'object' && addr ? addr.port : port;
    if (activePort !== PREFERRED_PORT) {
      console.log(`Preferred port ${PREFERRED_PORT} was in use; auto-selected port ${activePort}.`);
    }
    console.log(`FieldCast server running on http://${HOST}:${activePort}`);
    try {
      const cfg = loadConfig();
      if (cfg.googleTv?.host && getStreamerMode(cfg) === 'adb') {
        googleTv.warmupMdns();
      }
    } catch {}
    startGoogleTvWatchdog();
  });

  server.listen(port, HOST);
}

startServer(PREFERRED_PORT);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    transcoder.stopAllSessions();
    atvRemote.closeAllSessions();
    process.exit(0);
  });
}
