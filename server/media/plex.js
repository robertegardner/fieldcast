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

function detectNetworkTag(name, title) {
  const hay = `${name || ''} ${title || ''}`.toLowerCase();
  if (/\bcbs\b/.test(hay)) return 'CBS';
  if (/\bfox\b/.test(hay) && !/\bfs1\b/.test(hay)) return 'FOX';
  if (/\bnbc\b/.test(hay)) return 'NBC';
  if (/\bespn\b/.test(hay)) return 'ESPN';
  if (/\babc\b/.test(hay)) return 'ABC';
  if (/\bnfl\b/.test(hay)) return 'NFL Network';
  if (/\bfs1\b/.test(hay)) return 'FS1';
  return '';
}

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
  if (!cfg.url || !cfg.token) {
    return { configured: false, channels: [] };
  }

  const dvrResp = await plexFetch(cfg.url, cfg.token, '/livetv/dvrs');
  const dvrs = dvrResp.MediaContainer?.Dvr || [];
  const channels = [];

  for (const dvr of dvrs) {
    const dvrKey = dvr.key;
    const mappings = dvr.ChannelMapping || [];
    const epgProvider = dvr.lineup ? '' : '';

    // Try fetching live EPG channels from Plex's EPG provider if available
    let epgByNumber = new Map();
    if (dvr.uuid) {
      try {
        const providers = await plexFetch(cfg.url, cfg.token, '/media/providers');
        const epgProv = (providers.MediaContainer?.MediaProvider || [])
          .find(p => p.identifier && p.identifier.includes('epg'));
        if (epgProv) {
          const grid = await plexFetch(cfg.url, cfg.token, `/${epgProv.identifier}/grid?type=1&beginsAt<=${Math.floor(Date.now() / 1000)}&endsAt>=${Math.floor(Date.now() / 1000)}`);
          for (const item of (grid.MediaContainer?.Metadata || [])) {
            const media = item.Media?.[0];
            if (media?.channelIdentifier) {
              epgByNumber.set(String(media.channelIdentifier), {
                title: item.grandparentTitle ? `${item.grandparentTitle}: ${item.title}` : (item.title || ''),
                channelTitle: media.channelTitle || '',
                channelThumb: media.channelThumb || '',
                key: item.key || ''
              });
            }
          }
        }
      } catch {
        // Fallback to DVR ChannelMapping list below
      }
    }

    for (const cm of mappings) {
      if (cm.enabled === '0' || cm.enabled === false) continue;
      const num = String(cm.channelKey || cm.deviceIdentifier || '');
      const epg = epgByNumber.get(num) || epgByNumber.get(String(cm.lineupIdentifier || ''));
      const name = cm.channelName || epg?.channelTitle || cm.lineupIdentifier || `Ch ${num}`;
      const currentProgram = epg?.title || '';
      const networkTag = detectNetworkTag(name, currentProgram);

      channels.push({
        id: `${dvrKey}::${num}`,
        dvrKey,
        channelIdentifier: num,
        source: 'plex',
        number: num,
        name,
        networkTag,
        isSportsLikely: Boolean(networkTag) || /sport|football|nfl|fox|cbs|nbc|espn/i.test(`${name} ${currentProgram}`),
        currentProgram,
        logoUrl: epg?.channelThumb
          ? `/api/media/proxy/image?source=plex&url=${encodeURIComponent(epg.channelThumb.startsWith('http') ? epg.channelThumb : `${cfg.url}${epg.channelThumb}`)}`
          : ''
      });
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
