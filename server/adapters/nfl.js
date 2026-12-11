const { getDemoScoreboard, getDemoSummary } = require('./nflDemo');

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';

const cache = {
  scoreboard: { data: null, fetchedAt: 0 },
  summaries: new Map() // eventId -> { data, fetchedAt }
};

const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;

function ensureHex(color, fallback = '#334155') {
  if (!color) return fallback;
  const cleaned = String(color).replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : fallback;
}

function parseLinescores(linescores) {
  if (!Array.isArray(linescores)) return [0, 0, 0, 0];
  return linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0));
}

function normalizeTeam(comp, situation) {
  const t = comp?.team || {};
  const isHome = comp?.homeAway === 'home';
  const timeouts = isHome
    ? (situation?.homeTimeouts ?? 3)
    : (situation?.awayTimeouts ?? 3);

  const overallRecord = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall');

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
    linescores: parseLinescores(comp?.linescores),
    timeouts: Number.isFinite(Number(timeouts)) ? Number(timeouts) : 3,
    winner: Boolean(comp?.winner)
  };
}

function classifyPlayKind(play) {
  const typeText = (play?.type?.text || '').toLowerCase();
  const text = (play?.text || '').toLowerCase();

  if (play?.scoringPlay && (typeText.includes('touchdown') || text.includes('touchdown'))) return 'touchdown';
  if (typeText.includes('field goal') || text.includes('field goal')) return 'field_goal';
  if (typeText.includes('interception') || typeText.includes('fumble') || text.includes('intercepted')) return 'turnover';
  if (typeText.includes('sack') || text.includes('sacked')) return 'sack';
  if (typeText.includes('incompletion') || text.includes('incomplete')) return 'incomplete';
  if (typeText.includes('pass')) return 'pass';
  if (typeText.includes('rush') || typeText.includes('run')) return 'rush';
  if (typeText.includes('punt')) return 'punt';
  if (typeText.includes('kickoff') || typeText.includes('extra point')) return 'kick';
  if (typeText.includes('penalty') || text.includes('penalty')) return 'penalty';
  if (typeText.includes('timeout')) return 'timeout';
  return 'other';
}

/**
 * Resolve ESPN play yardline onto our universal field coordinate:
 * 0   = Home goal line (LEFT endzone)
 * 50  = Midfield
 * 100 = Away goal line (RIGHT endzone)
 */
function resolveYardLine(point, homeId, awayId) {
  if (!point) return null;
  const teamId = String(point?.team?.id || '');
  if (Number.isFinite(Number(point.yardsToEndzone))) {
    const yte = Number(point.yardsToEndzone);
    if (teamId && teamId === homeId) return Math.max(0, Math.min(100, 100 - yte));
    if (teamId && teamId === awayId) return Math.max(0, Math.min(100, yte));
  }
  if (Number.isFinite(Number(point.yardLine))) {
    return Math.max(0, Math.min(100, Number(point.yardLine)));
  }
  return null;
}

function normalizePlay(play, homeId, awayId, fallbackTeamId) {
  const startTeamId = String(play?.start?.team?.id || fallbackTeamId || '');
  const endTeamId = String(play?.end?.team?.id || startTeamId || '');
  const startYardLine = resolveYardLine(play?.start, homeId, awayId);
  const endYardLine = resolveYardLine(play?.end, homeId, awayId);
  const possessionSide = startTeamId === homeId ? 'home' : (startTeamId === awayId ? 'away' : null);

  const rawDown = Number(play?.start?.down ?? 0);
  const rawDownText = play?.start?.downDistanceText || play?.end?.downDistanceText || '';
  const cleanDownText = rawDown > 0 && !rawDownText.trim().startsWith('&') ? rawDownText : '';

  return {
    id: String(play?.id || ''),
    sequence: Number(play?.sequenceNumber || 0),
    text: (play?.text || '').trim(),
    playKind: classifyPlayKind(play),
    typeText: play?.type?.text || '',
    statYardage: Number(play?.statYardage ?? 0),
    scoringPlay: Boolean(play?.scoringPlay),
    scoreValue: Number(play?.scoreValue ?? 0),
    period: Number(play?.period?.number ?? 1),
    clock: play?.clock?.displayValue || '',
    awayScore: Number(play?.awayScore ?? 0),
    homeScore: Number(play?.homeScore ?? 0),
    possessionTeamId: startTeamId,
    endTeamId,
    possessionSide,
    startYardLine,
    endYardLine,
    down: rawDown > 0 ? rawDown : 0,
    distance: rawDown > 0 ? Number(play?.start?.distance ?? 0) : 0,
    downDistanceText: cleanDownText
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

function normalizeScoreboardEvent(event, weekLabel) {
  const comp = event?.competitions?.[0] || {};
  const competitors = comp.competitors || [];
  const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
  const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];
  const sit = comp.situation || null;

  const home = normalizeTeam(homeComp, sit);
  const away = normalizeTeam(awayComp, sit);

  const st = event?.status || comp?.status || {};
  const stType = st.type || {};
  const state = stType.state || 'pre';

  let situation = null;
  if (sit) {
    const possId = String(sit.possession || sit.lastPlay?.team?.id || '');
    const possSide = possId === home.id ? 'home' : (possId === away.id ? 'away' : null);
    let yardLine = Number.isFinite(Number(sit.yardLine)) ? Number(sit.yardLine) : null;
    const yardsToEndzone = yardLine !== null && possSide
      ? (possSide === 'home' ? 100 - yardLine : yardLine)
      : null;

    const rawDown = Number(sit.down || 0);
    const lastTxt = sit.lastPlay?.text || '';
    let fallbackLabel = '';
    if (!sit.downDistanceText && rawDown <= 0) {
      if (/official timeout/i.test(lastTxt)) fallbackLabel = 'OFFICIAL TIMEOUT';
      else if (/timeout/i.test(lastTxt)) fallbackLabel = 'TIMEOUT';
      else if (/touchdown/i.test(lastTxt)) fallbackLabel = 'EXTRA POINT / KICKOFF';
      else if (/field goal/i.test(lastTxt)) fallbackLabel = 'KICKOFF PENDING';
      else fallbackLabel = sit.possessionText ? `BALL AT ${sit.possessionText}` : 'LIVE BREAK';
    }

    situation = {
      down: rawDown > 0 ? rawDown : 0,
      distance: rawDown > 0 ? Number(sit.distance || 0) : 0,
      yardLine,
      yardsToEndzone,
      downDistanceText: sit.downDistanceText || fallbackLabel,
      shortDownDistanceText: sit.shortDownDistanceText || fallbackLabel,
      possessionText: sit.possessionText || '',
      possessionTeamId: possId,
      possessionSide: possSide,
      isRedZone: Boolean(sit.isRedZone && rawDown > 0),
      homeTimeouts: Number(sit.homeTimeouts ?? home.timeouts),
      awayTimeouts: Number(sit.awayTimeouts ?? away.timeouts),
      lastPlayText: lastTxt
    };
  }

  const oddsRaw = comp.odds?.[0];
  const venueRaw = comp.venue;
  const weatherRaw = event.weather;

  return {
    id: String(event.id),
    sport: 'nfl',
    isDemo: false,
    shortName: event.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
    name: event.name || `${away.displayName} at ${home.displayName}`,
    date: event.date || '',
    week: weekLabel || '',
    status: {
      state,
      detail: stType.detail || stType.description || '',
      shortDetail: stType.shortDetail || stType.detail || '',
      clock: st.displayClock || '0:00',
      period: Number(st.period || 0),
      isHalftime: Boolean(stType.name === 'STATUS_HALFTIME'),
      isFinal: Boolean(stType.completed)
    },
    away,
    home,
    situation,
    broadcasts: normalizeBroadcasts(comp.broadcasts),
    venue: venueRaw ? {
      name: venueRaw.fullName || '',
      city: venueRaw.address?.city || '',
      state: venueRaw.address?.state || '',
      indoor: Boolean(venueRaw.indoor)
    } : null,
    weather: weatherRaw ? {
      displayValue: weatherRaw.displayValue || '',
      temperature: weatherRaw.temperature ?? null
    } : null,
    odds: oddsRaw ? {
      details: oddsRaw.details || '',
      overUnder: oddsRaw.overUnder ?? null
    } : null
  };
}

function normalizeDrive(drive, homeId, awayId) {
  if (!drive) return null;
  const team = drive.team || {};
  const teamId = String(team.id || (team.abbreviation === '' ? '' : ''));
  const plays = (drive.plays || []).map(p => normalizePlay(p, homeId, awayId, teamId));
  return {
    id: String(drive.id || ''),
    description: drive.description || '',
    teamId,
    teamAbbr: team.abbreviation || team.shortDisplayName || '',
    teamName: team.displayName || team.name || '',
    teamLogo: team.logos?.[0]?.href || '',
    result: drive.displayResult || drive.result || (drive.isScore ? 'SCORE' : ''),
    isScore: Boolean(drive.isScore),
    yards: Number(drive.yards ?? 0),
    timeElapsed: drive.timeElapsed?.displayValue || '',
    plays
  };
}

function normalizeTeamStats(boxscore, awayId, homeId) {
  const teams = boxscore?.teams || [];
  const awayBox = teams.find(t => String(t.team?.id) === awayId) || teams[0];
  const homeBox = teams.find(t => String(t.team?.id) === homeId) || teams[1];
  if (!awayBox || !homeBox) return [];

  const wanted = [
    ['totalYards', 'Total Yards'],
    ['netPassingYards', 'Passing Yards'],
    ['rushingYards', 'Rushing Yards'],
    ['firstDowns', 'First Downs'],
    ['thirdDownEff', '3rd Down Eff'],
    ['fourthDownEff', '4th Down Eff'],
    ['turnovers', 'Turnovers'],
    ['totalPenaltiesYards', 'Penalties'],
    ['possessionTime', 'Time of Poss'],
    ['yardsPerPlay', 'Yards / Play']
  ];

  const awayMap = new Map((awayBox.statistics || []).map(s => [s.name, s.displayValue]));
  const homeMap = new Map((homeBox.statistics || []).map(s => [s.name, s.displayValue]));

  return wanted
    .filter(([key]) => awayMap.has(key) || homeMap.has(key))
    .map(([key, label]) => ({
      key,
      label,
      away: awayMap.get(key) || '—',
      home: homeMap.get(key) || '—'
    }));
}

function normalizeLeaders(leadersArr, awayId, homeId) {
  if (!Array.isArray(leadersArr)) return [];
  const awayEntry = leadersArr.find(l => String(l.team?.id) === awayId);
  const homeEntry = leadersArr.find(l => String(l.team?.id) === homeId);
  if (!awayEntry && !homeEntry) return [];

  const categories = ['passingYards', 'rushingYards', 'receivingYards'];
  const labels = { passingYards: 'Passing', rushingYards: 'Rushing', receivingYards: 'Receiving' };

  const extract = (entry, catName) => {
    const cat = (entry?.leaders || []).find(c => c.name === catName);
    const top = cat?.leaders?.[0];
    if (!top) return null;
    return {
      name: top.athlete?.shortName || top.athlete?.displayName || '—',
      stats: top.displayValue || '',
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
        'User-Agent': 'FieldCast/1.0 (Homelab Live Sports Viewer)',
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

  const url = dates
    ? `${ESPN_BASE}/scoreboard?dates=${encodeURIComponent(dates)}`
    : `${ESPN_BASE}/scoreboard`;

  try {
    const raw = await fetchJson(url);
    const weekNum = raw.week?.number;
    const seasonYear = raw.season?.year || '';
    const weekLabel = weekNum ? `Week ${weekNum}` : (raw.season?.slug || '');

    const games = (raw.events || []).map(ev => normalizeScoreboardEvent(ev, weekLabel));

    // Sort: LIVE games first (Red Zone on top), then upcoming, then final
    const stateOrder = { in: 0, pre: 1, post: 2 };
    games.sort((a, b) => {
      const sa = stateOrder[a.status.state] ?? 3;
      const sb = stateOrder[b.status.state] ?? 3;
      if (sa !== sb) return sa - sb;
      if (a.status.state === 'in') {
        const ra = a.situation?.isRedZone ? 0 : 1;
        const rb = b.situation?.isRedZone ? 0 : 1;
        if (ra !== rb) return ra - rb;
      }
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });

    const result = {
      sport: 'nfl',
      mode: 'live',
      season: String(seasonYear),
      week: weekLabel,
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

    // Prefer live situation from scoreboard if available, and enrich from current drive's last play
    const sbGame = sb?.games?.find(g => g.id === String(eventId));
    const home = sbGame ? sbGame.home : normalizeTeam(homeComp, null);
    const away = sbGame ? sbGame.away : normalizeTeam(awayComp, null);

    // Ensure team colors from summary boxscore if missing
    const boxTeams = raw.boxscore?.teams || [];
    for (const bt of boxTeams) {
      if (String(bt.team?.id) === home.id && bt.team?.color) {
        home.color = ensureHex(bt.team.color, home.color);
        home.alternateColor = ensureHex(bt.team.alternateColor, home.alternateColor);
        if (!home.logo && bt.team.logo) home.logo = bt.team.logo;
      }
      if (String(bt.team?.id) === away.id && bt.team?.color) {
        away.color = ensureHex(bt.team.color, away.color);
        away.alternateColor = ensureHex(bt.team.alternateColor, away.alternateColor);
        if (!away.logo && bt.team.logo) away.logo = bt.team.logo;
      }
    }

    const currentDrive = normalizeDrive(raw.drives?.current, home.id, away.id);
    const previousDrives = (raw.drives?.previous || [])
      .map(d => normalizeDrive(d, home.id, away.id))
      .filter(Boolean)
      .reverse(); // most recent first

    // Build accurate live situation combining scoreboard + latest play
    let situation = sbGame?.situation ? { ...sbGame.situation } : null;
    const latestPlay = currentDrive?.plays?.slice(-1)[0];
    if (!situation && latestPlay && comp.status?.type?.state === 'in') {
      const possId = latestPlay.endTeamId || latestPlay.possessionTeamId;
      const possSide = possId === home.id ? 'home' : (possId === away.id ? 'away' : null);
      const yLine = latestPlay.endYardLine;
      const yte = yLine !== null && possSide ? (possSide === 'home' ? 100 - yLine : yLine) : null;
      situation = {
        down: latestPlay.down,
        distance: latestPlay.distance,
        yardLine: yLine,
        yardsToEndzone: yte,
        downDistanceText: latestPlay.downDistanceText,
        shortDownDistanceText: latestPlay.downDistanceText,
        possessionText: '',
        possessionTeamId: possId,
        possessionSide: possSide,
        isRedZone: yte !== null && yte <= 20 && yte > 0,
        homeTimeouts: home.timeouts,
        awayTimeouts: away.timeouts,
        lastPlayText: latestPlay.text
      };
    } else if (situation && latestPlay && !situation.lastPlayText) {
      situation.lastPlayText = latestPlay.text;
    }

    const st = comp.status || {};
    const stType = st.type || {};

    const game = sbGame ? { ...sbGame, away, home, situation } : {
      id: String(eventId),
      sport: 'nfl',
      isDemo: false,
      shortName: `${away.abbreviation} @ ${home.abbreviation}`,
      name: `${away.displayName} at ${home.displayName}`,
      date: comp.date || '',
      week: raw.header?.week ? `Week ${raw.header.week}` : '',
      status: {
        state: stType.state || 'pre',
        detail: stType.detail || '',
        shortDetail: stType.shortDetail || stType.detail || '',
        clock: st.displayClock || '0:00',
        period: Number(st.period || 0),
        isHalftime: Boolean(stType.name === 'STATUS_HALFTIME'),
        isFinal: Boolean(stType.completed)
      },
      away,
      home,
      situation,
      broadcasts: normalizeBroadcasts(raw.broadcasts || comp.broadcasts),
      venue: raw.gameInfo?.venue ? {
        name: raw.gameInfo.venue.fullName || '',
        city: raw.gameInfo.venue.address?.city || '',
        state: raw.gameInfo.venue.address?.state || '',
        indoor: Boolean(raw.gameInfo.venue.indoor)
      } : null,
      weather: raw.gameInfo?.weather ? {
        displayValue: raw.gameInfo.weather.displayValue || '',
        temperature: raw.gameInfo.weather.temperature ?? null
      } : null,
      odds: null
    };

    const scoringPlays = (raw.scoringPlays || []).map(sp => ({
      id: String(sp.id || ''),
      text: sp.text || '',
      clock: sp.clock?.displayValue || '',
      period: Number(sp.period?.number || 1),
      teamAbbr: sp.team?.abbreviation || '',
      teamLogo: sp.team?.logo || '',
      teamColor: String(sp.team?.id) === home.id ? home.color : away.color,
      awayScore: Number(sp.awayScore ?? 0),
      homeScore: Number(sp.homeScore ?? 0),
      type: sp.scoringType?.displayName || sp.type?.text || ''
    }));

    const winProbability = (raw.winprobability || []).map(wp => ({
      playId: String(wp.playId || ''),
      homeWinPct: Number(wp.homeWinPercentage ?? 0.5),
      awayWinPct: 1 - Number(wp.homeWinPercentage ?? 0.5)
    }));

    const summary = {
      mode: 'live',
      updatedAt: new Date().toISOString(),
      game,
      drives: {
        current: currentDrive,
        previous: previousDrives
      },
      scoringPlays,
      winProbability,
      teamStats: normalizeTeamStats(raw.boxscore, away.id, home.id),
      leaders: normalizeLeaders(raw.leaders, away.id, home.id)
    };

    cache.summaries.set(eventId, { data: summary, fetchedAt: now });
    return summary;
  } catch (err) {
    if (cached) {
      return { ...cached.data, stale: true, error: err.message };
    }
    throw err;
  }
}

let nflTeamsCache = { fetchedAt: 0, data: null };

async function getTeams() {
  const now = Date.now();
  if (nflTeamsCache.data && (now - nflTeamsCache.fetchedAt) < 12 * 60 * 60 * 1000) {
    return nflTeamsCache.data;
  }
  const raw = await fetchJson(`${ESPN_BASE}/teams?limit=50`);
  const list = raw.sports?.[0]?.leagues?.[0]?.teams || [];
  const teams = list.map(entry => {
    const t = entry.team || entry;
    return {
      id: String(t.id || ''),
      sport: 'nfl',
      abbreviation: t.abbreviation || '',
      displayName: t.displayName || t.shortDisplayName || t.name || '',
      shortDisplayName: t.shortDisplayName || t.name || '',
      name: t.name || '',
      location: t.location || '',
      color: ensureHex(t.color, '#334155'),
      alternateColor: ensureHex(t.alternateColor, '#e2e8f0'),
      logo: t.logos?.[0]?.href || t.logo || '',
      conference: ''
    };
  }).filter(t => t.id && t.displayName);
  teams.sort((a, b) => a.displayName.localeCompare(b.displayName));
  const data = { sport: 'nfl', conferences: [], teams };
  nflTeamsCache = { fetchedAt: now, data };
  return data;
}

module.exports = {
  id: 'nfl',
  name: 'NFL',
  displayName: 'NFL Football',
  sportType: 'football',
  supported: true,
  getScoreboard,
  getGameSummary,
  getTeams
};
