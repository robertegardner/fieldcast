/**
 * ESPN Public MLB Baseball Adapter
 * - Live MLB Scoreboard & Game Summary with R/H/E, inning linescores, B-S-O count,
 *   baserunners (onFirst/onSecond/onThird), pitcher/batter matchup, play-by-play, win prob, and stats
 * - All 30 MLB Teams directory + AL/NL Division grouping (AL East/Central/West, NL East/Central/West)
 * - Rich ticking 4-game MLB Simulation Mode (?mode=demo) for offseason testing!
 */

const ESPN_MLB = 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb';
const MLB_STATS_API = 'https://statsapi.mlb.com/api/v1';
const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;
const MLB_TV_LIVE_TTL_MS = 25000;
const MLB_TV_STATIC_TTL_MS = 10 * 60 * 1000;
const META_TTL_MS = 12 * 60 * 60 * 1000;

const SIM_STARTED_AT = Date.now();

const scoreboardCache = new Map();
const summaryCache = new Map();
const mlbTvScheduleCache = new Map();
let teamMetaCache = { fetchedAt: 0, teams: [], teamDivMap: new Map(), divisions: [] };

const MLB_ABBR_ALIASES = {
  CWS: 'CHW',
  WAS: 'WSH',
  AZ: 'ARI',
  TBR: 'TB',
  SFG: 'SF',
  SDP: 'SD',
  KCR: 'KC',
  OAK: 'ATH'
};

function normMlbAbbr(abbr) {
  const up = String(abbr || '').trim().toUpperCase();
  return MLB_ABBR_ALIASES[up] || up;
}

function toIsoDate(rawDate) {
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const d = s ? new Date(s) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

async function fetchMlbTvSchedule(dateIso) {
  const iso = toIsoDate(dateIso);
  if (!iso) return [];

  const now = Date.now();
  const todayIso = new Date().toISOString().slice(0, 10);
  const ttl = iso === todayIso ? MLB_TV_LIVE_TTL_MS : MLB_TV_STATIC_TTL_MS;
  const cached = mlbTvScheduleCache.get(iso);
  if (cached && (now - cached.fetchedAt) < ttl) return cached.games;

  try {
    const raw = await fetchJson(
      `${MLB_STATS_API}/schedule?sportId=1&date=${encodeURIComponent(iso)}&hydrate=broadcasts,team`,
      7000
    );
    const games = (raw.dates || []).flatMap(d => d.games || []);
    mlbTvScheduleCache.set(iso, { fetchedAt: now, games });
    return games;
  } catch (err) {
    if (cached) return cached.games;
    console.warn('[mlb] MLB.TV Stats API schedule warning:', err.message);
    return [];
  }
}

function buildMlbTvPayload(statsGame) {
  if (!statsGame || !statsGame.gamePk) return null;
  const gamePk = Number(statsGame.gamePk);
  const gameUrl = `https://www.mlb.com/tv/g${gamePk}`;
  const seen = new Set();
  const feeds = [];

  for (const b of (statsGame.broadcasts || [])) {
    if (String(b.type || '').toUpperCase() !== 'TV') continue;
    if (b.availableForStreaming === false) continue;
    const mediaId = String(b.mediaId || b.gameDateBroadcastGuid || '').trim();
    const stateCode = String(b.mediaState?.mediaStateCode || '').toUpperCase();
    const homeAway = String(b.homeAway || (b.isNational ? 'national' : '')).toLowerCase();
    const lang = String(b.language || 'en').toLowerCase();
    const dedupeKey = mediaId || `${b.name || b.callSign}|${homeAway}|${lang}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    feeds.push({
      id: String(b.id || dedupeKey),
      mediaId,
      name: String(b.name || b.callSign || 'MLB.TV').trim(),
      callSign: String(b.callSign || '').trim(),
      homeAway,
      language: lang,
      isNational: Boolean(b.isNational),
      mediaState: stateCode || 'MEDIA_OFF',
      isLive: stateCode === 'MEDIA_ON',
      freeGame: Boolean(b.freeGame || b.freeGameStatus),
      preGameShow: b.preGameShow || '',
      url: mediaId ? `${gameUrl}/v${mediaId}` : gameUrl
    });
  }

  // Sort English home/away feeds cleanly: live first, then English, then home/away
  feeds.sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    const aEn = a.language === 'en' ? 0 : 1;
    const bEn = b.language === 'en' ? 0 : 1;
    if (aEn !== bEn) return aEn - bEn;
    const order = { home: 0, away: 1, national: 2 };
    return (order[a.homeAway] ?? 3) - (order[b.homeAway] ?? 3);
  });

  const isLive = feeds.some(f => f.isLive);
  const hasArchive = feeds.some(f => f.mediaState === 'MEDIA_ARCHIVE');
  const freeGame = feeds.some(f => f.freeGame);
  const preGameShows = feeds.map(f => f.preGameShow).filter(Boolean).sort();
  const preferredFeed = feeds.find(f => f.isLive && f.language === 'en')
    || feeds.find(f => f.isLive)
    || feeds.find(f => f.language === 'en' && f.mediaId)
    || feeds[0]
    || null;

  return {
    gamePk,
    gameUrl,
    liveUrl: preferredFeed?.url || gameUrl,
    isLive,
    hasArchive,
    freeGame,
    preGameShow: preGameShows[0] || '',
    feeds
  };
}

async function enrichGamesWithMlbTv(games, dateHint) {
  if (!Array.isArray(games) || !games.length) return games;
  const iso = toIsoDate(dateHint || games[0]?.date);
  if (!iso) return games;

  const statsGames = await fetchMlbTvSchedule(iso);
  if (!statsGames.length) return games;

  for (const g of games) {
    const aAbbr = normMlbAbbr(g.away?.abbreviation);
    const hAbbr = normMlbAbbr(g.home?.abbreviation);
    const matches = statsGames.filter(sg =>
      normMlbAbbr(sg.teams?.away?.team?.abbreviation) === aAbbr &&
      normMlbAbbr(sg.teams?.home?.team?.abbreviation) === hAbbr
    );
    if (!matches.length) continue;

    // Disambiguate doubleheaders by closest scheduled start timestamp
    let chosen = matches[0];
    if (matches.length > 1 && g.date) {
      const targetTs = new Date(g.date).getTime();
      matches.sort((x, y) =>
        Math.abs(new Date(x.gameDate || 0).getTime() - targetTs) -
        Math.abs(new Date(y.gameDate || 0).getTime() - targetTs)
      );
      chosen = matches[0];
    }

    const mlbTv = buildMlbTvPayload(chosen);
    if (mlbTv) {
      g.mlbTv = mlbTv;
    }
  }
  return games;
}

const SHORT_DIV = {
  'American League East': 'AL East',
  'American League Central': 'AL Central',
  'American League West': 'AL West',
  'National League East': 'NL East',
  'National League Central': 'NL Central',
  'National League West': 'NL West'
};

function ensureHex(color, fallback = '#334155') {
  if (!color) return fallback;
  const cleaned = String(color).replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : fallback;
}

async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'FieldCast/1.1 (Homelab Live Sports Viewer)',
        'Accept': 'application/json'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ESPN`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeBroadcasts(broadcasts) {
  const names = new Set();
  for (const b of broadcasts || []) {
    if (Array.isArray(b.names)) b.names.forEach(n => n && names.add(String(n).trim()));
    if (b.media?.shortName) names.add(String(b.media.shortName).trim());
  }
  return Array.from(names);
}

async function ensureTeamMeta() {
  const now = Date.now();
  if (teamMetaCache.teams.length && (now - teamMetaCache.fetchedAt) < META_TTL_MS) {
    return teamMetaCache;
  }

  const teamDivMap = new Map();
  const divisions = [];

  try {
    const grp = await fetchJson(`${ESPN_MLB}/groups`);
    for (const league of (grp.groups || [])) {
      for (const div of (league.children || [])) {
        const shortName = SHORT_DIV[div.name] || div.name || div.abbreviation || '';
        if (shortName && !divisions.some(d => d.shortName === shortName)) {
          divisions.push({ name: div.name || shortName, shortName });
        }
        for (const t of (div.teams || [])) {
          if (t?.id) teamDivMap.set(String(t.id), { name: div.name || shortName, shortName });
        }
      }
    }
  } catch (err) {
    console.warn('[mlb] Groups fetch warning:', err.message);
  }

  let teams = [];
  try {
    const raw = await fetchJson(`${ESPN_MLB}/teams?limit=50`);
    const list = raw.sports?.[0]?.leagues?.[0]?.teams || [];
    teams = list.map(entry => {
      const t = entry.team || entry;
      const tid = String(t.id || '');
      const div = teamDivMap.get(tid);
      return {
        id: tid,
        sport: 'mlb',
        abbreviation: t.abbreviation || '',
        displayName: t.displayName || t.shortDisplayName || t.name || '',
        shortDisplayName: t.shortDisplayName || t.name || '',
        name: t.name || '',
        location: t.location || '',
        color: ensureHex(t.color, '#1e3a5f'),
        alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
        logo: t.logos?.[0]?.href || t.logo || '',
        conference: div?.shortName || '',
        conferenceFull: div?.name || ''
      };
    }).filter(t => t.id && t.displayName);
    teams.sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (err) {
    console.warn('[mlb] Teams fetch warning:', err.message);
  }

  teamMetaCache = { fetchedAt: now, teams, teamDivMap, divisions };
  return teamMetaCache;
}

function normalizeTeam(comp, teamDivMap) {
  const t = comp?.team || {};
  const tid = String(comp?.id || t.id || '');
  const isHome = comp?.homeAway === 'home';
  const overallRec = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall');
  const div = teamDivMap.get(tid);

  const linescores = Array.isArray(comp?.linescores) && comp.linescores.length
    ? comp.linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0))
    : [];

  return {
    id: tid,
    name: t.name || t.shortDisplayName || t.abbreviation || '',
    shortDisplayName: t.shortDisplayName || t.name || '',
    displayName: t.displayName || t.shortDisplayName || t.name || '',
    abbreviation: t.abbreviation || 'TBD',
    location: t.location || '',
    color: ensureHex(t.color, isHome ? '#1d4ed8' : '#b91c1c'),
    alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
    logo: t.logo || t.logos?.[0]?.href || '',
    score: Number(comp?.score ?? 0),
    hits: Number(comp?.hits ?? 0),
    errors: Number(comp?.errors ?? 0),
    record: overallRec?.summary || '',
    conference: div?.shortName || '',
    linescores,
    timeouts: 0,
    winner: Boolean(comp?.winner)
  };
}

function classifyBaseballPlay(p) {
  const typeTxt = (p?.type?.text || '').toLowerCase();
  const txt = (p?.text || '').toLowerCase();
  if (typeTxt.includes('home run') || txt.includes('homered') || txt.includes('home run')) return 'home_run';
  if (typeTxt.includes('triple') || txt.includes('tripled')) return 'triple';
  if (typeTxt.includes('double') || txt.includes('doubled')) return 'double';
  if (typeTxt.includes('single') || txt.includes('singled')) return 'single';
  if (typeTxt.includes('strikeout') || txt.includes('struck out')) return 'strikeout';
  if (typeTxt.includes('walk') || txt.includes('walked')) return 'walk';
  if (typeTxt.includes('stolen base') || txt.includes('stole')) return 'steal';
  if (p?.scoringPlay) return 'scoring';
  if (typeTxt.includes('out') || txt.includes('grounded out') || txt.includes('flied out') || txt.includes('lined out')) return 'out';
  return 'other';
}

function normalizeEvent(ev, teamDivMap) {
  const comp = ev?.competitions?.[0] || {};
  const competitors = comp.competitors || [];
  const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
  const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

  const home = normalizeTeam(homeComp, teamDivMap);
  const away = normalizeTeam(awayComp, teamDivMap);

  const st = ev?.status || comp?.status || {};
  const stType = st.type || {};
  const state = stType.state || 'pre';
  const sitRaw = comp.situation || null;

  let situation = null;
  if (sitRaw && state === 'in') {
    const balls = Number(sitRaw.balls ?? 0);
    const strikes = Number(sitRaw.strikes ?? 0);
    const outs = Number(sitRaw.outs ?? 0);
    const shortDetail = stType.shortDetail || stType.detail || '';
    const isTop = /^top/i.test(shortDetail);
    situation = {
      balls,
      strikes,
      outs,
      onFirst: Boolean(sitRaw.onFirst),
      onSecond: Boolean(sitRaw.onSecond),
      onThird: Boolean(sitRaw.onThird),
      inningHalf: isTop ? 'top' : (/^bot/i.test(shortDetail) ? 'bottom' : 'mid'),
      pitcher: sitRaw.pitcher?.athlete ? {
        name: sitRaw.pitcher.athlete.shortName || sitRaw.pitcher.athlete.displayName || '',
        summary: sitRaw.pitcher.summary || ''
      } : null,
      batter: sitRaw.batter?.athlete ? {
        name: sitRaw.batter.athlete.shortName || sitRaw.batter.athlete.displayName || '',
        summary: sitRaw.batter.summary || ''
      } : null,
      downDistanceText: `${balls}-${strikes} · ${outs} Out${outs === 1 ? '' : 's'}`,
      shortDownDistanceText: `${balls}-${strikes}, ${outs} Out`,
      possessionSide: isTop ? 'away' : 'home',
      isRedZone: Boolean((sitRaw.onSecond || sitRaw.onThird)), // Runner in scoring position!
      lastPlayText: sitRaw.lastPlay?.text || ''
    };
  }

  const conferences = Array.from(new Set([away.conference, home.conference].filter(Boolean)));
  const oddsRaw = comp.odds?.[0];

  return {
    id: String(ev.id),
    sport: 'mlb',
    sportType: 'baseball',
    isDemo: false,
    shortName: ev.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
    name: ev.name || `${away.displayName} at ${home.displayName}`,
    date: ev.date || '',
    week: 'MLB',
    conferences,
    isRanked: false,
    topRank: null,
    status: {
      state,
      detail: stType.detail || stType.description || '',
      shortDetail: stType.shortDetail || stType.detail || '',
      clock: '',
      period: Number(st.period || 0),
      isHalftime: false,
      isFinal: Boolean(stType.completed)
    },
    away,
    home,
    situation,
    broadcasts: normalizeBroadcasts(comp.broadcasts),
    venue: comp.venue ? {
      name: comp.venue.fullName || '',
      city: comp.venue.address?.city || '',
      state: comp.venue.address?.state || '',
      indoor: Boolean(comp.venue.indoor)
    } : null,
    weather: ev.weather ? {
      displayValue: ev.weather.displayValue || '',
      temperature: ev.weather.temperature ?? null
    } : null,
    odds: oddsRaw ? {
      details: oddsRaw.details || '',
      overUnder: oddsRaw.overUnder ?? null
    } : null
  };
}

// ======================== MLB OFFSEASON LIVE SIMULATOR ========================

function buildDemoGames() {
  const elapsed = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
  const step = Math.floor(elapsed / 8) % 6;

  const specs = [
    {
      id: 'sim-mlb-nyy-bos',
      away: { id: '10', abbreviation: 'NYY', name: 'Yankees', shortDisplayName: 'Yankees', displayName: 'New York Yankees', color: '#132448', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/nyy.png', record: '62-41', conference: 'AL East' },
      home: { id: '2', abbreviation: 'BOS', name: 'Red Sox', shortDisplayName: 'Red Sox', displayName: 'Boston Red Sox', color: '#bd3039', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/bos.png', record: '58-45', conference: 'AL East' },
      broadcast: 'ESPN', venue: 'Fenway Park', baseA: 4, baseH: 3, inning: 8, half: 'bottom',
      pitcher: { name: 'L. Weaver', summary: '1.1 IP, 2 K' }, batter: { name: 'R. Devers', summary: '2-3, HR, 2 RBI' }
    },
    {
      id: 'sim-mlb-lad-sd',
      away: { id: '19', abbreviation: 'LAD', name: 'Dodgers', shortDisplayName: 'Dodgers', displayName: 'Los Angeles Dodgers', color: '#005a9c', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/lad.png', record: '66-38', conference: 'NL West' },
      home: { id: '25', abbreviation: 'SD', name: 'Padres', shortDisplayName: 'Padres', displayName: 'San Diego Padres', color: '#2f241d', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/sd.png', record: '60-44', conference: 'NL West' },
      broadcast: 'FOX', venue: 'Petco Park', baseA: 3, baseH: 3, inning: 9, half: 'top',
      pitcher: { name: 'R. Suarez', summary: '0.2 IP, 1 K' }, batter: { name: 'S. Ohtani', summary: '2-4, 2B, R' }
    },
    {
      id: 'sim-mlb-phi-atl',
      away: { id: '22', abbreviation: 'PHI', name: 'Phillies', shortDisplayName: 'Phillies', displayName: 'Philadelphia Phillies', color: '#e81828', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/phi.png', record: '64-39', conference: 'NL East' },
      home: { id: '15', abbreviation: 'ATL', name: 'Braves', shortDisplayName: 'Braves', displayName: 'Atlanta Braves', color: '#13274f', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/atl.png', record: '59-43', conference: 'NL East' },
      broadcast: 'TBS', venue: 'Truist Park', baseA: 2, baseH: 1, inning: 7, half: 'bottom',
      pitcher: { name: 'J. Hoffman', summary: '0.1 IP, 1 K' }, batter: { name: 'R. Acuna Jr.', summary: '1-3, SB' }
    },
    {
      id: 'sim-mlb-hou-tex',
      away: { id: '18', abbreviation: 'HOU', name: 'Astros', shortDisplayName: 'Astros', displayName: 'Houston Astros', color: '#eb6e1f', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/hou.png', record: '57-46', conference: 'AL West' },
      home: { id: '13', abbreviation: 'TEX', name: 'Rangers', shortDisplayName: 'Rangers', displayName: 'Texas Rangers', color: '#003278', logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/tex.png', record: '55-48', conference: 'AL West' },
      broadcast: 'FS1', venue: 'Globe Life Field', baseA: 5, baseH: 4, inning: 8, half: 'top',
      pitcher: { name: 'K. Yates', summary: '0.2 IP, 2 K' }, batter: { name: 'Y. Alvarez', summary: '2-3, HR, 3 RBI' }
    }
  ];

  const script = [
    { kind: 'walk', b: 3, s: 2, o: 0, b1: true, b2: false, b3: false, runs: 0, text: 'works a full-count walk to put the tying run on 1st base.' },
    { kind: 'single', b: 1, s: 1, o: 0, b1: true, b2: true, b3: false, runs: 0, text: 'lines a sharp single into right field! Runners on 1st and 2nd, nobody out.' },
    { kind: 'strikeout', b: 2, s: 2, o: 1, b1: true, b2: true, b3: false, runs: 0, text: 'struck out swinging on a 99 mph high fastball. 1 out.' },
    { kind: 'double', b: 1, s: 0, o: 1, b1: false, b2: true, b3: true, runs: 1, text: 'rips a ground-rule double into the left-center gap! 1 run scores, runners at 2nd & 3rd!' },
    { kind: 'out', b: 0, s: 1, o: 2, b1: false, b2: true, b3: true, runs: 0, text: 'pops out to shortstop in shallow left. 2 outs, runners hold at 2nd & 3rd.' },
    { kind: 'home_run', b: 2, s: 1, o: 2, b1: false, b2: false, b3: false, runs: 3, text: 'HOME RUN! Crushes a 424-foot three-run blast deep over the right-field wall!' }
  ];

  return specs.map(sp => {
    const isTop = sp.half === 'top';
    let aScore = sp.baseA;
    let hScore = sp.baseH;
    let aHits = 7;
    let hHits = 6;
    const plays = [];

    for (let i = 0; i <= step; i++) {
      const sc = script[i];
      if (sc.runs > 0) {
        if (isTop) aScore += sc.runs;
        else hScore += sc.runs;
      }
      if (['single', 'double', 'home_run'].includes(sc.kind)) {
        if (isTop) aHits += 1;
        else hHits += 1;
      }
      const battingTeam = isTop ? sp.away : sp.home;
      plays.push({
        id: `${sp.id}-p-${i}`,
        sequence: i + 1,
        text: `${battingTeam.shortDisplayName} ${sc.text}`,
        playKind: sc.kind,
        typeText: sc.kind.replace('_', ' ').toUpperCase(),
        statYardage: sc.runs,
        scoringPlay: sc.runs > 0,
        scoreValue: sc.runs,
        period: sp.inning,
        inningHalf: sp.half,
        clock: `${isTop ? 'Top' : 'Bot'} ${sp.inning}`,
        awayScore: aScore,
        homeScore: hScore,
        outs: sc.o,
        downDistanceText: `${sc.b}-${sc.s} · ${sc.o} Out${sc.o === 1 ? '' : 's'}`
      });
    }

    const cur = script[step];
    const lastPlay = plays[plays.length - 1];
    const innLabel = `${isTop ? 'Top' : 'Bot'} ${sp.inning}${['st', 'nd', 'rd'][sp.inning - 1] || 'th'}`;

    const awayLs = [1, 0, 1, 0, 2, 0, 0, isTop ? aScore - sp.baseA : 0];
    const homeLs = [0, 1, 0, 2, 0, 0, 0, !isTop ? hScore - sp.baseH : 0];

    const game = {
      id: sp.id,
      sport: 'mlb',
      sportType: 'baseball',
      isDemo: true,
      shortName: `${sp.away.abbreviation} @ ${sp.home.abbreviation}`,
      name: `${sp.away.displayName} at ${sp.home.displayName}`,
      date: new Date().toISOString(),
      week: 'MLB Simulation',
      conferences: Array.from(new Set([sp.away.conference, sp.home.conference])),
      isRanked: false,
      topRank: null,
      status: {
        state: 'in',
        detail: innLabel,
        shortDetail: innLabel,
        clock: `${cur.b}-${cur.s}`,
        period: sp.inning,
        isHalftime: false,
        isFinal: false
      },
      away: { ...sp.away, score: aScore, hits: aHits, errors: 0, linescores: awayLs, timeouts: 0, winner: false },
      home: { ...sp.home, score: hScore, hits: hHits, errors: 1, linescores: homeLs, timeouts: 0, winner: false },
      situation: {
        balls: cur.b,
        strikes: cur.s,
        outs: cur.o,
        onFirst: cur.b1,
        onSecond: cur.b2,
        onThird: cur.b3,
        inningHalf: sp.half,
        pitcher: sp.pitcher,
        batter: sp.batter,
        downDistanceText: `${cur.b}-${cur.s} · ${cur.o} Out${cur.o === 1 ? '' : 's'}`,
        shortDownDistanceText: `${cur.b}-${cur.s}, ${cur.o} Out`,
        possessionSide: isTop ? 'away' : 'home',
        isRedZone: Boolean(cur.b2 || cur.b3),
        lastPlayText: lastPlay.text
      },
      broadcasts: [sp.broadcast, 'MLB.TV'],
      mlbTv: {
        gamePk: 745000 + sp.away.abbreviation.charCodeAt(0),
        gameUrl: 'https://www.mlb.com/live-stream-games',
        liveUrl: 'https://www.mlb.com/live-stream-games',
        isLive: true,
        hasArchive: false,
        freeGame: sp.away.abbreviation === 'NYY',
        preGameShow: '',
        feeds: [
          {
            id: `${sp.id}-home`,
            mediaId: '',
            name: `${sp.home.shortDisplayName} TV`,
            callSign: sp.home.abbreviation,
            homeAway: 'home',
            language: 'en',
            mediaState: 'MEDIA_ON',
            isLive: true,
            freeGame: sp.away.abbreviation === 'NYY',
            url: 'https://www.mlb.com/live-stream-games'
          },
          {
            id: `${sp.id}-away`,
            mediaId: '',
            name: `${sp.away.shortDisplayName} TV`,
            callSign: sp.away.abbreviation,
            homeAway: 'away',
            language: 'en',
            mediaState: 'MEDIA_ON',
            isLive: true,
            freeGame: sp.away.abbreviation === 'NYY',
            url: 'https://www.mlb.com/live-stream-games'
          }
        ]
      },
      venue: { name: sp.venue, indoor: false },
      weather: { displayValue: '74°F · Clear', temperature: 74 },
      odds: null
    };

    return { game, plays, innLabel };
  });
}

async function getScoreboard({ mode = 'live', dates = null } = {}) {
  if (mode === 'demo') {
    const sim = buildDemoGames();
    return {
      sport: 'mlb',
      sportType: 'baseball',
      mode: 'demo',
      week: 'MLB Live Simulation',
      date: dates || '',
      updatedAt: new Date().toISOString(),
      conferences: Array.from(new Set(sim.flatMap(s => s.game.conferences))).sort(),
      games: sim.map(s => s.game)
    };
  }

  const cacheKey = dates || 'today';
  const now = Date.now();
  const cached = scoreboardCache.get(cacheKey);
  if (cached && (now - cached.fetchedAt) < SCOREBOARD_TTL_MS) return cached.data;

  const meta = await ensureTeamMeta();
  const url = dates
    ? `${ESPN_MLB}/scoreboard?dates=${encodeURIComponent(dates)}`
    : `${ESPN_MLB}/scoreboard`;

  try {
    const raw = await fetchJson(url);
    const games = (raw.events || []).map(ev => normalizeEvent(ev, meta.teamDivMap));
    const dayLabel = raw.day?.date || dates || '';
    await enrichGamesWithMlbTv(games, dayLabel);

    const stateOrder = { in: 0, pre: 1, post: 2 };
    games.sort((a, b) => {
      const sa = stateOrder[a.status.state] ?? 3;
      const sb = stateOrder[b.status.state] ?? 3;
      if (sa !== sb) return sa - sb;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });

    const result = {
      sport: 'mlb',
      sportType: 'baseball',
      mode: 'live',
      season: String(raw.season?.year || ''),
      week: dayLabel ? `MLB · ${dayLabel}` : 'MLB Offseason',
      date: dayLabel,
      updatedAt: new Date().toISOString(),
      conferences: Array.from(new Set(games.flatMap(g => g.conferences))).sort(),
      games
    };
    scoreboardCache.set(cacheKey, { data: result, fetchedAt: now });
    return result;
  } catch (err) {
    if (cached) return { ...cached.data, stale: true, error: err.message };
    throw err;
  }
}

async function getGameSummary(eventId, { mode = 'live', dates = null } = {}) {
  if (mode === 'demo' || String(eventId).startsWith('sim-')) {
    const sim = buildDemoGames();
    const hit = sim.find(s => s.game.id === eventId) || sim[0];
    const battingColor = hit.game.situation.possessionSide === 'home' ? hit.game.home.color : hit.game.away.color;
    const battingAbbr = hit.game.situation.possessionSide === 'home' ? hit.game.home.abbreviation : hit.game.away.abbreviation;

    return {
      mode: 'demo',
      sportType: 'baseball',
      updatedAt: new Date().toISOString(),
      game: hit.game,
      plays: hit.plays,
      drives: {
        current: {
          id: 'cur-inning',
          description: `${hit.plays.length} at-bats`,
          teamAbbr: hit.innLabel,
          result: hit.innLabel,
          plays: hit.plays
        },
        previous: []
      },
      scoringPlays: hit.plays.filter(p => p.scoringPlay).map(p => ({
        id: p.id,
        text: p.text,
        clock: p.clock,
        period: p.period,
        teamAbbr: battingAbbr,
        teamColor: battingColor,
        awayScore: p.awayScore,
        homeScore: p.homeScore
      })),
      winProbability: Array.from({ length: 10 }, (_, i) => {
        const hp = Math.max(0.12, Math.min(0.88, 0.48 + Math.sin(i * 0.7) * 0.16));
        return { playId: `wp-${i}`, homeWinPct: hp, awayWinPct: 1 - hp };
      }),
      teamStats: [
        { label: 'Runs', away: String(hit.game.away.score), home: String(hit.game.home.score) },
        { label: 'Hits', away: String(hit.game.away.hits), home: String(hit.game.home.hits) },
        { label: 'Errors', away: String(hit.game.away.errors), home: String(hit.game.home.errors) },
        { label: 'Home Runs', away: '1', home: hit.plays.some(p => p.playKind === 'home_run') ? '2' : '1' },
        { label: 'Strikeouts', away: '8', home: '7' },
        { label: 'Walks', away: '3', home: '4' }
      ],
      leaders: []
    };
  }

  const now = Date.now();
  const cached = summaryCache.get(eventId);
  if (cached && (now - cached.fetchedAt) < SUMMARY_TTL_MS) return cached.data;

  const meta = await ensureTeamMeta();
  try {
    const [raw, sb] = await Promise.all([
      fetchJson(`${ESPN_MLB}/summary?event=${encodeURIComponent(eventId)}`),
      getScoreboard({ mode: 'live', dates }).catch(() => null)
    ]);

    const comp = raw.header?.competitions?.[0] || {};
    const competitors = comp.competitors || [];
    const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
    const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

    const sbGame = sb?.games?.find(g => g.id === String(eventId));
    const home = sbGame ? { ...sbGame.home } : normalizeTeam(homeComp, meta.teamDivMap);
    const away = sbGame ? { ...sbGame.away } : normalizeTeam(awayComp, meta.teamDivMap);

    // Keep meaningful at-bat / play outcome events (skip raw individual pitch calls for clean play-by-play)
    const rawPlays = (raw.plays || []).filter(p => p.text && (!p.pitchCoordinate || p.scoringPlay || p.atBatId || /out|single|double|triple|home run|walk|stole|score|error/i.test(p.text)));
    const plays = rawPlays.slice(-200).map((p, idx) => {
      const half = (p.period?.type || '').toLowerCase() === 'top' ? 'top' : 'bottom';
      const num = Number(p.period?.number || 1);
      return {
        id: String(p.id || `mlb-p-${idx}`),
        sequence: Number(p.sequenceNumber || idx + 1),
        text: (p.text || '').trim(),
        playKind: classifyBaseballPlay(p),
        typeText: p.type?.text || '',
        statYardage: Number(p.scoreValue || 0),
        scoringPlay: Boolean(p.scoringPlay),
        scoreValue: Number(p.scoreValue || 0),
        period: num,
        inningHalf: half,
        clock: `${half === 'top' ? 'Top' : 'Bot'} ${num}`,
        awayScore: Number(p.awayScore ?? 0),
        homeScore: Number(p.homeScore ?? 0),
        outs: Number(p.outs ?? 0),
        downDistanceText: p.scoringPlay ? `${away.abbreviation} ${p.awayScore} - ${home.abbreviation} ${p.homeScore}` : ''
      };
    });

    // Group by inning
    const innMap = new Map();
    for (const p of plays) {
      const k = `${p.period}-${p.inningHalf}`;
      if (!innMap.has(k)) innMap.set(k, { label: `${p.inningHalf === 'top' ? 'Top' : 'Bot'} ${p.period}`, plays: [] });
      innMap.get(k).plays.push(p);
    }
    const innList = Array.from(innMap.entries()).map(([k, v]) => ({
      id: `inn-${k}`,
      description: `${v.plays.length} plays`,
      teamAbbr: v.label,
      result: v.label,
      plays: v.plays
    }));

    const currentDrive = innList.length ? innList[innList.length - 1] : null;
    const previousDrives = innList.length > 1 ? innList.slice(0, -1).reverse() : [];

    const game = sbGame || {
      id: String(eventId),
      sport: 'mlb',
      sportType: 'baseball',
      isDemo: false,
      shortName: `${away.abbreviation} @ ${home.abbreviation}`,
      name: `${away.displayName} at ${home.displayName}`,
      date: comp.date || '',
      week: 'MLB',
      conferences: Array.from(new Set([away.conference, home.conference].filter(Boolean))),
      status: {
        state: comp.status?.type?.state || 'pre',
        detail: comp.status?.type?.detail || '',
        shortDetail: comp.status?.type?.shortDetail || '',
        clock: '',
        period: Number(comp.status?.period || 0)
      },
      away,
      home,
      situation: null,
      broadcasts: normalizeBroadcasts(raw.broadcasts || comp.broadcasts),
      venue: raw.gameInfo?.venue ? { name: raw.gameInfo.venue.fullName || '' } : null,
      weather: null,
      odds: null
    };

    const scoringPlays = plays.filter(p => p.scoringPlay).map(p => ({
      id: p.id,
      text: p.text,
      clock: p.clock,
      period: p.period,
      teamAbbr: p.inningHalf === 'top' ? away.abbreviation : home.abbreviation,
      teamColor: p.inningHalf === 'top' ? away.color : home.color,
      awayScore: p.awayScore,
      homeScore: p.homeScore
    }));

    const winProbability = (raw.winprobability || []).map(wp => ({
      playId: String(wp.playId || ''),
      homeWinPct: Number(wp.homeWinPercentage ?? 0.5),
      awayWinPct: 1 - Number(wp.homeWinPercentage ?? 0.5)
    }));

    const teamStats = [
      { label: 'Runs', away: String(away.score), home: String(home.score) },
      { label: 'Hits', away: String(away.hits), home: String(home.hits) },
      { label: 'Errors', away: String(away.errors), home: String(home.errors) }
    ];

    const summary = {
      mode: 'live',
      sportType: 'baseball',
      updatedAt: new Date().toISOString(),
      game,
      plays,
      drives: { current: currentDrive, previous: previousDrives },
      scoringPlays,
      winProbability,
      teamStats,
      leaders: []
    };

    summaryCache.set(eventId, { data: summary, fetchedAt: now });
    return summary;
  } catch (err) {
    if (cached) return { ...cached.data, stale: true, error: err.message };
    throw err;
  }
}

async function getTeams() {
  const meta = await ensureTeamMeta();
  return {
    sport: 'mlb',
    conferences: meta.divisions,
    teams: meta.teams
  };
}

module.exports = {
  id: 'mlb',
  name: 'MLB',
  displayName: 'MLB Baseball',
  sportType: 'baseball',
  supported: true,
  getScoreboard,
  getGameSummary,
  getTeams
};
