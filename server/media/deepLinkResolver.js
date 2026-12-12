/**
 * Universal Direct-Link Resolver for Google TV Streamer & Companion Apps
 *
 * Eliminates blind D-pad menu navigation across HDMI capture encoding latency by:
 *   1. Resolving exact live ESPN / ESPN+ / ESPN2 / ESPNU / SECN / ACCN / ABC game
 *      streams via ESPN's public Watch GraphQL API (`sportscenter://x-callback-url/showWatchStream?playID=...`)
 *   2. Providing permanent YouTube TV national sports channel deep-link URLs
 *      (`https://tv.youtube.com/watch/<channelId>`) so cable sports networks tune directly
 *   3. Surfacing unified per-game `directLinks` alongside MLB.TV live game feeds
 */

const ESPN_WATCH_GRAPH_URL = 'https://watch.graph.api.espn.com/api?apiKey=0dbf88e8-cc6d-41da-aa83-18b5c630bc5c&features=pbov7';
const WATCH_TODAY_TTL_MS = 60 * 1000;
const WATCH_OTHER_TTL_MS = 10 * 60 * 1000;

// Verified permanent YouTube TV live channel URLs for national US sports networks.
// Local affiliates (NBC/CBS/FOX/ABC/CW) vary by DMA and can be pasted in Tuners & Lab -> Deep-Link URLs.
const DEFAULT_YTTV_DEEP_LINKS = {
  ESPN: 'https://tv.youtube.com/watch/ferg3lVdMOg',
  ESPN2: 'https://tv.youtube.com/watch/qHoTWZ9M9gw',
  ESPNU: 'https://tv.youtube.com/watch/6x-T96Q-5eY',
  ESPNEWS: 'https://tv.youtube.com/watch/ReMgHDtmz_w',
  SECN: 'https://tv.youtube.com/watch/LU-XElpC4Zo',
  ACCN: 'https://tv.youtube.com/watch/HmB4f8_5kwE',
  BTN: 'https://tv.youtube.com/watch/1D2LKf_AW5w',
  CBSSN: 'https://tv.youtube.com/watch/XG1jwCkVgUE',
  FS1: 'https://tv.youtube.com/watch/_2ONrjDR7S8',
  FS2: 'https://tv.youtube.com/watch/Cf2Bf4xPJlc',
  TNT: 'https://tv.youtube.com/watch/lVQYDh9weHg',
  TBS: 'https://tv.youtube.com/watch/vv_r1X6N3sc',
  TRUTV: 'https://tv.youtube.com/watch/x2IdxPvLNC0',
  'NFL NETWORK': 'https://tv.youtube.com/watch/mZX1lF9YFSU',
  'NBA TV': 'https://tv.youtube.com/watch/ykTstVbuNpg',
  GOLF: 'https://tv.youtube.com/watch/ll39j_Jw-yM'
};

const NETWORK_ALIASES = {
  'SEC NETWORK': 'SECN',
  'ACC NETWORK': 'ACCN',
  'BIG TEN NETWORK': 'BTN',
  'CBS SPORTS NETWORK': 'CBSSN',
  'FOX SPORTS 1': 'FS1',
  'FOX SPORTS 2': 'FS2',
  'NFLN': 'NFL NETWORK',
  'NFL NET': 'NFL NETWORK',
  'NBATV': 'NBA TV',
  'GOLF CHANNEL': 'GOLF',
  'ESPN NEWS': 'ESPNEWS',
  'TRU TV': 'TRUTV'
};

const ESPN_WATCH_NETWORKS = new Set([
  'ESPN', 'ESPN2', 'ESPNU', 'ESPNEWS', 'ESPN+', 'ESPN3',
  'SECN', 'SECN+', 'ACCN', 'ACCNX', 'ABC', 'LHX', 'BIG12'
]);

const watchAiringsCache = new Map(); // isoDate -> { fetchedAt, airings, inflight }

function canonicalNetworkKey(raw) {
  const up = String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  return NETWORK_ALIASES[up] || up;
}

function getDefaultYttvChannelUrl(networkName) {
  const key = canonicalNetworkKey(networkName);
  return DEFAULT_YTTV_DEEP_LINKS[key] || '';
}

function listBuiltInLiveChannels() {
  return [
    { network: 'ESPN', label: 'ESPN', url: DEFAULT_YTTV_DEEP_LINKS.ESPN },
    { network: 'ESPN2', label: 'ESPN2', url: DEFAULT_YTTV_DEEP_LINKS.ESPN2 },
    { network: 'ESPNU', label: 'ESPNU', url: DEFAULT_YTTV_DEEP_LINKS.ESPNU },
    { network: 'SECN', label: 'SECN', url: DEFAULT_YTTV_DEEP_LINKS.SECN },
    { network: 'ACCN', label: 'ACCN', url: DEFAULT_YTTV_DEEP_LINKS.ACCN },
    { network: 'BTN', label: 'BTN', url: DEFAULT_YTTV_DEEP_LINKS.BTN },
    { network: 'FS1', label: 'FS1', url: DEFAULT_YTTV_DEEP_LINKS.FS1 },
    { network: 'FS2', label: 'FS2', url: DEFAULT_YTTV_DEEP_LINKS.FS2 },
    { network: 'CBSSN', label: 'CBSSN', url: DEFAULT_YTTV_DEEP_LINKS.CBSSN },
    { network: 'TNT', label: 'TNT', url: DEFAULT_YTTV_DEEP_LINKS.TNT },
    { network: 'TBS', label: 'TBS', url: DEFAULT_YTTV_DEEP_LINKS.TBS },
    { network: 'TRUTV', label: 'truTV', url: DEFAULT_YTTV_DEEP_LINKS.TRUTV },
    { network: 'NFL NETWORK', label: 'NFL Net', url: DEFAULT_YTTV_DEEP_LINKS['NFL NETWORK'] },
    { network: 'NBA TV', label: 'NBA TV', url: DEFAULT_YTTV_DEEP_LINKS['NBA TV'] }
  ];
}

function toIsoDate(rawDate) {
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const d = s ? new Date(s) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

const AIRINGS_QUERY = `
query Airings($countryCode: String!, $deviceType: DeviceType!, $tz: String!, $day: String!, $limit: Int) {
  airings(countryCode: $countryCode, deviceType: $deviceType, tz: $tz, day: $day, limit: $limit) {
    id
    name
    shortName
    type
    startDateTime
    network { name shortName }
    league { name abbreviation }
    sport { name }
  }
}`;

async function fetchEspnWatchAirings(dateHint) {
  const iso = toIsoDate(dateHint);
  const now = Date.now();
  const todayIso = new Date().toISOString().slice(0, 10);
  const ttl = iso === todayIso ? WATCH_TODAY_TTL_MS : WATCH_OTHER_TTL_MS;

  const entry = watchAiringsCache.get(iso);
  if (entry && entry.airings && (now - entry.fetchedAt) < ttl) {
    return entry.airings;
  }
  if (entry && entry.inflight) {
    return entry.inflight;
  }

  const inflight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(ESPN_WATCH_GRAPH_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'FieldCast/1.7 (Homelab Live Sports Viewer)'
        },
        body: JSON.stringify({
          operationName: 'Airings',
          variables: {
            countryCode: 'US',
            deviceType: 'DESKTOP',
            tz: 'UTC',
            day: iso,
            limit: 1200
          },
          query: AIRINGS_QUERY
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const airings = Array.isArray(json?.data?.airings) ? json.data.airings : [];
      watchAiringsCache.set(iso, { fetchedAt: Date.now(), airings, inflight: null });
      return airings;
    } catch (err) {
      if (entry?.airings) {
        watchAiringsCache.set(iso, { fetchedAt: entry.fetchedAt, airings: entry.airings, inflight: null });
        return entry.airings;
      }
      watchAiringsCache.set(iso, { fetchedAt: Date.now() - ttl + 15000, airings: [], inflight: null });
      return [];
    } finally {
      clearTimeout(timer);
    }
  })();

  watchAiringsCache.set(iso, { fetchedAt: entry?.fetchedAt || 0, airings: entry?.airings || null, inflight });
  return inflight;
}

function normText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/#\d+\s*/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamTokens(team) {
  if (!team) return [];
  const raw = [
    team.shortDisplayName,
    team.location,
    team.name,
    team.displayName
  ].filter(Boolean);
  const out = new Set();
  for (const r of raw) {
    const clean = normText(r);
    if (clean.length >= 3) out.add(clean);
  }
  return [...out];
}

function matchesSportAir(airing, sportId) {
  const s = String(airing.sport?.name || '').toLowerCase();
  const l = String(airing.league?.name || '').toLowerCase();
  if (sportId === 'nfl') return s.includes('football') && (l.includes('nfl') || (!l.includes('ncaa') && !l.includes('college')));
  if (sportId === 'ncaaf') return s.includes('football') && (l.includes('ncaa') || l.includes('college') || l.includes('cfb') || !l.includes('nfl'));
  if (sportId === 'mlb') return s.includes('baseball') && (l.includes('mlb') || !l.includes('ncaa'));
  if (sportId === 'nba') return s.includes('basketball') && l.includes('nba');
  if (sportId === 'ncaam') return s.includes('basketball') && (l.includes('ncaam') || l.includes('men') || l.includes('college'));
  if (sportId === 'ncaaw') return s.includes('basketball') && (l.includes('ncaaw') || l.includes('women'));
  return true;
}

function gameHasEspnBroadcast(game) {
  for (const raw of (game.broadcasts || [])) {
    for (const part of String(raw).split(/[/,|]/)) {
      const k = canonicalNetworkKey(part);
      if (ESPN_WATCH_NETWORKS.has(k) || k.startsWith('ESPN') || k.startsWith('SECN') || k.startsWith('ACCN')) {
        return true;
      }
    }
  }
  return false;
}

function findMatchingEspnAiring(game, sportId, airings) {
  if (!airings || !airings.length) return null;
  const awayTokens = teamTokens(game.away);
  const homeTokens = teamTokens(game.home);
  if (!awayTokens.length || !homeTokens.length) return null;

  const gameTs = game.date ? new Date(game.date).getTime() : 0;
  let best = null;
  let bestScore = 0;

  for (const air of airings) {
    if (!air.id || !air.name) continue;
    if (air.type === 'REPLAY' && game.status?.state !== 'post') continue;
    if (!matchesSportAir(air, sportId)) continue;

    const hay = normText(`${air.name} ${air.shortName || ''}`);
    const awayHit = awayTokens.some(t => hay.includes(t));
    const homeHit = homeTokens.some(t => hay.includes(t));
    if (!awayHit || !homeHit) continue;

    let score = 10;
    if (air.type === 'LIVE') score += 5;
    if (air.type === 'UPCOMING') score += 3;
    // Prefer English main feed over Spanish / alternate camera feeds
    if (!/\b(spanish|espanol|deportes|alt|skycast|command center|above the rim)\b/i.test(air.name)) {
      score += 4;
    }
    if (gameTs && air.startDateTime) {
      const diffHrs = Math.abs(new Date(air.startDateTime).getTime() - gameTs) / 3600000;
      if (diffHrs <= 1.5) score += 4;
      else if (diffHrs > 8) score -= 6;
    }

    if (score > bestScore) {
      bestScore = score;
      best = air;
    }
  }

  if (!best) return null;
  return {
    playId: best.id,
    title: best.name,
    network: best.network?.shortName || best.network?.name || 'ESPN',
    type: best.type || 'UPCOMING',
    isLive: best.type === 'LIVE',
    startDateTime: best.startDateTime || '',
    tvUrl: `sportscenter://x-callback-url/showWatchStream?playID=${best.id}`,
    webUrl: `https://www.espn.com/watch/player/_/id/${best.id}`
  };
}

/**
 * Enrich a scoreboard's game array with ESPN Watch live `playID` deep links.
 * Runs non-destructively — if the Watch API is unavailable, games are returned untouched.
 */
async function enrichGamesWithEspnWatch(games, sportId, dateHint) {
  if (!Array.isArray(games) || !games.length) return games;
  const espnGames = games.filter(g => !g.isDemo && gameHasEspnBroadcast(g));
  if (!espnGames.length) return games;

  try {
    const airings = await fetchEspnWatchAirings(dateHint || espnGames[0]?.date);
    if (!airings.length) return games;
    for (const g of espnGames) {
      const hit = findMatchingEspnAiring(g, sportId, airings);
      if (hit) {
        g.espnWatch = hit;
      }
    }
  } catch {}
  return games;
}

module.exports = {
  DEFAULT_YTTV_DEEP_LINKS,
  canonicalNetworkKey,
  getDefaultYttvChannelUrl,
  listBuiltInLiveChannels,
  fetchEspnWatchAirings,
  enrichGamesWithEspnWatch
};
