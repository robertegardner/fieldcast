/**
 * ESPN Public NHL Hockey Adapter
 * Features:
 *  - Live NHL scoreboard, period linescores (P1/P2/P3/OT), broadcasts, and full team directory
 *  - Real 200x85ft ice rink play coordinates (x: -100..100, y: -42.5..42.5) for shot charts & goals
 *  - Team stats (Shots on Goal, Hits, Faceoff %, PIM, Power Play, Blocked Shots) & leaders
 *  - Built-in live ticking NHL simulation mode (?mode=demo)
 */

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl';
const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;
const META_TTL_MS = 12 * 60 * 60 * 1000;
const SIM_STARTED_AT = Date.now();

const scoreboardCache = new Map();
const summaryCache = new Map();
let teamMetaCache = { fetchedAt: 0, teams: [] };

function ensureHex(color, fallback = '#334155') {
  if (!color) return fallback;
  const cleaned = String(color).replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : fallback;
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'FieldCast/1.12 (Homelab Live Sports Viewer)',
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

function parseLinescores(linescores) {
  if (!Array.isArray(linescores) || !linescores.length) return [0, 0, 0];
  return linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0));
}

function normalizeCompetitor(comp) {
  const t = comp?.team || {};
  const stats = comp?.statistics || [];
  const findStat = name => stats.find(s => String(s.name || '').toLowerCase() === name)?.displayValue;
  const overallRec = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall')?.summary || '';
  return {
    id: String(t.id || ''),
    name: t.name || t.shortDisplayName || t.abbreviation || '',
    shortDisplayName: t.shortDisplayName || t.name || '',
    displayName: t.displayName || t.name || '',
    abbreviation: t.abbreviation || '',
    location: t.location || '',
    color: ensureHex(t.color, '#1e40af'),
    alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
    logo: t.logo || t.logos?.[0]?.href || '',
    record: overallRec,
    score: Number(comp?.score ?? 0),
    linescores: parseLinescores(comp?.linescores),
    shotsOnGoal: Number(findStat('shots') ?? findStat('shotsongoal') ?? 0),
    winner: Boolean(comp?.winner)
  };
}

function normalizeEvent(ev) {
  const comp = ev?.competitions?.[0] || {};
  const awayComp = (comp.competitors || []).find(c => c.homeAway === 'away') || comp.competitors?.[1] || {};
  const homeComp = (comp.competitors || []).find(c => c.homeAway === 'home') || comp.competitors?.[0] || {};
  const st = comp.status || ev.status || {};
  const stType = st.type || {};
  const period = Number(st.period || 0);
  const periodLabel = period === 1 ? '1st' : period === 2 ? '2nd' : period === 3 ? '3rd' : period > 3 ? `OT${period - 3 > 1 ? period - 3 : ''}` : '';

  return {
    id: String(ev.id || ''),
    sport: 'nhl',
    sportType: 'hockey',
    isDemo: false,
    shortName: ev.shortName || '',
    name: ev.name || '',
    date: ev.date || '',
    status: {
      state: stType.state || 'pre',
      detail: stType.detail || stType.description || 'Scheduled',
      shortDetail: stType.shortDetail || stType.detail || 'Scheduled',
      clock: st.displayClock || '0:00',
      period,
      periodLabel,
      isHalftime: false,
      isFinal: Boolean(stType.completed) || stType.state === 'post'
    },
    away: normalizeCompetitor(awayComp),
    home: normalizeCompetitor(homeComp),
    situation: {
      downDistanceText: periodLabel ? `${periodLabel} Period · ${st.displayClock || ''}` : (stType.shortDetail || ''),
      shortDownDistanceText: stType.shortDetail || ''
    },
    broadcasts: normalizeBroadcasts(comp.broadcasts),
    venue: comp.venue?.fullName || ''
  };
}

function buildDemoGames() {
  const elapsedSec = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
  const tick = Math.floor(elapsedSec / 6);
  const clockSec = Math.max(0, 825 - (elapsedSec % 825));
  const mm = Math.floor(clockSec / 60);
  const ss = String(clockSec % 60).padStart(2, '0');
  const clockStr = `${mm}:${ss}`;

  const demoPlays1 = [
    { id: 'nhl-p1', period: 1, clock: '14:22', teamId: '13', type: 'Goal', scoringPlay: true, x: 76, y: 8, text: 'GOAL! Artemi Panarin wrist shot beats the goalie blocker side (1-0 NYR).' },
    { id: 'nhl-p2', period: 1, clock: '08:11', teamId: '1', type: 'Shot', scoringPlay: false, x: -68, y: -14, text: 'David Pastrnak one-timer from the left circle saved by Igor Shesterkin.' },
    { id: 'nhl-p3', period: 2, clock: '16:45', teamId: '1', type: 'Goal', scoringPlay: true, x: -81, y: -4, text: 'GOAL! David Pastrnak power-play slap shot roofed top shelf (1-1).' },
    { id: 'nhl-p4', period: 2, clock: '11:03', teamId: '13', type: 'Shot', scoringPlay: false, x: 62, y: 20, text: 'Adam Fox point shot deflected wide right.' },
    { id: 'nhl-p5', period: 2, clock: '04:19', teamId: '13', type: 'Goal', scoringPlay: true, x: 83, y: -6, text: 'GOAL! Mika Zibanejad redirects a cross-ice feed in front of the crease (2-1 NYR).' },
    { id: 'nhl-p6', period: 3, clock: '15:30', teamId: '1', type: 'Goal', scoringPlay: true, x: -74, y: 12, text: 'GOAL! Brad Marchand snaps a quick wrister through traffic (2-2).' },
    { id: 'nhl-p7', period: 3, clock: '11:52', teamId: '13', type: 'Shot', scoringPlay: false, x: 71, y: -18, text: 'Chris Kreider tip-in from the slot kicked aside by Jeremy Swayman.' },
    { id: 'nhl-p8', period: 3, clock: clockStr, teamId: '13', type: 'Goal', scoringPlay: true, x: 79, y: 5, text: 'GOAL! Vincent Trocheck buries the rebound off the pad! (3-2 NYR)' }
  ];

  const visibleCount = Math.min(demoPlays1.length, 4 + (tick % (demoPlays1.length - 3)));
  const plays = demoPlays1.slice(0, visibleCount);
  const awayGoals = plays.filter(p => p.scoringPlay && p.teamId === '13').length;
  const homeGoals = plays.filter(p => p.scoringPlay && p.teamId === '1').length;

  const g1 = {
    id: 'demo-nhl-1',
    sport: 'nhl',
    sportType: 'hockey',
    isDemo: true,
    shortName: 'NYR @ BOS',
    name: 'New York Rangers at Boston Bruins',
    date: new Date().toISOString(),
    status: {
      state: 'in',
      detail: `${clockStr} - 3rd`,
      shortDetail: `${clockStr} - 3rd`,
      clock: clockStr,
      period: 3,
      periodLabel: '3rd',
      isHalftime: false,
      isFinal: false
    },
    away: {
      id: '13', name: 'Rangers', shortDisplayName: 'Rangers', displayName: 'New York Rangers',
      abbreviation: 'NYR', location: 'New York', color: '#0038a8', alternateColor: '#ce1126',
      logo: 'https://a.espncdn.com/i/teamlogos/nhl/500/nyr.png', record: '34-16-4',
      score: awayGoals, linescores: [1, Math.max(0, awayGoals - 2), Math.max(0, awayGoals - 1)],
      shotsOnGoal: 28 + (tick % 6), winner: false
    },
    home: {
      id: '1', name: 'Bruins', shortDisplayName: 'Bruins', displayName: 'Boston Bruins',
      abbreviation: 'BOS', location: 'Boston', color: '#ffb81c', alternateColor: '#111111',
      logo: 'https://a.espncdn.com/i/teamlogos/nhl/500/bos.png', record: '32-17-6',
      score: homeGoals, linescores: [0, 1, Math.max(0, homeGoals - 1)],
      shotsOnGoal: 26 + (tick % 5), winner: false
    },
    situation: {
      downDistanceText: `3rd Period · ${clockStr} · Even Strength`,
      shortDownDistanceText: `${clockStr} - 3rd`
    },
    broadcasts: ['ESPN', 'TNT'],
    venue: 'TD Garden',
    shots: plays.map(p => ({ ...p })),
    lastPlay: plays[plays.length - 1]
  };

  const g2 = {
    id: 'demo-nhl-2',
    sport: 'nhl',
    sportType: 'hockey',
    isDemo: true,
    shortName: 'EDM @ COL',
    name: 'Edmonton Oilers at Colorado Avalanche',
    date: new Date().toISOString(),
    status: {
      state: 'in',
      detail: '07:42 - 2nd',
      shortDetail: '07:42 - 2nd',
      clock: '07:42',
      period: 2,
      periodLabel: '2nd',
      isHalftime: false,
      isFinal: false
    },
    away: {
      id: '6', name: 'Oilers', shortDisplayName: 'Oilers', displayName: 'Edmonton Oilers',
      abbreviation: 'EDM', location: 'Edmonton', color: '#ff4c00', alternateColor: '#041e42',
      logo: 'https://a.espncdn.com/i/teamlogos/nhl/500/edm.png', record: '35-15-3',
      score: 3, linescores: [2, 1, 0], shotsOnGoal: 22, winner: false
    },
    home: {
      id: '17', name: 'Avalanche', shortDisplayName: 'Avalanche', displayName: 'Colorado Avalanche',
      abbreviation: 'COL', location: 'Colorado', color: '#6f263d', alternateColor: '#236192',
      logo: 'https://a.espncdn.com/i/teamlogos/nhl/500/col.png', record: '33-16-5',
      score: 3, linescores: [1, 2, 0], shotsOnGoal: 24, winner: false
    },
    situation: {
      downDistanceText: '2nd Period · 07:42 · EDM Power Play (1:18)',
      shortDownDistanceText: '07:42 - 2nd'
    },
    broadcasts: ['ESPN+'],
    venue: 'Ball Arena',
    shots: [
      { id: 'nhl2-1', period: 1, clock: '16:10', teamId: '6', type: 'Goal', scoringPlay: true, x: 82, y: 3, text: 'GOAL! Connor McDavid breakaway backhand shelf.' },
      { id: 'nhl2-2', period: 1, clock: '09:44', teamId: '17', type: 'Goal', scoringPlay: true, x: -72, y: -12, text: 'GOAL! Nathan MacKinnon wrist shot from the high slot.' },
      { id: 'nhl2-3', period: 2, clock: '12:15', teamId: '17', type: 'Goal', scoringPlay: true, x: -64, y: 18, text: 'GOAL! Cale Makar slapshot through a screen.' }
    ],
    lastPlay: { text: 'GOAL! Cale Makar slapshot through a screen.' }
  };

  return { games: [g1, g2], playsByGame: { [g1.id]: plays, [g2.id]: g2.shots } };
}

async function getTeams() {
  const now = Date.now();
  if (teamMetaCache.teams.length && (now - teamMetaCache.fetchedAt) < META_TTL_MS) {
    return { sport: 'nhl', teams: teamMetaCache.teams, conferences: [] };
  }
  const raw = await fetchJson(`${BASE}/teams?limit=50`);
  const list = raw?.sports?.[0]?.leagues?.[0]?.teams || [];
  const teams = list.map(entry => {
    const t = entry.team || entry;
    return {
      id: String(t.id || ''),
      displayName: t.displayName || t.name || '',
      shortDisplayName: t.shortDisplayName || t.name || '',
      abbreviation: t.abbreviation || '',
      location: t.location || '',
      color: ensureHex(t.color, '#1e40af'),
      logo: t.logos?.[0]?.href || '',
      conference: ''
    };
  }).sort((a, b) => a.displayName.localeCompare(b.displayName));
  teamMetaCache = { fetchedAt: now, teams };
  return { sport: 'nhl', teams, conferences: [] };
}

async function getScoreboard({ mode = 'live', dates = null } = {}) {
  if (mode === 'demo') {
    const demo = buildDemoGames();
    return {
      sport: 'nhl',
      sportType: 'hockey',
      mode: 'demo',
      label: 'NHL SIMULATION',
      date: new Date().toISOString().slice(0, 10),
      games: demo.games
    };
  }

  const cacheKey = dates || 'today';
  const cached = scoreboardCache.get(cacheKey);
  if (cached && (Date.now() - cached.fetchedAt) < SCOREBOARD_TTL_MS) {
    return cached.data;
  }

  const url = dates ? `${BASE}/scoreboard?dates=${encodeURIComponent(dates)}` : `${BASE}/scoreboard`;
  const raw = await fetchJson(url);
  const games = (raw?.events || []).map(normalizeEvent);
  const data = {
    sport: 'nhl',
    sportType: 'hockey',
    mode: 'live',
    label: raw?.leagues?.[0]?.abbreviation || 'NHL',
    date: raw?.day?.date || new Date().toISOString().slice(0, 10),
    games
  };
  scoreboardCache.set(cacheKey, { data, fetchedAt: Date.now() });
  return data;
}

async function getGameSummary(eventId, { mode = 'live' } = {}) {
  if (mode === 'demo' || String(eventId).startsWith('demo-nhl')) {
    const demo = buildDemoGames();
    const g = demo.games.find(x => x.id === eventId) || demo.games[0];
    const plays = demo.playsByGame[g.id] || [];
    const drives = [1, 2, 3].map(per => ({
      id: `per-${per}`,
      description: `Period ${per}`,
      teamId: g.home.id,
      plays: plays.filter(p => p.period === per)
    })).filter(d => d.plays.length > 0);
    return {
      sport: 'nhl',
      sportType: 'hockey',
      mode: 'demo',
      game: g,
      drives,
      teamStats: [
        { label: 'Shots on Goal', away: String(g.away.shotsOnGoal), home: String(g.home.shotsOnGoal) },
        { label: 'Hits', away: '21', home: '24' },
        { label: 'Faceoff Win %', away: '52.4%', home: '47.6%' },
        { label: 'Power Play', away: '1/3', home: '1/2' },
        { label: 'Blocked Shots', away: '14', home: '11' },
        { label: 'Penalty Minutes', away: '6', home: '8' }
      ],
      leaders: [],
      winProbability: [
        { homeWinPercentage: 0.50 }, { homeWinPercentage: 0.42 }, { homeWinPercentage: 0.55 },
        { homeWinPercentage: 0.47 }, { homeWinPercentage: 0.51 }, { homeWinPercentage: 0.39 }
      ],
      lastPlay: g.lastPlay
    };
  }

  const cached = summaryCache.get(eventId);
  if (cached && (Date.now() - cached.fetchedAt) < SUMMARY_TTL_MS) {
    return cached.data;
  }

  const raw = await fetchJson(`${BASE}/summary?event=${encodeURIComponent(eventId)}`);
  const headerEv = raw?.header?.competitions?.[0] ? {
    id: raw.header.id || eventId,
    shortName: raw.header.competitions[0].shortName || '',
    name: raw.header.competitions[0].name || '',
    date: raw.header.competitions[0].date || '',
    competitions: raw.header.competitions
  } : null;

  const game = headerEv ? normalizeEvent(headerEv) : {
    id: String(eventId), sport: 'nhl', sportType: 'hockey', status: { state: 'pre', detail: 'Scheduled', shortDetail: 'Scheduled' },
    away: { id: '', abbreviation: 'AWY', score: 0, linescores: [0, 0, 0] },
    home: { id: '', abbreviation: 'HOM', score: 0, linescores: [0, 0, 0] },
    broadcasts: []
  };

  if (raw?.gameInfo?.venue?.fullName) {
    game.venue = raw.gameInfo.venue.fullName;
  }

  const rawPlays = Array.isArray(raw?.plays) ? raw.plays : [];
  const shots = [];
  const playsByPeriod = new Map();

  for (const p of rawPlays) {
    const per = Number(p.period?.number || 1);
    const typeText = p.type?.text || '';
    const isGoal = Boolean(p.scoringPlay) || /goal/i.test(typeText);
    const isShot = isGoal || /shot|missed|blocked|save/i.test(typeText);
    const item = {
      id: String(p.id || Math.random()),
      period: per,
      clock: p.clock?.displayValue || '',
      teamId: String(p.team?.id || ''),
      type: typeText,
      scoringPlay: isGoal,
      text: p.text || typeText,
      x: p.coordinate?.x != null ? Number(p.coordinate.x) : null,
      y: p.coordinate?.y != null ? Number(p.coordinate.y) : null
    };
    if (!playsByPeriod.has(per)) playsByPeriod.set(per, []);
    playsByPeriod.get(per).push(item);
    if (isShot && item.x != null && item.y != null) {
      shots.push(item);
    }
  }

  game.shots = shots.slice(-60);
  const allPlays = rawPlays.length ? [...playsByPeriod.values()].flat() : [];
  const lastPlay = allPlays.length ? allPlays[allPlays.length - 1] : null;
  game.lastPlay = lastPlay;

  const drives = [...playsByPeriod.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([per, list]) => ({
      id: `per-${per}`,
      description: per <= 3 ? `Period ${per}` : `OT${per - 3 > 1 ? per - 3 : ''}`,
      teamId: game.home.id,
      plays: list
    }));

  // Boxscore team stats
  const boxTeams = raw?.boxscore?.teams || [];
  const awayBox = boxTeams.find(t => String(t.team?.id) === game.away.id) || boxTeams[0];
  const homeBox = boxTeams.find(t => String(t.team?.id) === game.home.id) || boxTeams[1];
  const teamStats = [];
  if (awayBox?.statistics && homeBox?.statistics) {
    const homeMap = new Map(homeBox.statistics.map(s => [s.name, s.displayValue]));
    for (const st of awayBox.statistics) {
      if (homeMap.has(st.name)) {
        teamStats.push({
          label: st.label || st.name,
          away: st.displayValue ?? '0',
          home: homeMap.get(st.name) ?? '0'
        });
      }
    }
  }

  const data = {
    sport: 'nhl',
    sportType: 'hockey',
    mode: 'live',
    game,
    drives,
    teamStats,
    leaders: [],
    winProbability: [],
    lastPlay
  };
  summaryCache.set(eventId, { data, fetchedAt: Date.now() });
  return data;
}

module.exports = {
  id: 'nhl',
  name: 'NHL',
  displayName: 'NHL Hockey',
  sportType: 'hockey',
  getScoreboard,
  getGameSummary,
  getTeams
};
