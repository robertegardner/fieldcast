/**
 * ESPN NCAA Men's Basketball (NCAAB) Live Adapter
 * Polls public ESPN site API endpoints for Division I scoreboard (groups=50)
 * and rich per-game summaries including real court shot coordinates, halves/OT
 * linescores, AP Top 25 rankings, win probability, team stats, and leaders.
 */

const { getDemoScoreboard, getDemoSummary } = require('./ncaabDemo');

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball';

const cache = {
  scoreboard: { data: null, fetchedAt: 0 },
  summaries: new Map()
};

const SCOREBOARD_TTL_MS = 6000;
const SUMMARY_TTL_MS = 4000;

function ensureHex(color, fallback = '#334155') {
  if (!color) return fallback;
  const cleaned = String(color).replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : fallback;
}

function parseLinescores(linescores) {
  if (!Array.isArray(linescores) || !linescores.length) return [0, 0];
  return linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0));
}

function formatPeriodLabel(period, isHalftime) {
  if (isHalftime) return 'HALF';
  const p = Number(period || 1);
  if (p === 1) return '1ST';
  if (p === 2) return '2ND';
  if (p === 3) return 'OT';
  return `${p - 2}OT`;
}

function parseClockSeconds(clockStr) {
  const s = String(clockStr || '').trim();
  if (!s) return 9999;
  if (s.includes(':')) {
    const [m, sec] = s.split(':').map(Number);
    if (Number.isFinite(m) && Number.isFinite(sec)) return m * 60 + sec;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 9999;
}

function normalizeTeam(comp) {
  const t = comp?.team || {};
  const isHome = comp?.homeAway === 'home';
  const overallRecord = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall');
  const rawRank = Number(comp?.curatedRank?.current ?? comp?.rank ?? 99);
  const rank = Number.isFinite(rawRank) && rawRank >= 1 && rawRank <= 25 ? rawRank : null;

  return {
    id: String(comp?.id || t.id || ''),
    name: t.name || t.shortDisplayName || t.abbreviation || '',
    shortDisplayName: t.shortDisplayName || t.name || '',
    displayName: t.displayName || t.name || '',
    abbreviation: t.abbreviation || 'TBD',
    location: t.location || '',
    color: ensureHex(t.color, isHome ? '#1d4ed8' : '#b91c1c'),
    alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
    logo: t.logo || (t.logos?.[0]?.href) || '',
    score: Number(comp?.score ?? 0),
    record: overallRecord?.summary || '',
    rank,
    linescores: parseLinescores(comp?.linescores),
    timeouts: 3,
    winner: Boolean(comp?.winner)
  };
}

function normalizeBroadcasts(broadcasts) {
  const names = new Set();
  for (const b of broadcasts || []) {
    if (Array.isArray(b.names)) {
      b.names.forEach(n => n && names.add(String(n).trim()));
    }
    if (b.media?.shortName) {
      names.add(String(b.media.shortName).trim());
    }
  }
  return Array.from(names);
}

function classifyBasketballPlay(play) {
  const typeText = (play?.type?.text || '').toLowerCase();
  const text = (play?.text || '').toLowerCase();
  const scoreVal = Number(play?.scoreValue ?? 0);

  if (play?.scoringPlay) {
    if (scoreVal === 3 || text.includes('three point') || text.includes('3-point')) return 'three_pt';
    if (text.includes('dunk') || typeText.includes('dunk')) return 'dunk';
    if (scoreVal === 1 || text.includes('free throw')) return 'free_throw';
    return 'two_pt';
  }
  if (play?.shootingPlay) return 'miss';
  if (typeText.includes('turnover') || text.includes('turnover')) return 'turnover';
  if (typeText.includes('steal') || text.includes('steal')) return 'steal';
  if (typeText.includes('block') || text.includes('blocks')) return 'block';
  if (typeText.includes('rebound') || text.includes('rebound')) return 'rebound';
  if (typeText.includes('foul') || text.includes('foul')) return 'foul';
  if (typeText.includes('timeout') || text.includes('timeout')) return 'timeout';
  return 'other';
}

function normalizeCoordinate(coord) {
  if (!coord) return null;
  const x = Number(coord.x);
  const y = Number(coord.y);
  // ESPN basketball coords: x in [0..50], y in [0..47]; invalid/sentinel coords are often -2147483648
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < -2 || x > 52 || y < -2 || y > 55) return null;
  return { x, y };
}

function buildSituation(home, away, st, rawSit, latestPlayText = '') {
  const stType = st?.type || {};
  const state = stType.state || 'pre';
  const period = Number(st?.period ?? 1);
  const clock = st?.displayClock || '0:00';
  const isHalftime = stType.name === 'STATUS_HALFTIME';
  const diff = Math.abs(home.score - away.score);
  const clockSec = parseClockSeconds(clock);
  const isCrunchTime = state === 'in' && !isHalftime && period >= 2 && clockSec <= 300 && diff <= 8;

  const lastTeamId = String(rawSit?.lastPlay?.team?.id || rawSit?.possession || '');
  const possessionSide = lastTeamId === home.id ? 'home' : (lastTeamId === away.id ? 'away' : null);

  let leadText = '';
  if (state === 'in') {
    if (isHalftime) {
      leadText = home.score === away.score
        ? 'HALFTIME · Tie Game'
        : `HALFTIME · ${home.score > away.score ? home.abbreviation : away.abbreviation} +${diff}`;
    } else if (home.score === away.score) {
      leadText = isCrunchTime ? 'CRUNCH TIME · Tie Game' : 'Tie Game';
    } else {
      const leader = home.score > away.score ? home.abbreviation : away.abbreviation;
      leadText = isCrunchTime ? `CRUNCH TIME · ${leader} by ${diff}` : `${leader} leads by ${diff}`;
    }
  }

  return {
    possessionTeamId: lastTeamId || null,
    possessionSide,
    isCrunchTime,
    isRedZone: isCrunchTime,
    downDistanceText: leadText,
    shortDownDistanceText: state === 'in'
      ? (home.score === away.score ? 'TIED' : `${home.score > away.score ? home.abbreviation : away.abbreviation} +${diff}`)
      : '',
    lastPlayText: latestPlayText || rawSit?.lastPlay?.text || '',
    awayTimeouts: 3,
    homeTimeouts: 3
  };
}

function normalizeScoreboardEvent(event) {
  const comp = event?.competitions?.[0] || {};
  const competitors = comp.competitors || [];
  const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
  const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

  const home = normalizeTeam(homeComp);
  const away = normalizeTeam(awayComp);

  const st = event?.status || comp?.status || {};
  const stType = st.type || {};
  const state = stType.state || 'pre';
  const period = Number(st.period ?? 1);
  const isHalftime = stType.name === 'STATUS_HALFTIME';

  const venueRaw = comp.venue || {};
  const oddsRaw = comp.odds?.[0] || null;

  return {
    id: String(event?.id || ''),
    sport: 'ncaab',
    sportType: 'basketball',
    name: event?.name || `${away.displayName} at ${home.displayName}`,
    shortName: event?.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
    date: event?.date || '',
    status: {
      state,
      period,
      clock: st.displayClock || '0:00',
      detail: stType.detail || '',
      shortDetail: stType.shortDetail || stType.description || '',
      periodLabel: formatPeriodLabel(period, isHalftime),
      isHalftime,
      isFinal: Boolean(stType.completed)
    },
    away,
    home,
    situation: buildSituation(home, away, st, comp.situation),
    broadcasts: normalizeBroadcasts(comp.broadcasts),
    venue: venueRaw.fullName ? {
      name: venueRaw.fullName || '',
      city: venueRaw.address?.city || '',
      state: venueRaw.address?.state || '',
      indoor: true
    } : null,
    odds: oddsRaw ? {
      details: oddsRaw.details || '',
      overUnder: oddsRaw.overUnder ?? null
    } : null
  };
}

function normalizeTeamStats(boxscore, awayId, homeId) {
  const teams = boxscore?.teams || [];
  const awayBox = teams.find(t => String(t.team?.id) === awayId) || teams[0];
  const homeBox = teams.find(t => String(t.team?.id) === homeId) || teams[1];
  if (!awayBox || !homeBox) return [];

  const awayMap = new Map((awayBox.statistics || []).map(s => [s.name, s.displayValue]));
  const homeMap = new Map((homeBox.statistics || []).map(s => [s.name, s.displayValue]));

  const pct = (map, madeKey, pctKey) => {
    const made = map.get(madeKey);
    const p = map.get(pctKey);
    if (made && p) return `${made} (${p}%)`;
    return made || (p ? `${p}%` : '—');
  };

  const rows = [
    { key: 'fg', label: 'Field Goals', away: pct(awayMap, 'fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct'), home: pct(homeMap, 'fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct') },
    { key: 'threePt', label: '3-Pointers', away: pct(awayMap, 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointFieldGoalPct'), home: pct(homeMap, 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointFieldGoalPct') },
    { key: 'ft', label: 'Free Throws', away: pct(awayMap, 'freeThrowsMade-freeThrowsAttempted', 'freeThrowPct'), home: pct(homeMap, 'freeThrowsMade-freeThrowsAttempted', 'freeThrowPct') },
    { key: 'reb', label: 'Rebounds', away: awayMap.get('totalRebounds') || '—', home: homeMap.get('totalRebounds') || '—' },
    { key: 'oreb', label: 'Off. Rebounds', away: awayMap.get('offensiveRebounds') || '—', home: homeMap.get('offensiveRebounds') || '—' },
    { key: 'ast', label: 'Assists', away: awayMap.get('assists') || '—', home: homeMap.get('assists') || '—' },
    { key: 'tov', label: 'Turnovers', away: awayMap.get('turnovers') || awayMap.get('totalTurnovers') || '—', home: homeMap.get('turnovers') || homeMap.get('totalTurnovers') || '—' },
    { key: 'stl', label: 'Steals', away: awayMap.get('steals') || '—', home: homeMap.get('steals') || '—' },
    { key: 'blk', label: 'Blocks', away: awayMap.get('blocks') || '—', home: homeMap.get('blocks') || '—' },
    { key: 'paint', label: 'Points in Paint', away: awayMap.get('pointsInPaint') || '—', home: homeMap.get('pointsInPaint') || '—' },
    { key: 'fastBreak', label: 'Fast Break Pts', away: awayMap.get('fastBreakPoints') || '—', home: homeMap.get('fastBreakPoints') || '—' },
    { key: 'fouls', label: 'Fouls', away: awayMap.get('fouls') || '—', home: homeMap.get('fouls') || '—' }
  ];

  return rows.filter(r => r.away !== '—' || r.home !== '—');
}

function normalizeLeaders(leadersArr, awayId, homeId) {
  if (!Array.isArray(leadersArr)) return [];
  const awayEntry = leadersArr.find(l => String(l.team?.id) === awayId);
  const homeEntry = leadersArr.find(l => String(l.team?.id) === homeId);
  if (!awayEntry && !homeEntry) return [];

  const categories = ['points', 'rebounds', 'assists'];
  const labels = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists' };
  const units = { points: 'PTS', rebounds: 'REB', assists: 'AST' };

  const extract = (entry, catName) => {
    const cat = (entry?.leaders || []).find(c => c.name === catName);
    const top = cat?.leaders?.[0];
    if (!top) return null;
    const val = top.displayValue || '';
    const statsText = /^\d+$/.test(val.trim()) ? `${val} ${units[catName]}` : val;
    return {
      name: top.athlete?.shortName || top.athlete?.displayName || '—',
      stats: statsText,
      headshot: top.athlete?.headshot?.href || ''
    };
  };

  return categories.map(cat => ({
    category: labels[cat],
    away: extract(awayEntry, cat),
    home: extract(homeEntry, cat)
  })).filter(r => r.away || r.home);
}

async function fetchJson(url, timeoutMs = 8000) {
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
    if (!res.ok) throw new Error(`HTTP ${res.status} from upstream`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getScoreboard({ mode = 'live', dates = null } = {}) {
  if (mode === 'demo') return getDemoScoreboard();

  const now = Date.now();
  if (!dates && cache.scoreboard.data && (now - cache.scoreboard.fetchedAt) < SCOREBOARD_TTL_MS) {
    return cache.scoreboard.data;
  }

  const qs = new URLSearchParams({ groups: '50', limit: '100' });
  if (dates) qs.set('dates', dates);
  const url = `${ESPN_BASE}/scoreboard?${qs.toString()}`;

  try {
    const raw = await fetchJson(url);
    const games = (raw.events || []).map(ev => normalizeScoreboardEvent(ev));

    // Sort: LIVE (Crunch Time -> Top 25 -> rest), then UPCOMING (Top 25 -> earliest), then FINAL (Top 25 -> rest)
    const stateOrder = { in: 0, pre: 1, post: 2 };
    const rankScore = (g) => Math.min(g.away.rank || 99, g.home.rank || 99);

    games.sort((a, b) => {
      const sa = stateOrder[a.status.state] ?? 3;
      const sb = stateOrder[b.status.state] ?? 3;
      if (sa !== sb) return sa - sb;
      if (a.status.state === 'in') {
        const ca = a.situation?.isCrunchTime ? 0 : 1;
        const cb = b.situation?.isCrunchTime ? 0 : 1;
        if (ca !== cb) return ca - cb;
      }
      const ra = rankScore(a);
      const rb = rankScore(b);
      if ((ra <= 25) !== (rb <= 25)) return ra <= 25 ? -1 : 1;
      if (ra !== rb) return ra - rb;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });

    const dateLabel = raw.day?.date
      ? new Date(`${raw.day.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : 'LIVE';

    const result = {
      sport: 'ncaab',
      sportType: 'basketball',
      mode: 'live',
      season: String(raw.season?.year || ''),
      week: dateLabel,
      updatedAt: new Date().toISOString(),
      games
    };

    if (!dates) {
      cache.scoreboard = { data: result, fetchedAt: now };
    }
    return result;
  } catch (err) {
    if (!dates && cache.scoreboard.data) {
      return { ...cache.scoreboard.data, stale: true, error: err.message };
    }
    throw err;
  }
}

async function getGameSummary(eventId, { mode = 'live' } = {}) {
  if (mode === 'demo' || String(eventId).startsWith('sim-')) {
    return getDemoSummary(eventId);
  }

  const now = Date.now();
  const cached = cache.summaries.get(eventId);
  if (cached && (now - cached.fetchedAt) < SUMMARY_TTL_MS) {
    return cached.data;
  }

  try {
    const [raw, sb] = await Promise.all([
      fetchJson(`${ESPN_BASE}/summary?event=${encodeURIComponent(eventId)}`),
      getScoreboard({ mode: 'live' }).catch(() => null)
    ]);

    const comp = raw.header?.competitions?.[0] || {};
    const competitors = comp.competitors || [];
    const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
    const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

    const sbGame = sb?.games?.find(g => g.id === String(eventId));
    const home = sbGame ? { ...sbGame.home } : normalizeTeam(homeComp);
    const away = sbGame ? { ...sbGame.away } : normalizeTeam(awayComp);

    // Refresh scores & linescores from summary header if newer
    if (homeComp?.score !== undefined) home.score = Number(homeComp.score);
    if (awayComp?.score !== undefined) away.score = Number(awayComp.score);
    if (Array.isArray(homeComp?.linescores) && homeComp.linescores.length) home.linescores = parseLinescores(homeComp.linescores);
    if (Array.isArray(awayComp?.linescores) && awayComp.linescores.length) away.linescores = parseLinescores(awayComp.linescores);

    // Enrich team colors & logos from boxscore
    for (const bt of (raw.boxscore?.teams || [])) {
      if (String(bt.team?.id) === home.id) {
        if (bt.team?.color) home.color = ensureHex(bt.team.color, home.color);
        if (bt.team?.alternateColor) home.alternateColor = ensureHex(bt.team.alternateColor, home.alternateColor);
        if (!home.logo && bt.team?.logo) home.logo = bt.team.logo;
      }
      if (String(bt.team?.id) === away.id) {
        if (bt.team?.color) away.color = ensureHex(bt.team.color, away.color);
        if (bt.team?.alternateColor) away.alternateColor = ensureHex(bt.team.alternateColor, away.alternateColor);
        if (!away.logo && bt.team?.logo) away.logo = bt.team.logo;
      }
    }

    const st = comp.status || {};
    const stType = st.type || {};
    const period = Number(st.period ?? sbGame?.status?.period ?? 1);
    const isHalftime = stType.name === 'STATUS_HALFTIME';

    const rawPlays = Array.isArray(raw.plays) ? raw.plays : [];
    const plays = rawPlays.map((p, idx) => {
      const teamId = String(p?.team?.id || '');
      const teamSide = teamId === home.id ? 'home' : (teamId === away.id ? 'away' : null);
      const teamObj = teamSide === 'home' ? home : (teamSide === 'away' ? away : null);
      return {
        id: String(p?.id || `p-${idx}`),
        sequence: Number(p?.sequenceNumber || idx + 1),
        text: (p?.text || '').trim(),
        playKind: classifyBasketballPlay(p),
        typeText: p?.type?.text || '',
        shootingPlay: Boolean(p?.shootingPlay),
        scoringPlay: Boolean(p?.scoringPlay),
        scoreValue: Number(p?.scoreValue ?? 0),
        period: Number(p?.period?.number ?? 1),
        clock: p?.clock?.displayValue || '',
        awayScore: Number(p?.awayScore ?? 0),
        homeScore: Number(p?.homeScore ?? 0),
        teamId,
        teamSide,
        teamAbbr: teamObj?.abbreviation || '',
        teamColor: teamObj?.color || '#94a3b8',
        coordinate: normalizeCoordinate(p?.coordinate)
      };
    });

    const shots = plays.filter(p => p.shootingPlay && p.coordinate);
    const scoringPlays = plays.filter(p => p.scoringPlay).slice(-20);
    const latestPlay = plays[plays.length - 1] || null;

    const winProbability = (raw.winprobability || []).map(w => ({
      homeWinPct: Number(w.homeWinPercentage ?? 0.5),
      awayWinPct: Number((1 - Number(w.homeWinPercentage ?? 0.5)).toFixed(4)),
      playId: String(w.playId || '')
    }));

    const situation = buildSituation(
      home,
      away,
      st,
      { lastPlay: latestPlay ? { team: { id: latestPlay.teamId }, text: latestPlay.text } : null },
      latestPlay?.text || sbGame?.situation?.lastPlayText || ''
    );

    const game = {
      id: String(eventId),
      sport: 'ncaab',
      sportType: 'basketball',
      name: sbGame?.name || `${away.displayName} at ${home.displayName}`,
      shortName: sbGame?.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
      date: comp.date || sbGame?.date || '',
      status: {
        state: stType.state || sbGame?.status?.state || 'pre',
        period,
        clock: st.displayClock || sbGame?.status?.clock || '0:00',
        detail: stType.detail || sbGame?.status?.detail || '',
        shortDetail: stType.shortDetail || sbGame?.status?.shortDetail || '',
        periodLabel: formatPeriodLabel(period, isHalftime),
        isHalftime,
        isFinal: Boolean(stType.completed)
      },
      away,
      home,
      situation,
      broadcasts: normalizeBroadcasts(comp.broadcasts || []).length
        ? normalizeBroadcasts(comp.broadcasts || [])
        : (sbGame?.broadcasts || []),
      venue: raw.gameInfo?.venue ? {
        name: raw.gameInfo.venue.fullName || '',
        city: raw.gameInfo.venue.address?.city || '',
        state: raw.gameInfo.venue.address?.state || '',
        indoor: true
      } : (sbGame?.venue || null),
      odds: sbGame?.odds || null
    };

    const result = {
      sport: 'ncaab',
      sportType: 'basketball',
      mode: 'live',
      updatedAt: new Date().toISOString(),
      game,
      plays,
      shots,
      drives: { current: null, previous: [] },
      scoringPlays,
      winProbability,
      teamStats: normalizeTeamStats(raw.boxscore, away.id, home.id),
      leaders: normalizeLeaders(raw.leaders, away.id, home.id)
    };

    cache.summaries.set(eventId, { data: result, fetchedAt: now });
    return result;
  } catch (err) {
    if (cached) return { ...cached.data, stale: true, error: err.message };
    throw err;
  }
}

module.exports = {
  id: 'ncaab',
  name: 'NCAAB',
  displayName: 'NCAA Basketball',
  sportType: 'basketball',
  getScoreboard,
  getGameSummary
};
