/**
 * Jellyfin Live TV API Adapter
 * Supports listing Live TV channels with EPG "Now Playing" metadata,
 * matching NFL broadcast networks (FOX, CBS, NBC, ESPN, ABC, NFL),
 * and generating server-proxied HLS video or audio-only live streams.
 */

const SPORTS_HINTS = ['cbs', 'fox', 'nbc', 'abc', 'espn', 'nfl', 'fs1', 'fs2', 'prime', 'sports', 'cw', 'ion'];

function normalizeUrl(raw) {
  return String(raw || '')
    .trim()
    .replace(/#.*$/, '')
    .replace(/\/web(\/index\.html)?\/?$/i, '')
    .replace(/\/+$/, '');
}

function jellyfinHeaders(apiKey) {
  const token = String(apiKey || '').trim();
  const auth = `MediaBrowser Client="FieldCast", Device="FieldCast Web", DeviceId="fieldcast-homelab", Version="1.0.0", Token="${token}"`;
  return {
    'Authorization': auth,
    'X-Emby-Authorization': auth,
    'X-Emby-Token': token,
    'Accept': 'application/json',
    'Accept-Language': 'en-US,en;q=0.9'
  };
}

async function jfFetch(baseUrl, apiKey, pathAndQuery, timeoutMs = 8000) {
  const cleanUrl = normalizeUrl(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cleanUrl}${pathAndQuery}`, {
      signal: controller.signal,
      headers: jellyfinHeaders(apiKey)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Jellyfin HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function resolveUserId(cfg) {
  if (cfg.userId) return cfg.userId;
  try {
    const users = await jfFetch(cfg.url, cfg.apiKey, '/Users');
    if (Array.isArray(users) && users.length > 0) {
      const withLiveTv = users.find(u => u.Policy?.EnableLiveTvAccess && u.Policy?.IsAdministrator)
        || users.find(u => u.Policy?.EnableLiveTvAccess)
        || users.find(u => u.Policy?.IsAdministrator)
        || users[0];
      return withLiveTv.Id || '';
    }
  } catch {
    // Some API keys may work without userId
  }
  return '';
}

async function testConnection(cfg) {
  const url = normalizeUrl(cfg?.url);
  const apiKey = String(cfg?.apiKey || '').trim();
  if (!url || !apiKey) {
    return { ok: false, error: 'Jellyfin URL and API Key are required.' };
  }
  try {
    const info = await jfFetch(url, apiKey, '/System/Info');
    const userId = await resolveUserId({ ...cfg, url, apiKey });
    return {
      ok: true,
      serverName: info.ServerName || 'Jellyfin Server',
      version: info.Version || '',
      userId
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const { detectNetworkTag } = require('./networkMatcher');

async function listChannels(cfg) {
  const jfCfg = cfg?.jellyfin || cfg || {};
  const baseUrl = normalizeUrl(jfCfg.url);
  if (!baseUrl || !jfCfg.apiKey) {
    return { configured: false, channels: [] };
  }
  const userId = await resolveUserId({ ...jfCfg, url: baseUrl });
  const qs = new URLSearchParams({
    AddCurrentProgram: 'true',
    EnableImageTypes: 'Primary',
    EnableFavoriteSorting: 'true'
  });
  if (userId) qs.set('UserId', userId);

  let data = await jfFetch(baseUrl, jfCfg.apiKey, `/LiveTv/Channels?${qs.toString()}`);
  let items = data.Items || [];

  // Fallback: if UserId-scoped query returned 0 channels, retry unscoped
  if (!items.length && userId) {
    try {
      const fallbackQs = new URLSearchParams({ AddCurrentProgram: 'true', EnableImageTypes: 'Primary' });
      data = await jfFetch(baseUrl, jfCfg.apiKey, `/LiveTv/Channels?${fallbackQs.toString()}`);
      items = data.Items || [];
    } catch {
      // Keep original empty result
    }
  }

  const channels = items.map(ch => {
    const currentProg = ch.CurrentProgram?.Name || '';
    const episodeTitle = ch.CurrentProgram?.EpisodeTitle || '';
    const name = ch.Name || ch.ChannelNumber || 'Channel';
    const num = ch.Number || ch.ChannelNumber || '';
    const networkTag = detectNetworkTag(name, currentProg, num);
    const isSportsLikely = Boolean(networkTag) ||
      SPORTS_HINTS.some(h => `${name} ${currentProg}`.toLowerCase().includes(h));

    return {
      id: ch.Id,
      source: 'jellyfin',
      number: num,
      name,
      networkTag,
      isSportsLikely,
      currentProgram: episodeTitle ? `${currentProg}: ${episodeTitle}` : currentProg,
      channelType: ch.ChannelType || 'TV',
      logoUrl: ch.ImageTags?.Primary
        ? `/api/media/proxy/image?source=jellyfin&url=${encodeURIComponent(`${baseUrl}/Items/${ch.Id}/Images/Primary?maxWidth=120`)}`
        : ''
    };
  });

  // Sort sports/broadcast networks first, then by channel number
  channels.sort((a, b) => {
    if (a.isSportsLikely !== b.isSportsLikely) return a.isSportsLikely ? -1 : 1;
    return parseFloat(a.number || '9999') - parseFloat(b.number || '9999');
  });

  return { configured: true, userId, channels };
}

/**
 * Resolve an active Live TV stream URL from Jellyfin PlaybackInfo (preferred)
 * or direct HLS master.m3u8 transcode endpoint.
 */
async function buildStreamUrl(cfg, channelId, mode = 'video') {
  const baseUrl = normalizeUrl(cfg?.url);
  const userId = await resolveUserId({ ...cfg, url: baseUrl });
  const deviceId = 'fieldcast-homelab-player';
  const playSessionId = `fc-${Date.now()}`;

  // Request PlaybackInfo with DirectPlay disabled so Jellyfin opens the Live TV tuner
  // and returns a browser-compatible H.264 + AAC HLS transcode URL.
  let mediaSourceId = channelId;
  let liveStreamId = '';

  try {
    const body = {
      UserId: userId || undefined,
      IsPlayback: true,
      AutoOpenLiveStream: true,
      EnableDirectPlay: false,
      EnableDirectStream: false,
      EnableTranscoding: true,
      AllowVideoStreamCopy: false,
      AllowAudioStreamCopy: false,
      DeviceProfile: {
        Name: 'FieldCast HLS',
        MaxStreamingBitrate: mode === 'audio' ? 256000 : 8000000,
        DirectPlayProfiles: [],
        TranscodingProfiles: [
          {
            Container: 'ts',
            Type: 'Video',
            AudioCodec: 'aac,mp3',
            VideoCodec: 'h264',
            Protocol: 'hls',
            Context: 'Streaming',
            MaxAudioChannels: '2',
            MinSegments: 1,
            BreakOnNonKeyFrames: true
          },
          {
            Container: 'aac',
            Type: 'Audio',
            AudioCodec: 'aac',
            Protocol: 'hls',
            Context: 'Streaming',
            MaxAudioChannels: '2'
          }
        ]
      }
    };

    const playbackQs = userId ? `?UserId=${encodeURIComponent(userId)}` : '';
    const res = await fetch(`${baseUrl}/Items/${encodeURIComponent(channelId)}/PlaybackInfo${playbackQs}`, {
      method: 'POST',
      headers: {
        ...jellyfinHeaders(cfg.apiKey),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    if (res.ok) {
      const info = await res.json();
      const ms = info.MediaSources?.[0];
      if (ms?.TranscodingUrl) {
        const transUrl = ms.TranscodingUrl.startsWith('http')
          ? ms.TranscodingUrl
          : `${baseUrl}${ms.TranscodingUrl}`;
        if (mode !== 'audio') {
          return { upstreamUrl: transUrl, isHls: transUrl.includes('.m3u8'), headers: jellyfinHeaders(cfg.apiKey) };
        }
      }
      if (ms?.Id) mediaSourceId = ms.Id;
      if (ms?.LiveStreamId) liveStreamId = ms.LiveStreamId;
    }
  } catch (err) {
    console.warn('[Jellyfin] PlaybackInfo fallback to direct master.m3u8:', err.message);
  }

  if (mode === 'audio') {
    // Low-bandwidth audio-only HLS stream (ideal when video is preempted by storm radar!)
    const qs = new URLSearchParams({
      MediaSourceId: mediaSourceId,
      DeviceId: deviceId,
      PlaySessionId: playSessionId,
      AudioCodec: 'aac',
      AudioBitrate: '192000',
      MaxAudioChannels: '2',
      TranscodingMaxAudioChannels: '2',
      SegmentContainer: 'ts',
      VideoCodec: 'h264',
      VideoBitrate: '128000',
      MaxWidth: '160',
      MaxHeight: '90',
      Framerate: '5',
      ApiKey: cfg.apiKey
    });
    if (liveStreamId) qs.set('LiveStreamId', liveStreamId);
    return {
      upstreamUrl: `${baseUrl}/Videos/${encodeURIComponent(channelId)}/master.m3u8?${qs.toString()}`,
      isHls: true,
      headers: jellyfinHeaders(cfg.apiKey)
    };
  }

  const qs = new URLSearchParams({
    MediaSourceId: mediaSourceId,
    DeviceId: deviceId,
    PlaySessionId: playSessionId,
    VideoCodec: 'h264',
    AudioCodec: 'aac',
    VideoBitrate: '6000000',
    AudioBitrate: '192000',
    MaxAudioChannels: '2',
    MaxWidth: '1920',
    MaxHeight: '1080',
    SegmentContainer: 'ts',
    ApiKey: cfg.apiKey
  });
  if (liveStreamId) qs.set('LiveStreamId', liveStreamId);

  return {
    upstreamUrl: `${baseUrl}/Videos/${encodeURIComponent(channelId)}/master.m3u8?${qs.toString()}`,
    isHls: true,
    headers: jellyfinHeaders(cfg.apiKey)
  };
}

module.exports = {
  normalizeUrl,
  jellyfinHeaders,
  testConnection,
  listChannels,
  buildStreamUrl
};
