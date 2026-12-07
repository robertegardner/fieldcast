/**
 * Direct HDHomeRun Tuner & M3U Playlist Adapter
 * Queries HDHomeRun /discover.json & /lineup.json directly on the LAN,
 * and parses standard #EXTM3U IPTV / radio / local tuner playlists.
 */

function detectNetworkTag(name) {
  const hay = (name || '').toLowerCase();
  if (/\bcbs\b/.test(hay)) return 'CBS';
  if (/\bfox\b/.test(hay) && !/\bfs1\b/.test(hay)) return 'FOX';
  if (/\bnbc\b/.test(hay)) return 'NBC';
  if (/\bespn\b/.test(hay)) return 'ESPN';
  if (/\babc\b/.test(hay)) return 'ABC';
  if (/\bnfl\b/.test(hay)) return 'NFL Network';
  return '';
}

async function fetchWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function testHdHomeRun(url) {
  if (!url) return { ok: false, error: 'HDHomeRun IP/URL is required (e.g. http://192.168.1.50).' };
  const clean = url.replace(/\/+$/, '');
  try {
    const res = await fetchWithTimeout(`${clean}/discover.json`);
    const info = await res.json();
    return {
      ok: true,
      friendlyName: info.FriendlyName || info.ModelNumber || 'HDHomeRun',
      tunerCount: info.TunerCount || 0,
      firmware: info.FirmwareVersion || ''
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function listHdHomeRunChannels(url) {
  if (!url) return { configured: false, channels: [] };
  const clean = url.replace(/\/+$/, '');
  const res = await fetchWithTimeout(`${clean}/lineup.json`);
  const lineup = await res.json();

  const channels = (Array.isArray(lineup) ? lineup : [])
    .filter(ch => !ch.DRM)
    .map(ch => {
      const name = ch.GuideName || `Ch ${ch.GuideNumber}`;
      const networkTag = detectNetworkTag(name);
      return {
        id: `hdhr-${ch.GuideNumber}`,
        source: 'hdhomerun',
        number: String(ch.GuideNumber || ''),
        name,
        networkTag,
        isSportsLikely: Boolean(networkTag) || Boolean(ch.Favorite),
        hd: Boolean(ch.HD),
        currentProgram: ch.HD ? 'OTA HD Broadcast' : 'OTA Broadcast',
        streamUrl: ch.URL
      };
    });

  channels.sort((a, b) => {
    if (a.isSportsLikely !== b.isSportsLikely) return a.isSportsLikely ? -1 : 1;
    return parseFloat(a.number || '9999') - parseFloat(b.number || '9999');
  });

  return { configured: true, channels };
}

function parseM3uText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const channels = [];
  let pendingMeta = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const commaIdx = line.lastIndexOf(',');
      const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Stream';
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const numMatch = line.match(/tvg-chno="([^"]*)"/i);
      pendingMeta = {
        name: title,
        logoUrl: logoMatch ? logoMatch[1] : '',
        group: groupMatch ? groupMatch[1] : '',
        number: numMatch ? numMatch[1] : ''
      };
    } else if (!line.startsWith('#')) {
      const meta = pendingMeta || { name: `Stream ${channels.length + 1}`, logoUrl: '', group: '', number: '' };
      const networkTag = detectNetworkTag(`${meta.name} ${meta.group}`);
      const isAudio = /\.(mp3|aac|ogg|m4a|opus)(\?|$)/i.test(line) || /radio|audio|icecast/i.test(`${meta.name} ${meta.group}`);
      channels.push({
        id: `m3u-${channels.length + 1}`,
        source: 'm3u',
        number: meta.number || String(channels.length + 1),
        name: meta.name,
        networkTag,
        isSportsLikely: Boolean(networkTag) || /sport|nfl|football|radio/i.test(`${meta.name} ${meta.group}`),
        currentProgram: meta.group || (isAudio ? 'Live Audio Stream' : 'M3U Stream'),
        mediaType: isAudio ? 'audio' : 'video',
        streamUrl: line,
        logoUrl: meta.logoUrl
      });
      pendingMeta = null;
    }
  }
  return channels;
}

async function listM3uChannels(url) {
  if (!url) return { configured: false, channels: [] };
  const res = await fetchWithTimeout(url, 8000);
  const text = await res.text();
  const channels = parseM3uText(text);
  return { configured: true, channels };
}

module.exports = {
  testHdHomeRun,
  listHdHomeRunChannels,
  listM3uChannels,
  parseM3uText
};
