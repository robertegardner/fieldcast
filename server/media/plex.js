/**
 * Plex Media Server Live TV / DVR Adapter
 * Discovers Plex DVR tuners & channels and starts proxied HLS transcode sessions
 * using Plex's universal transcoder (supports both full video and low-bitrate audio-only).
 */

const crypto = require('crypto');

function plexHeaders(token) {
  return {
    'X-Plex-Token': token,
    'X-Plex-Client-Identifier': 'fieldcast-homelab-client',
    'X-Plex-Product': 'FieldCast',
    'X-Plex-Version': '1.0.0',
    'X-Plex-Platform': 'Web',
    'Accept': 'application/json'
  };
}

async function plexFetch(baseUrl, token, pathAndQuery, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const sep = pathAndQuery.includes('?') ? '&' : '?';
    const res = await fetch(`${baseUrl}${pathAndQuery}${sep}X-Plex-Token=${encodeURIComponent(token)}`, {
      signal: controller.signal,
      headers: plexHeaders(token)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Plex HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const { detectNetworkTag } = require('./networkMatcher');

async function testConnection(cfg) {
  if (!cfg.url || !cfg.token) {
    return { ok: false, error: 'Plex URL and X-Plex-Token are required.' };
  }
  try {
    const data = await plexFetch(cfg.url, cfg.token, '/');
    const mc = data.MediaContainer || {};
    let dvrCount = 0;
    try {
      const dvrs = await plexFetch(cfg.url, cfg.token, '/livetv/dvrs');
      dvrCount = (dvrs.MediaContainer?.Dvr || []).length;
    } catch {
      // DVR endpoint may return empty if none configured
    }
    return {
      ok: true,
      serverName: mc.friendlyName || 'Plex Media Server',
      version: mc.version || '',
      dvrCount
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function listChannels(cfg) {
  const pxCfg = cfg?.plex || cfg || {};
  if (!pxCfg.url || !pxCfg.token) {
    return { configured: false, channels: [] };
  }

  const baseUrl = String(pxCfg.url).trim().replace(/\/+$/, '');
  const token = String(pxCfg.token).trim();

  const dvrResp = await plexFetch(baseUrl, token, '/livetv/dvrs');
  const dvrs = dvrResp.MediaContainer?.Dvr || [];
  const channels = [];
  const seenIds = new Set();

  // Discover EPG providers once across DVRs
  let epgProviders = [];
  try {
    const providers = await plexFetch(baseUrl, token, '/media/providers');
    epgProviders = (providers.MediaContainer?.MediaProvider || [])
      .filter(p => p.identifier && p.identifier.includes('epg'));
  } catch {
    // Ignore if providers endpoint unavailable
  }

  for (const dvr of dvrs) {
    const dvrKey = dvr.key;

    // Collect ChannelMappings from both DVR root and nested Device[] nodes (multi-tuner / Plex 1.40+)
    const mappings = [];
    if (Array.isArray(dvr.ChannelMapping)) mappings.push(...dvr.ChannelMapping);
    for (const dev of (dvr.Device || [])) {
      if (Array.isArray(dev.ChannelMapping)) mappings.push(...dev.ChannelMapping);
    }

    // Fetch live EPG channel info (callsigns, titles, logos, now playing) from Plex's EPG provider
    const epgByKey = new Map();
    const epgChannelsFallback = [];
    const epgId = dvr.epgIdentifier
      || epgProviders.find(p => dvr.uuid && p.identifier.includes(dvr.uuid))?.identifier
      || epgProviders[0]?.identifier
      || '';

    if (epgId) {
      // Try lineup channels endpoint first for clean callsigns & virtual channel numbers
      if (dvr.lineup) {
        try {
          const lineupData = await plexFetch(baseUrl, token, `/${epgId}/lineups/${encodeURIComponent(dvr.lineup)}/channels`);
          for (const ch of (lineupData.MediaContainer?.Channel || lineupData.MediaContainer?.Metadata || [])) {
            const key = String(ch.vcn || ch.key || ch.identifier || '');
            const info = {
              vcn: String(ch.vcn || ''),
              callSign: ch.callSign || '',
              channelTitle: ch.title || ch.callSign || '',
              channelThumb: ch.thumb || '',
              title: ''
            };
            if (key) epgByKey.set(key, info);
            if (ch.identifier) epgByKey.set(String(ch.identifier), info);
            if (ch.key) epgByKey.set(String(ch.key), info);
            epgChannelsFallback.push({ key: key || String(ch.identifier || ''), ...info });
          }
        } catch {
          // Optional endpoint
        }
      }

      // Fetch current airing grid for Now Playing titles & fallback channel metadata
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const grid = await plexFetch(baseUrl, token, `/${epgId}/grid?type=1&beginsAt<=${nowSec}&endsAt>=${nowSec}`);
        for (const item of (grid.MediaContainer?.Metadata || [])) {
          const media = item.Media?.[0];
          const chId = String(media?.channelIdentifier || media?.channelVcn || '');
          if (!chId) continue;
          const progTitle = item.grandparentTitle ? `${item.grandparentTitle}: ${item.title}` : (item.title || '');
          const prev = epgByKey.get(chId) || {};
          const merged = {
            ...prev,
            vcn: prev.vcn || String(media?.channelVcn || chId),
            callSign: prev.callSign || media?.channelCallSign || '',
            channelTitle: prev.channelTitle || media?.channelTitle || media?.channelCallSign || '',
            channelThumb: prev.channelThumb || media?.channelThumb || '',
            title: progTitle || prev.title || ''
          };
          epgByKey.set(chId, merged);
          if (media?.channelVcn) epgByKey.set(String(media.channelVcn), merged);
          if (!epgChannelsFallback.some(c => c.key === chId)) {
            epgChannelsFallback.push({ key: chId, ...merged });
          }
        }
      } catch {
        // Fallback to DVR ChannelMapping list below
      }
    }

    const pushChannel = (tuneId, displayNum, name, currentProgram, thumb) => {
      const id = `${dvrKey}::${tuneId}`;
      if (!tuneId || seenIds.has(id)) return;
      seenIds.add(id);
      const networkTag = detectNetworkTag(name, currentProgram, displayNum);
      channels.push({
        id,
        dvrKey,
        channelIdentifier: tuneId,
        source: 'plex',
        number: displayNum,
        name,
        networkTag,
        isSportsLikely: Boolean(networkTag) || /sport|football|nfl|fox|cbs|nbc|espn/i.test(`${name} ${currentProgram}`),
        currentProgram,
        logoUrl: thumb
          ? `/api/media/proxy/image?source=plex&url=${encodeURIComponent(thumb.startsWith('http') ? thumb : `${baseUrl}${thumb}`)}`
          : ''
      });
    };

    for (const cm of mappings) {
      if (cm.enabled === '0' || cm.enabled === false) continue;
      const tuneId = String(cm.channelKey || cm.deviceIdentifier || '');
      const displayNum = String(cm.deviceIdentifier || cm.channelKey || '');
      const epg = epgByKey.get(tuneId) || epgByKey.get(displayNum) || epgByKey.get(String(cm.lineupIdentifier || ''));
      const name = cm.channelName || epg?.callSign || epg?.channelTitle || cm.lineupIdentifier || `Ch ${displayNum}`;
      pushChannel(tuneId, epg?.vcn || displayNum, name, epg?.title || '', epg?.channelThumb || '');
    }

    // Fallback if Plex returned no ChannelMapping entries directly on the DVR/Device
    if (!mappings.length && epgChannelsFallback.length) {
      for (const ch of epgChannelsFallback) {
        const displayNum = ch.vcn || ch.key;
        const name = ch.callSign || ch.channelTitle || `Ch ${displayNum}`;
        pushChannel(ch.key, displayNum, name, ch.title || '', ch.channelThumb || '');
      }
    }
  }

  channels.sort((a, b) => {
    if (a.isSportsLikely !== b.isSportsLikely) return a.isSportsLikely ? -1 : 1;
    return parseFloat(a.number || '9999') - parseFloat(b.number || '9999');
  });

  return { configured: true, channels };
}

/**
 * Tune a Plex Live TV channel and return an HLS universal transcode master URL.
 */
async function buildStreamUrl(cfg, compositeId, mode = 'video') {
  const [dvrKey, channelIdentifier] = String(compositeId).split('::');
  if (!dvrKey || !channelIdentifier) {
    throw new Error('Invalid Plex channel ID format (expected dvrKey::channelIdentifier).');
  }

  // Step 1: Tune the DVR channel to get a live metadata session key
  const tunePath = `/livetv/dvrs/${encodeURIComponent(dvrKey)}/channels/${encodeURIComponent(channelIdentifier)}/tune`;
  const tuneRes = await fetch(`${cfg.url}${tunePath}?X-Plex-Token=${encodeURIComponent(cfg.token)}`, {
    method: 'POST',
    headers: plexHeaders(cfg.token)
  });

  if (!tuneRes.ok) {
    const txt = await tuneRes.text().catch(() => '');
    throw new Error(`Plex failed to tune channel ${channelIdentifier} (HTTP ${tuneRes.status}): ${txt.slice(0, 140)}`);
  }

  const tuneData = await tuneRes.json();
  const session = tuneData.MediaContainer?.MediaGrabOperation?.[0]
    || tuneData.MediaContainer?.LiveTVSession?.[0]
    || tuneData.MediaContainer?.Metadata?.[0];

  const liveKey = session?.key || `/livetv/sessions/${session?.id}`;
  const sessionId = `fieldcast-${crypto.randomBytes(6).toString('hex')}`;

  // Step 2: Build Plex Universal Transcoder HLS URL
  const qs = new URLSearchParams({
    path: liveKey,
    mediaIndex: '0',
    partIndex: '0',
    protocol: 'hls',
    fastSeek: '1',
    directPlay: '0',
    directStream: '1',
    directStreamAudio: '1',
    videoQuality: mode === 'audio' ? '20' : '80',
    maxVideoBitrate: mode === 'audio' ? '200' : '8000',
    videoResolution: mode === 'audio' ? '320x180' : '1920x1080',
    audioBoost: '100',
    session: sessionId,
    'X-Plex-Session-Identifier': sessionId,
    'X-Plex-Client-Identifier': 'fieldcast-homelab-client',
    'X-Plex-Product': 'FieldCast',
    'X-Plex-Platform': 'Chrome',
    'X-Plex-Token': cfg.token
  });

  return {
    upstreamUrl: `${cfg.url}/video/:/transcode/universal/start.m3u8?${qs.toString()}`,
    isHls: true,
    headers: plexHeaders(cfg.token)
  };
}

module.exports = {
  plexHeaders,
  testConnection,
  listChannels,
  buildStreamUrl
};
