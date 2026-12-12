/**
 * ESPN Public NCAA Football Adapter (FBS + FCS + Bowls & CFP)
 * Features:
 *  - Full FBS slate support (`groups=80&limit=300`) with automatic Bowl/CFP postseason merge
 *  - Automatic Conference lookup via ESPN FBS/FCS standings & conference endpoints
 *    (SEC, Big Ten, Big 12, ACC, American, Sun Belt, MWC, MAC, CUSA, Pac-12, FBS Indep., FCS)
 *  - AP / CFP Top 25 rankings extraction
 *  - Full team directory for Favorite Teams search across FBS & FCS
 *  - Full football drive/play yardline coordinates (0..100) for FieldCast's SVG Football Field
 *  - Live ticking College Football Demo Mode (`?mode=demo`)
 */

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football';
const ESPN_STANDINGS_BASE = 'https://site.web.api.espn.com/apis/v2/sports/football/college-football/standings';

const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;
const META_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours for teams & conferences

const SIM_STARTED_AT = Date.now();

const SHORT_CONF_NAMES = {
  'Southeastern Conference': 'SEC',
  'Big Ten Conference': 'Big Ten',
  'Big 12 Conference': 'Big 12',
  'Atlantic Coast Conference': 'ACC',
  'Pac-12 Conference': 'Pac-12',
  'American Athletic Conference': 'American',
  'American Conference': 'American',
  'Mountain West Conference': 'MWC',
  'Mountain West': 'MWC',
  'Sun Belt Conference': 'Sun Belt',
  'Mid-American Conference': 'MAC',
  'Conference USA': 'CUSA',
  'FBS Independents': 'FBS Indep.',
  'FBS Indep.': 'FBS Indep.',
  'Missouri Valley Football Conference': 'MVFC',
  'Big Sky Conference': 'Big Sky',
  'Coastal Athletic Association': 'CAA',
  'CAA Football': 'CAA',
  'Southern Conference': 'SoCon',
  'Southland Conference': 'Southland',
  'Ivy League': 'Ivy',
  'Patriot League': 'Patriot',
  'Southwestern Athletic Conference': 'SWAC',
  'Mid-Eastern Athletic Conference': 'MEAC',
  'Northeast Conference': 'NEC',
  'United Athletic Conference': 'UAC',
  'Big South-OVC Football Association': 'Big South-OVC',
  'Pioneer Football League': 'Pioneer'
};

// Known ESPN college-football conferenceId -> shortName fallback map
const FALLBACK_CONF_ID_MAP = {
  '1': 'ACC',
  '4': 'Big 12',
  '5': 'Big Ten',
  '8': 'SEC',
  '9': 'Pac-12',
  '12': 'CUSA',
  '15': 'MAC',
  '17': 'MWC',
  '18': 'FBS Indep.',
  '37': 'Sun Belt',
  '151': 'American'
};

const scoreboardCache = new Map(); // cacheKey -> { data, fetchedAt }
const summaryCache = new Map();    // eventId -> { data, fetchedAt }
let teamMetaCache = {
  fetchedAt: 0,
  teams: [],
  teamConfMap: new Map(), // teamId -> { name, shortName }
  confIdMap: new Map(),   // confId -> { name, shortName }
  conferences: []
};

function shortenConference(name, fallbackAbbr) {
  if (!name) return fallbackAbbr || '';
  const stripped = String(name).replace(/\s*[-–]\s*(East|West|North|South|Atlantic|Coastal|Mountain)\s*$/i, '').trim();
  if (SHORT_CONF_NAMES[stripped]) return SHORT_CONF_NAMES[stripped];
  if (SHORT_CONF_NAMES[name]) return SHORT_CONF_NAMES[name];
  return stripped.replace(/\s+Conference$/i, '').replace(/\s+League$/i, '').trim() || fallbackAbbr || '';
}

function ensureHex(color, fallback = '#334155') {
  if (!color) return fallback;
  const cleaned = String(color).replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : fallback;
}

function parseLinescores(linescores) {
  if (!Array.isArray(linescores) || !linescores.length) return [0, 0, 0, 0];
  return linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0));
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'FieldCast/1.10 (Homelab Live Sports Viewer)',
        'Accept': 'application/json'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ESPN`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function ensureTeamAndConferenceMeta() {
  const now = Date.now();
  if (teamMetaCache.teams.length && (now - teamMetaCache.fetchedAt) < META_TTL_MS) {
    return teamMetaCache;
  }

  const teamConfMap = new Map();
  const confIdMap = new Map();
  const confList = [];
  const teamsById = new Map();

  for (const [cid, sn] of Object.entries(FALLBACK_CONF_ID_MAP)) {
    confIdMap.set(cid, { name: sn, shortName: sn });
  }

  const registerConf = (confId, rawName, rawShort) => {
    const shortName = shortenConference(rawName || rawShort, rawShort);
    if (!shortName || shortName === 'FBS' || shortName === 'FCS') return '';
    if (confId) {
      confIdMap.set(String(confId), { name: rawName || shortName, shortName });
    }
    if (!confList.some(c => c.shortName === shortName)) {
      confList.push({ name: rawName || shortName, shortName });
    }
    return shortName;
  };

  const ingestStandingsNode = (node, parentConfName = '', parentConfId = '') => {
    if (!node) return;
    const nodeId = node.id ? String(node.id) : parentConfId;
    const nodeName = node.name || parentConfName;
    const nodeShort = node.shortName || node.abbreviation || '';
    const isConf = Boolean(node.isConference) || (nodeId && nodeId !== '80' && nodeId !== '81' && !Array.isArray(node.children));
    const confShort = isConf ? registerConf(nodeId, nodeName, nodeShort) : shortenConference(parentConfName, '');

    const entries = node.standings?.entries || [];
    for (const entry of entries) {
      const t = entry?.team;
      if (!t || !t.id) continue;
      const tid = String(t.id);
      if (confShort) {
        teamConfMap.set(tid, { name: nodeName || confShort, shortName: confShort });
      }
      if (!teamsById.has(tid)) {
        teamsById.set(tid, {
          id: tid,
          sport: 'ncaaf',
          abbreviation: t.abbreviation || '',
          displayName: t.displayName || t.shortDisplayName || t.name || '',
          shortDisplayName: t.shortDisplayName || t.name || '',
          name: t.name || '',
          location: t.location || '',
          color: ensureHex(t.color, '#334155'),
          alternateColor: ensureHex(t.alternateColor, '#e2e8f0'),
          logo: t.logos?.[0]?.href || t.logo || '',
          conference: confShort || '',
          conferenceFull: nodeName || confShort || ''
        });
      }
    }

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        ingestStandingsNode(ch, isConf ? nodeName : parentConfName, isConf ? nodeId : parentConfId);
      }
    }
  };

  // 1. Fetch FBS (group=80) & FCS (group=81) standings in parallel to map every team -> conference
  const [fbsStandings, fcsStandings, confMeta, teamsRaw] = await Promise.all([
    fetchJson(`${ESPN_STANDINGS_BASE}?group=80`, 9000).catch(() => null),
    fetchJson(`${ESPN_STANDINGS_BASE}?group=81`, 9000).catch(() => null),
    fetchJson(`${ESPN_BASE}/scoreboard/conferences`, 7000).catch(() => null),
    fetchJson(`${ESPN_BASE}/teams?groups=80&limit=200`, 9000).catch(() => null)
  ]);

  if (confMeta?.conferences) {
    for (const c of confMeta.conferences) {
      if (c.groupId && c.groupId !== '80' && c.groupId !== '81') {
        registerConf(c.groupId, c.name, c.shortName);
      }
    }
  }
  if (fbsStandings) ingestStandingsNode(fbsStandings);
  if (fcsStandings) ingestStandingsNode(fcsStandings);

  // Enrich team colors & logos from /teams?groups=80 (standings doesn't always include hex colors)
  const rawList = teamsRaw?.sports?.[0]?.leagues?.[0]?.teams || [];
  for (const entry of rawList) {
    const t = entry.team || entry;
    const tid = String(t?.id || '');
    if (!tid) continue;
    const existing = teamsById.get(tid);
    const conf = teamConfMap.get(tid);
    const merged = {
      id: tid,
      sport: 'ncaaf',
      abbreviation: t.abbreviation || existing?.abbreviation || '',
      displayName: t.displayName || existing?.displayName || t.shortDisplayName || t.name || '',
      shortDisplayName: t.shortDisplayName || existing?.shortDisplayName || t.name || '',
      name: t.name || existing?.name || '',
      location: t.location || existing?.location || '',
      color: ensureHex(t.color, existing?.color || '#334155'),
      alternateColor: ensureHex(t.alternateColor, existing?.alternateColor || '#e2e8f0'),
      logo: t.logos?.[0]?.href || t.logo || existing?.logo || '',
      conference: conf?.shortName || existing?.conference || '',
      conferenceFull: conf?.name || existing?.conferenceFull || ''
    };
    if (merged.displayName) {
      teamsById.set(tid, merged);
    }
  }

  const teams = Array.from(teamsById.values())
    .filter(t => t.id && t.displayName)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const priority = ['SEC', 'Big Ten', 'Big 12', 'ACC', 'Pac-12', 'American', 'MWC', 'Sun Belt', 'MAC', 'CUSA', 'FBS Indep.'];
  confList.sort((a, b) => {
    const pa = priority.indexOf(a.shortName);
    const pb = priority.indexOf(b.shortName);
    if (pa !== -1 && pb !== -1) return pa - pb;
    if (pa !== -1) return -1;
    if (pb !== -1) return 1;
    return a.shortName.localeCompare(b.shortName);
  });

  teamMetaCache = { fetchedAt: now, teams, teamConfMap, confIdMap, conferences: confList };
  return teamMetaCache;
}

function resolveTeamConference(tid, conferenceId, meta) {
  const byTeam = meta?.teamConfMap?.get(tid);
  if (byTeam?.shortName) return byTeam.shortName;
  if (conferenceId) {
    const byId = meta?.confIdMap?.get(String(conferenceId));
    if (byId?.shortName) return byId.shortName;
    if (FALLBACK_CONF_ID_MAP[String(conferenceId)]) return FALLBACK_CONF_ID_MAP[String(conferenceId)];
  }
  return '';
}

function normalizeTeam(comp, situation, meta) {
  const t = comp?.team || {};
  const tid = String(comp?.id || t.id || '');
  const isHome = comp?.homeAway === 'home';
  const timeouts = isHome
    ? (situation?.homeTimeouts ?? 3)
    : (situation?.awayTimeouts ?? 3);

  const overallRecord = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall');
  const rankNum = Number(comp?.curatedRank?.current ?? 99);
  const rank = (rankNum >= 1 && rankNum <= 25) ? rankNum : null;
  const conferenceId = t.conferenceId ? String(t.conferenceId) : '';
  const conference = resolveTeamConference(tid, conferenceId, meta);

  return {
    id: tid,
    name: t.name || t.shortDisplayName || t.abbreviation || '',
    shortDisplayName: t.shortDisplayName || t.location || t.name || '',
    displayName: t.displayName || t.name || '',
    abbreviation: t.abbreviation || 'TBD',
    location: t.location || '',
    color: ensureHex(t.color, isHome ? '#1d4ed8' : '#b91c1c'),
    alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
    logo: t.logo || (t.logos?.[0]?.href) || '',
    score: Number(comp?.score ?? 0),
    record: overallRecord?.summary || '',
    rank,
    conference,
    conferenceId,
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

function normalizeScoreboardEvent(event, defaultWeekLabel, meta) {
  const comp = event?.competitions?.[0] || {};
  const competitors = comp.competitors || [];
  const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
  const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];
  const sit = comp.situation || null;

  const home = normalizeTeam(homeComp, sit, meta);
  const away = normalizeTeam(awayComp, sit, meta);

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

  const conferences = Array.from(new Set([away.conference, home.conference].filter(Boolean)));
  const isRanked = Boolean(away.rank || home.rank);
  const topRank = Math.min(away.rank || 99, home.rank || 99);
  const notes = (comp.notes || []).map(n => n.headline).filter(Boolean);
  const oddsRaw = comp.odds?.[0];
  const venueRaw = comp.venue;
  const weatherRaw = event.weather;

  return {
    id: String(event.id),
    sport: 'ncaaf',
    sportType: 'football',
    isDemo: false,
    shortName: event.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
    name: event.name || `${away.displayName} at ${home.displayName}`,
    date: event.date || '',
    week: notes[0] || defaultWeekLabel || '',
    conferences,
    isRanked,
    topRank: topRank <= 25 ? topRank : null,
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
  const teamId = String(team.id || '');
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

// ======================== LIVE DEMO SIMULATION ========================

function buildDemoState() {
  const elapsedSec = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
  const step = Math.floor(elapsedSec / 6) % 6;

  const sugarDriveSteps = [
    {
      down: 1, distance: 10, yardLine: 68, yte: 32, downText: '1st & 10 at OSU 32',
      clock: '3:42', homeScore: 27, awayScore: 24,
      play: { id: 'cfp-p1', sequence: 1, text: 'C. Beck pass complete to D. Bell for 14 yds to the OSU 32 (1st down).', playKind: 'pass', typeText: 'Pass Reception', statYardage: 14, startYardLine: 54, endYardLine: 68, down: 1, distance: 10, downDistanceText: '1st & 10 at OSU 46', period: 4, clock: '3:42' }
    },
    {
      down: 2, distance: 4, yardLine: 74, yte: 26, downText: '2nd & 4 at OSU 26',
      clock: '3:08', homeScore: 27, awayScore: 24,
      play: { id: 'cfp-p2', sequence: 2, text: 'T. Etienne rush up the middle for 6 yds to the OSU 26.', playKind: 'rush', typeText: 'Rush', statYardage: 6, startYardLine: 68, endYardLine: 74, down: 1, distance: 10, downDistanceText: '1st & 10 at OSU 32', period: 4, clock: '3:08' }
    },
    {
      down: 1, distance: 10, yardLine: 84, yte: 16, downText: '1st & 10 at OSU 16',
      clock: '2:31', homeScore: 27, awayScore: 24,
      play: { id: 'cfp-p3', sequence: 3, text: 'C. Beck pass complete to O. Delp over the middle for 10 yds to the OSU 16 (RED ZONE).', playKind: 'pass', typeText: 'Pass Reception', statYardage: 10, startYardLine: 74, endYardLine: 84, down: 2, distance: 4, downDistanceText: '2nd & 4 at OSU 26', period: 4, clock: '2:31' }
    },
    {
      down: 2, distance: 10, yardLine: 84, yte: 16, downText: '2nd & 10 at OSU 16',
      clock: '1:58', homeScore: 27, awayScore: 24,
      play: { id: 'cfp-p4', sequence: 4, text: 'C. Beck pass incomplete to A. Smith in the corner of the end zone.', playKind: 'incomplete', typeText: 'Pass Incompletion', statYardage: 0, startYardLine: 84, endYardLine: 84, down: 1, distance: 10, downDistanceText: '1st & 10 at OSU 16', period: 4, clock: '1:58' }
    },
    {
      down: 3, distance: 3, yardLine: 91, yte: 9, downText: '3rd & 3 at OSU 9',
      clock: '1:24', homeScore: 27, awayScore: 24,
      play: { id: 'cfp-p5', sequence: 5, text: 'N. Frazier rush right end for 7 yds to the OSU 9.', playKind: 'rush', typeText: 'Rush', statYardage: 7, startYardLine: 84, endYardLine: 91, down: 2, distance: 10, downDistanceText: '2nd & 10 at OSU 16', period: 4, clock: '1:24' }
    },
    {
      down: 1, distance: 0, yardLine: 100, yte: 0, downText: 'TOUCHDOWN GEORGIA!',
      clock: '0:49', homeScore: 34, awayScore: 24,
      play: { id: 'cfp-p6', sequence: 6, text: 'C. Beck pass complete to D. Bell for 9 yds for a TOUCHDOWN! (P. Woodring kick GOOD)', playKind: 'touchdown', typeText: 'Passing Touchdown', statYardage: 9, scoringPlay: true, scoreValue: 7, startYardLine: 91, endYardLine: 100, down: 3, distance: 3, downDistanceText: '3rd & 3 at OSU 9', period: 4, clock: '0:49' }
    }
  ];

  const cur = sugarDriveSteps[step];
  const playsSoFar = sugarDriveSteps.slice(0, step + 1).map(s => ({
    ...s.play,
    awayScore: s.awayScore,
    homeScore: s.homeScore,
    possessionTeamId: '61',
    endTeamId: '61',
    possessionSide: 'home',
    scoringPlay: Boolean(s.play.scoringPlay),
    scoreValue: s.play.scoreValue || 0
  }));

  const g1 = {
    id: 'sim-ncaaf-1',
    sport: 'ncaaf',
    sportType: 'football',
    isDemo: true,
    shortName: 'OSU vs UGA',
    name: 'Ohio State Buckeyes vs Georgia Bulldogs',
    date: new Date().toISOString(),
    week: 'CFP Semifinal · Sugar Bowl (Demo)',
    conferences: ['Big Ten', 'SEC'],
    isRanked: true,
    topRank: 1,
    status: { state: 'in', detail: `${cur.clock} - 4th`, shortDetail: `${cur.clock} - 4th`, clock: cur.clock, period: 4, isHalftime: false, isFinal: false },
    away: {
      id: '194', name: 'Buckeyes', shortDisplayName: 'Ohio State', displayName: 'Ohio State Buckeyes',
      abbreviation: 'OSU', location: 'Ohio State', color: '#bb0000', alternateColor: '#666666',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/194.png',
      score: cur.awayScore, record: '12-1', rank: 4, conference: 'Big Ten',
      linescores: [7, 10, 7, 0], timeouts: 2, winner: false
    },
    home: {
      id: '61', name: 'Bulldogs', shortDisplayName: 'Georgia', displayName: 'Georgia Bulldogs',
      abbreviation: 'UGA', location: 'Georgia', color: '#ba0c2f', alternateColor: '#000000',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/61.png',
      score: cur.homeScore, record: '13-0', rank: 1, conference: 'SEC',
      linescores: [7, 7, 13, cur.homeScore - 27], timeouts: 2, winner: false
    },
    situation: {
      down: cur.down,
      distance: cur.distance,
      yardLine: cur.yardLine,
      yardsToEndzone: cur.yte,
      downDistanceText: cur.downText,
      shortDownDistanceText: cur.downText,
      possessionText: cur.yte > 0 ? `OSU ${cur.yte}` : 'END ZONE',
      possessionTeamId: '61',
      possessionSide: 'home',
      isRedZone: cur.yte > 0 && cur.yte <= 20,
      homeTimeouts: 2,
      awayTimeouts: 2,
      lastPlayText: cur.play.text
    },
    broadcasts: ['ESPN'],
    venue: { name: 'Caesars Superdome', city: 'New Orleans', state: 'LA', indoor: true },
    weather: { displayValue: 'Indoors', temperature: 72 },
    odds: { details: 'UGA -2.5', overUnder: 54.5 }
  };

  const g2 = {
    id: 'sim-ncaaf-2',
    sport: 'ncaaf',
    sportType: 'football',
    isDemo: true,
    shortName: 'ALA @ TEX',
    name: 'Alabama Crimson Tide at Texas Longhorns',
    date: new Date().toISOString(),
    week: 'CFP Quarterfinal · Peach Bowl (Demo)',
    conferences: ['SEC'],
    isRanked: true,
    topRank: 3,
    status: { state: 'in', detail: '6:15 - 3rd', shortDetail: '6:15 - 3rd', clock: '6:15', period: 3, isHalftime: false, isFinal: false },
    away: {
      id: '333', name: 'Crimson Tide', shortDisplayName: 'Alabama', displayName: 'Alabama Crimson Tide',
      abbreviation: 'ALA', location: 'Alabama', color: '#9e1b32', alternateColor: '#ffffff',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/333.png',
      score: 17, record: '11-2', rank: 7, conference: 'SEC',
      linescores: [7, 7, 3, 0], timeouts: 3, winner: false
    },
    home: {
      id: '251', name: 'Longhorns', shortDisplayName: 'Texas', displayName: 'Texas Longhorns',
      abbreviation: 'TEX', location: 'Texas', color: '#bf5700', alternateColor: '#ffffff',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/251.png',
      score: 21, record: '12-1', rank: 3, conference: 'SEC',
      linescores: [7, 14, 0, 0], timeouts: 3, winner: false
    },
    situation: {
      down: 2, distance: 7, yardLine: 38, yardsToEndzone: 38,
      downDistanceText: '2nd & 7 at TEX 38', shortDownDistanceText: '2nd & 7 at TEX 38',
      possessionText: 'TEX 38', possessionTeamId: '333', possessionSide: 'away',
      isRedZone: false, homeTimeouts: 3, awayTimeouts: 3,
      lastPlayText: 'J. Milroe scramble left for 3 yds to the TEX 38.'
    },
    broadcasts: ['ABC', 'ESPN'],
    venue: { name: 'Mercedes-Benz Stadium', city: 'Atlanta', state: 'GA', indoor: true },
    weather: { displayValue: 'Indoors', temperature: 70 },
    odds: { details: 'TEX -3.5', overUnder: 56.5 }
  };

  const g3 = {
    id: 'sim-ncaaf-3',
    sport: 'ncaaf',
    sportType: 'football',
    isDemo: true,
    shortName: 'PSU vs ORE',
    name: 'Penn State Nittany Lions vs Oregon Ducks',
    date: new Date().toISOString(),
    week: 'CFP Quarterfinal · Rose Bowl (Demo)',
    conferences: ['Big Ten'],
    isRanked: true,
    topRank: 2,
    status: { state: 'in', detail: '4:12 - 2nd', shortDetail: '4:12 - 2nd', clock: '4:12', period: 2, isHalftime: false, isFinal: false },
    away: {
      id: '213', name: 'Nittany Lions', shortDisplayName: 'Penn State', displayName: 'Penn State Nittany Lions',
      abbreviation: 'PSU', location: 'Penn State', color: '#041e42', alternateColor: '#ffffff',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/213.png',
      score: 14, record: '11-2', rank: 6, conference: 'Big Ten',
      linescores: [7, 7, 0, 0], timeouts: 2, winner: false
    },
    home: {
      id: '2483', name: 'Ducks', shortDisplayName: 'Oregon', displayName: 'Oregon Ducks',
      abbreviation: 'ORE', location: 'Oregon', color: '#154733', alternateColor: '#fee123',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2483.png',
      score: 17, record: '13-0', rank: 2, conference: 'Big Ten',
      linescores: [10, 7, 0, 0], timeouts: 3, winner: false
    },
    situation: {
      down: 1, distance: 10, yardLine: 86, yardsToEndzone: 14,
      downDistanceText: '1st & 10 at PSU 14', shortDownDistanceText: '1st & 10 at PSU 14',
      possessionText: 'PSU 14', possessionTeamId: '2483', possessionSide: 'home',
      isRedZone: true, homeTimeouts: 3, awayTimeouts: 2,
      lastPlayText: 'D. Gabriel pass complete to T. Johnson for 22 yds to the PSU 14 (RED ZONE).'
    },
    broadcasts: ['ESPN'],
    venue: { name: 'Rose Bowl', city: 'Pasadena', state: 'CA', indoor: false },
    weather: { displayValue: 'Clear, 66°F', temperature: 66 },
    odds: { details: 'ORE -4.0', overUnder: 51.5 }
  };

  return { games: [g1, g2, g3], sugarPlays: playsSoFar };
}

function getDemoScoreboard() {
  const { games } = buildDemoState();
  return {
    sport: 'ncaaf',
    mode: 'demo',
    season: String(new Date().getFullYear()),
    week: 'CFP Playoff · Demo',
    updatedAt: new Date().toISOString(),
    games
  };
}

function getDemoSummary(eventId) {
  const { games, sugarPlays } = buildDemoState();
  const game = games.find(g => g.id === eventId) || games[0];
  const isSugar = game.id === 'sim-ncaaf-1';
  const currentDrive = isSugar
    ? {
        id: 'sim-drive-cur',
        description: `${sugarPlays.length} plays, ${Math.max(0, (sugarPlays[sugarPlays.length - 1]?.endYardLine || 54) - 54)} yards`,
        teamId: game.home.id,
        teamAbbr: game.home.abbreviation,
        teamName: game.home.displayName,
        teamLogo: game.home.logo,
        result: game.home.score > 27 ? 'TD' : 'IN PROGRESS',
        isScore: game.home.score > 27,
        yards: Math.max(0, (sugarPlays[sugarPlays.length - 1]?.endYardLine || 54) - 54),
        timeElapsed: '2:53',
        plays: sugarPlays
      }
    : {
        id: 'sim-drive-alt',
        description: '4 plays, 36 yards',
        teamId: game.situation?.possessionTeamId || game.home.id,
        teamAbbr: game.situation?.possessionSide === 'away' ? game.away.abbreviation : game.home.abbreviation,
        teamName: game.situation?.possessionSide === 'away' ? game.away.displayName : game.home.displayName,
        teamLogo: game.situation?.possessionSide === 'away' ? game.away.logo : game.home.logo,
        result: 'IN PROGRESS',
        isScore: false,
        yards: 36,
        timeElapsed: '2:10',
        plays: [
          {
            id: `${game.id}-p1`,
            sequence: 1,
            text: game.situation?.lastPlayText || 'Play in progress.',
            playKind: 'pass',
            typeText: 'Pass Reception',
            statYardage: 14,
            scoringPlay: false,
            scoreValue: 0,
            period: game.status.period,
            clock: game.status.clock,
            awayScore: game.away.score,
            homeScore: game.home.score,
            possessionTeamId: game.situation?.possessionTeamId || game.home.id,
            endTeamId: game.situation?.possessionTeamId || game.home.id,
            possessionSide: game.situation?.possessionSide || 'home',
            startYardLine: Math.max(10, Math.min(90, (game.situation?.yardLine ?? 50) - 14)),
            endYardLine: game.situation?.yardLine ?? 50,
            down: game.situation?.down || 1,
            distance: game.situation?.distance || 10,
            downDistanceText: game.situation?.downDistanceText || ''
          }
        ]
      };

  return {
    mode: 'demo',
    sportType: 'football',
    updatedAt: new Date().toISOString(),
    game,
    drives: { current: currentDrive, previous: [] },
    scoringPlays: [
      { id: 'sp-1', text: `${game.away.shortDisplayName} 28 yd pass touchdown`, clock: '9:14', period: 1, teamAbbr: game.away.abbreviation, teamColor: game.away.color, awayScore: 7, homeScore: 0 },
      { id: 'sp-2', text: `${game.home.shortDisplayName} 12 yd rush touchdown`, clock: '4:02', period: 1, teamAbbr: game.home.abbreviation, teamColor: game.home.color, awayScore: 7, homeScore: 7 },
      { id: 'sp-3', text: `${game.home.shortDisplayName} 38 yd field goal GOOD`, clock: '1:18', period: 2, teamAbbr: game.home.abbreviation, teamColor: game.home.color, awayScore: 14, homeScore: 17 }
    ],
    winProbability: [
      { playId: 'wp-1', homeWinPct: 0.52, awayWinPct: 0.48 },
      { playId: 'wp-2', homeWinPct: 0.44, awayWinPct: 0.56 },
      { playId: 'wp-3', homeWinPct: 0.58, awayWinPct: 0.42 },
      { playId: 'wp-4', homeWinPct: 0.67, awayWinPct: 0.33 },
      { playId: 'wp-5', homeWinPct: game.home.score >= 34 ? 0.91 : 0.74, awayWinPct: game.home.score >= 34 ? 0.09 : 0.26 }
    ],
    teamStats: [
      { key: 'totalYards', label: 'Total Yards', away: '382', home: '418' },
      { key: 'netPassingYards', label: 'Passing Yards', away: '254', home: '271' },
      { key: 'rushingYards', label: 'Rushing Yards', away: '128', home: '147' },
      { key: 'firstDowns', label: 'First Downs', away: '21', home: '24' },
      { key: 'thirdDownEff', label: '3rd Down Eff', away: '6-12', home: '8-13' },
      { key: 'turnovers', label: 'Turnovers', away: '1', home: '0' },
      { key: 'possessionTime', label: 'Time of Poss', away: '27:42', home: '31:29' }
    ],
    leaders: [
      { category: 'Passing', away: { name: 'W. Howard', stats: '21/30, 254 YDS, 2 TD', headshot: '' }, home: { name: 'C. Beck', stats: '24/33, 271 YDS, 3 TD', headshot: '' } },
      { category: 'Rushing', away: { name: 'T. Henderson', stats: '16 CAR, 89 YDS, 1 TD', headshot: '' }, home: { name: 'T. Etienne', stats: '18 CAR, 102 YDS, 1 TD', headshot: '' } },
      { category: 'Receiving', away: { name: 'J. Smith', stats: '7 REC, 118 YDS, 1 TD', headshot: '' }, home: { name: 'D. Bell', stats: '6 REC, 94 YDS, 1 TD', headshot: '' } }
    ]
  };
}

// ======================== PUBLIC ADAPTER API ========================

async function getScoreboard({ mode = 'live', dates = null } = {}) {
  if (mode === 'demo') return getDemoScoreboard();

  const cacheKey = dates || 'current';
  const now = Date.now();
  const cached = scoreboardCache.get(cacheKey);
  if (cached && (now - cached.fetchedAt) < SCOREBOARD_TTL_MS) {
    return cached.data;
  }

  const meta = await ensureTeamAndConferenceMeta();

  try {
    let rawEvents = [];
    let seasonYear = '';
    let weekLabel = '';

    if (dates) {
      const raw = await fetchJson(`${ESPN_BASE}/scoreboard?groups=80&dates=${encodeURIComponent(dates)}&limit=300`);
      rawEvents = raw.events || [];
      seasonYear = raw.season?.year || '';
      weekLabel = raw.week?.number ? `Week ${raw.week.number}` : (raw.season?.slug || '');
      if (!rawEvents.length) {
        const allRaw = await fetchJson(`${ESPN_BASE}/scoreboard?dates=${encodeURIComponent(dates)}&limit=300`).catch(() => null);
        if (allRaw?.events?.length) {
          rawEvents = allRaw.events;
          seasonYear = seasonYear || allRaw.season?.year || '';
        }
      }
    } else {
      const raw = await fetchJson(`${ESPN_BASE}/scoreboard?groups=80&limit=300`);
      rawEvents = raw.events || [];
      seasonYear = raw.season?.year || '';
      const seasonType = raw.season?.type;
      weekLabel = seasonType === 3
        ? 'Bowls & CFP'
        : (raw.week?.number ? `Week ${raw.week.number}` : 'NCAA Football');

      // During late-season transition weeks (e.g. Army-Navy week before Bowls begin),
      // also include upcoming/live Bowl & CFP postseason games so the full slate is immediately browsable!
      if (rawEvents.length < 10 && seasonType !== 3) {
        const bowls = await fetchJson(`${ESPN_BASE}/scoreboard?groups=80&seasontype=3&limit=100`, 8000).catch(() => null);
        if (bowls?.events?.length) {
          const seen = new Set(rawEvents.map(e => String(e.id)));
          for (const ev of bowls.events) {
            if (!seen.has(String(ev.id))) {
              seen.add(String(ev.id));
              rawEvents.push(ev);
            }
          }
          weekLabel = raw.week?.number ? `Week ${raw.week.number} + Bowls & CFP` : 'Bowls & CFP';
        }
      }
    }

    const games = rawEvents.map(ev => normalizeScoreboardEvent(ev, weekLabel, meta));

    // Sort: LIVE games first (Red Zone -> Top 25 -> kickoff), then Upcoming (kickoff time), then Final
    const stateOrder = { in: 0, pre: 1, post: 2 };
    games.sort((a, b) => {
      const sa = stateOrder[a.status.state] ?? 3;
      const sb = stateOrder[b.status.state] ?? 3;
      if (sa !== sb) return sa - sb;
      if (a.status.state === 'in') {
        const ra = a.situation?.isRedZone ? 0 : 1;
        const rb = b.situation?.isRedZone ? 0 : 1;
        if (ra !== rb) return ra - rb;
        const rka = a.topRank ?? 99;
        const rkb = b.topRank ?? 99;
        if (rka !== rkb) return rka - rkb;
      }
      const ta = new Date(a.date).getTime() || 0;
      const tb = new Date(b.date).getTime() || 0;
      if (ta !== tb) return ta - tb;
      return (a.topRank ?? 99) - (b.topRank ?? 99);
    });

    const result = {
      sport: 'ncaaf',
      mode: 'live',
      season: String(seasonYear),
      week: weekLabel,
      updatedAt: new Date().toISOString(),
      games
    };

    scoreboardCache.set(cacheKey, { data: result, fetchedAt: now });
    return result;
  } catch (err) {
    if (cached) {
      return { ...cached.data, stale: true, error: err.message };
    }
    throw err;
  }
}

async function getGameSummary(eventId, { mode = 'live' } = {}) {
  if (mode === 'demo' || String(eventId).startsWith('sim-')) {
    return getDemoSummary(eventId);
  }

  const now = Date.now();
  const cached = summaryCache.get(eventId);
  if (cached && (now - cached.fetchedAt) < SUMMARY_TTL_MS) {
    return cached.data;
  }

  const meta = await ensureTeamAndConferenceMeta();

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
    const home = sbGame ? { ...sbGame.home } : normalizeTeam(homeComp, null, meta);
    const away = sbGame ? { ...sbGame.away } : normalizeTeam(awayComp, null, meta);

    // Ensure team colors/logos from boxscore if missing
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
      .reverse();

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
    const notes = (raw.header?.gameNote ? [raw.header.gameNote] : [])
      .concat((comp.notes || []).map(n => n.headline).filter(Boolean));

    const game = sbGame ? { ...sbGame, away, home, situation } : {
      id: String(eventId),
      sport: 'ncaaf',
      sportType: 'football',
      isDemo: false,
      shortName: `${away.abbreviation} @ ${home.abbreviation}`,
      name: `${away.displayName} at ${home.displayName}`,
      date: comp.date || '',
      week: notes[0] || (raw.header?.week ? `Week ${raw.header.week}` : 'NCAA Football'),
      conferences: Array.from(new Set([away.conference, home.conference].filter(Boolean))),
      isRanked: Boolean(away.rank || home.rank),
      topRank: Math.min(away.rank || 99, home.rank || 99) <= 25 ? Math.min(away.rank || 99, home.rank || 99) : null,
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
      sportType: 'football',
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

    summaryCache.set(eventId, { data: summary, fetchedAt: now });
    return summary;
  } catch (err) {
    if (cached) {
      return { ...cached.data, stale: true, error: err.message };
    }
    throw err;
  }
}

async function getTeams() {
  const meta = await ensureTeamAndConferenceMeta();
  return {
    sport: 'ncaaf',
    conferences: meta.conferences,
    teams: meta.teams
  };
}

module.exports = {
  id: 'ncaaf',
  name: 'NCAAF',
  displayName: 'NCAA Football',
  sportType: 'football',
  isCollege: true,
  supported: true,
  getScoreboard,
  getGameSummary,
  getTeams
};
