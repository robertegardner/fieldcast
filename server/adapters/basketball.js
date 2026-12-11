/**
 * ESPN Public Basketball Adapter Factory
 * Powers NCAA Men's Basketball (ncaam), NCAA Women's Basketball (ncaaw), and NBA (nba).
 * Features:
 *  - Full Division I slate support (groups=50&limit=300) for NCAA so every game is discoverable
 *  - Automatic Conference lookup via ESPN /groups endpoint (SEC, Big Ten, ACC, Big 12, Big East, etc.)
 *  - AP / Coaches Poll Top 25 rankings extraction
 *  - Full team directory (/teams?limit=500) for Favorite Teams search
 *  - Real court shot-chart coordinates (x: 0..50, y: 0..47) + play-by-play + team stats + leaders
 *  - Built-in live ticking Basketball simulation mode (?mode=demo)
 */

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/basketball';
const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;
const META_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours for teams & conferences

const SIM_STARTED_AT = Date.now();

const SHORT_CONF_NAMES = {
  'Atlantic Coast Conference': 'ACC',
  'Southeastern Conference': 'SEC',
  'Big Ten Conference': 'Big Ten',
  'Big 12 Conference': 'Big 12',
  'Big East Conference': 'Big East',
  'Pac-12 Conference': 'Pac-12',
  'American Athletic Conference': 'American',
  'American Conference': 'American',
  'Atlantic 10 Conference': 'A-10',
  'Mountain West Conference': 'MWC',
  'West Coast Conference': 'WCC',
  'Missouri Valley Conference': 'MVC',
  'Mid-American Conference': 'MAC',
  'Conference USA': 'CUSA',
  'Sun Belt Conference': 'Sun Belt',
  'Ivy League': 'Ivy',
  'Patriot League': 'Patriot',
  'Southern Conference': 'SoCon',
  'Colonial Athletic Association': 'CAA',
  'Coastal Athletic Association': 'CAA',
  'Horizon League': 'Horizon',
  'Metro Atlantic Athletic Conference': 'MAAC',
  'Western Athletic Conference': 'WAC',
  'Big Sky Conference': 'Big Sky',
  'Big West Conference': 'Big West',
  'Big South Conference': 'Big South',
  'America East Conference': 'AmEast',
  'Atlantic Sun Conference': 'ASUN',
  'Ohio Valley Conference': 'OVC',
  'Summit League': 'Summit',
  'Southland Conference': 'Southland',
  'Southwestern Athletic Conference': 'SWAC',
  'Mid-Eastern Athletic Conference': 'MEAC',
  'Northeast Conference': 'NEC',
  'Division I Independents': 'Ind'
};

function shortenConference(name, fallbackAbbr) {
  if (!name) return fallbackAbbr || '';
  if (SHORT_CONF_NAMES[name]) return SHORT_CONF_NAMES[name];
  return name.replace(/\s+Conference$/i, '').replace(/\s+League$/i, '').trim() || fallbackAbbr || '';
}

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

function parseLinescores(linescores, expectedPeriods) {
  if (!Array.isArray(linescores) || !linescores.length) {
    return Array.from({ length: expectedPeriods }, () => 0);
  }
  return linescores.map(l => Number(l?.value ?? l?.displayValue ?? 0));
}

function createBasketballAdapter({ id, leaguePath, name, displayName, isCollege = true, periodsPerGame = 2 }) {
  const leagueBase = `${BASE}/${leaguePath}`;
  const scoreboardCache = new Map(); // cacheKey -> { data, fetchedAt }
  const summaryCache = new Map();    // eventId -> { data, fetchedAt }
  let teamMetaCache = { fetchedAt: 0, teams: [], teamConfMap: new Map(), conferences: [] };

  async function ensureTeamAndConferenceMeta() {
    const now = Date.now();
    if (teamMetaCache.teams.length && (now - teamMetaCache.fetchedAt) < META_TTL_MS) {
      return teamMetaCache;
    }

    const teamConfMap = new Map(); // teamId -> { name, shortName }
    const confList = [];

    // 1. Fetch conference/division groupings
    try {
      const grp = await fetchJson(`${leagueBase}/groups`, 9000);
      const rootGroups = grp.groups || [];
      const flattened = [];
      for (const g of rootGroups) {
        if (Array.isArray(g.children) && g.children.length) {
          flattened.push(...g.children);
        } else {
          flattened.push(g);
        }
      }
      for (const c of flattened) {
        const shortName = shortenConference(c.name, c.abbreviation);
        if (shortName && !confList.some(x => x.shortName === shortName)) {
          confList.push({ name: c.name || shortName, shortName });
        }
        for (const t of (c.teams || [])) {
          if (t?.id) {
            teamConfMap.set(String(t.id), { name: c.name || shortName, shortName });
          }
        }
      }
    } catch (err) {
      console.warn(`[${id}] Groups fetch warning:`, err.message);
    }

    // 2. Fetch full team list for Favorite Teams picker
    let teams = [];
    try {
      const tRaw = await fetchJson(`${leagueBase}/teams?limit=500`, 9000);
      const rawList = tRaw.sports?.[0]?.leagues?.[0]?.teams || [];
      teams = rawList.map(entry => {
        const t = entry.team || entry;
        const tid = String(t.id || '');
        const conf = teamConfMap.get(tid);
        return {
          id: tid,
          sport: id,
          abbreviation: t.abbreviation || '',
          displayName: t.displayName || t.shortDisplayName || t.name || '',
          shortDisplayName: t.shortDisplayName || t.name || '',
          name: t.name || '',
          location: t.location || '',
          color: ensureHex(t.color, '#334155'),
          alternateColor: ensureHex(t.alternateColor, '#e2e8f0'),
          logo: t.logos?.[0]?.href || t.logo || '',
          conference: conf?.shortName || '',
          conferenceFull: conf?.name || ''
        };
      }).filter(t => t.id && t.displayName);

      teams.sort((a, b) => a.displayName.localeCompare(b.displayName));
    } catch (err) {
      console.warn(`[${id}] Teams fetch warning:`, err.message);
    }

    confList.sort((a, b) => a.shortName.localeCompare(b.shortName));
    teamMetaCache = { fetchedAt: now, teams, teamConfMap, conferences: confList };
    return teamMetaCache;
  }

  function normalizeTeam(comp, teamConfMap) {
    const t = comp?.team || {};
    const tid = String(comp?.id || t.id || '');
    const isHome = comp?.homeAway === 'home';
    const overallRec = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall');
    const rankNum = Number(comp?.curatedRank?.current ?? 99);
    const rank = (rankNum >= 1 && rankNum <= 25) ? rankNum : null;
    const conf = teamConfMap.get(tid);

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
      record: overallRec?.summary || '',
      rank,
      conference: conf?.shortName || '',
      conferenceId: t.conferenceId ? String(t.conferenceId) : '',
      linescores: parseLinescores(comp?.linescores, periodsPerGame),
      timeouts: 0,
      winner: Boolean(comp?.winner)
    };
  }

  function normalizeEvent(ev, teamConfMap) {
    const comp = ev?.competitions?.[0] || {};
    const competitors = comp.competitors || [];
    const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
    const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

    const home = normalizeTeam(homeComp, teamConfMap);
    const away = normalizeTeam(awayComp, teamConfMap);

    const st = ev?.status || comp?.status || {};
    const stType = st.type || {};
    const state = stType.state || 'pre';

    const conferences = Array.from(new Set([away.conference, home.conference].filter(Boolean)));
    const isRanked = Boolean(away.rank || home.rank);
    const topRank = Math.min(away.rank || 99, home.rank || 99);
    const notes = (comp.notes || []).map(n => n.headline).filter(Boolean);
    const oddsRaw = comp.odds?.[0];

    return {
      id: String(ev.id),
      sport: id,
      sportType: 'basketball',
      isDemo: false,
      shortName: ev.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
      name: ev.name || `${away.displayName} at ${home.displayName}`,
      date: ev.date || '',
      week: notes[0] || '',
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
      situation: state === 'in' ? {
        down: 0,
        distance: 0,
        yardLine: null,
        downDistanceText: stType.shortDetail || '',
        shortDownDistanceText: stType.shortDetail || '',
        possessionSide: null,
        isRedZone: false,
        lastPlayText: comp.situation?.lastPlay?.text || ''
      } : null,
      broadcasts: normalizeBroadcasts(comp.broadcasts),
      venue: comp.venue ? {
        name: comp.venue.fullName || '',
        city: comp.venue.address?.city || '',
        state: comp.venue.address?.state || '',
        indoor: true
      } : null,
      weather: null,
      odds: oddsRaw ? {
        details: oddsRaw.details || '',
        overUnder: oddsRaw.overUnder ?? null
      } : null
    };
  }

  function buildDemoData() {
    const elapsed = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
    const step = Math.floor(elapsed / 7) % 6;

    const specs = [
      {
        id: `sim-${id}-1`,
        away: { id: '150', abbreviation: 'DUKE', name: 'Blue Devils', shortDisplayName: 'Duke', displayName: 'Duke Blue Devils', color: '#003087', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/150.png', record: '9-1', rank: 4, conference: 'ACC' },
        home: { id: '153', abbreviation: 'UNC', name: 'Tar Heels', shortDisplayName: 'North Carolina', displayName: 'North Carolina Tar Heels', color: '#7bafd4', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/153.png', record: '8-2', rank: 9, conference: 'ACC' },
        broadcast: 'ESPN', venue: 'Dean E. Smith Center', baseA: 64, baseH: 63
      },
      {
        id: `sim-${id}-2`,
        away: { id: '2305', abbreviation: 'KU', name: 'Jayhawks', shortDisplayName: 'Kansas', displayName: 'Kansas Jayhawks', color: '#0051ba', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2305.png', record: '10-0', rank: 1, conference: 'Big 12' },
        home: { id: '66', abbreviation: 'ISU', name: 'Cyclones', shortDisplayName: 'Iowa State', displayName: 'Iowa State Cyclones', color: '#c8102e', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/66.png', record: '8-1', rank: 5, conference: 'Big 12' },
        broadcast: 'CBS', venue: 'Hilton Coliseum', baseA: 58, baseH: 59
      },
      {
        id: `sim-${id}-3`,
        away: { id: '2509', abbreviation: 'PUR', name: 'Boilermakers', shortDisplayName: 'Purdue', displayName: 'Purdue Boilermakers', color: '#cfb991', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2509.png', record: '8-2', rank: 11, conference: 'Big Ten' },
        home: { id: '127', abbreviation: 'MSU', name: 'Spartans', shortDisplayName: 'Michigan State', displayName: 'Michigan State Spartans', color: '#18453b', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/127.png', record: '8-2', rank: 16, conference: 'Big Ten' },
        broadcast: 'FOX', venue: 'Breslin Center', baseA: 52, baseH: 50
      },
      {
        id: `sim-${id}-4`,
        away: { id: '96', abbreviation: 'UK', name: 'Wildcats', shortDisplayName: 'Kentucky', displayName: 'Kentucky Wildcats', color: '#0033a0', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/96.png', record: '9-1', rank: 6, conference: 'SEC' },
        home: { id: '2633', abbreviation: 'TENN', name: 'Volunteers', shortDisplayName: 'Tennessee', displayName: 'Tennessee Volunteers', color: '#ff8200', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2633.png', record: '9-0', rank: 2, conference: 'SEC' },
        broadcast: 'ESPN', venue: 'Food City Center', baseA: 61, baseH: 62
      }
    ];

    const script = [
      { side: 'away', make: true, val: 3, x: 9, y: 23, clock: '2:45', text: 'makes 25-foot three point jumper from left wing.' },
      { side: 'home', make: true, val: 2, x: 26, y: 4, clock: '2:18', text: 'makes driving finger roll layup.' },
      { side: 'away', make: false, val: 3, x: 40, y: 22, clock: '1:54', text: 'misses 24-foot three point jumper.' },
      { side: 'home', make: true, val: 3, x: 25, y: 25, clock: '1:28', text: 'makes step-back three point jumper at top of the key!' },
      { side: 'away', make: true, val: 2, x: 22, y: 8, clock: '0:56', text: 'makes floating jump shot in the lane.' },
      { side: 'home', make: true, val: 2, x: 28, y: 3, clock: '0:24', text: 'makes alley-oop dunk! Crowd erupts!' }
    ];

    const games = specs.map(sp => {
      let aScore = sp.baseA;
      let hScore = sp.baseH;
      const plays = [];
      for (let i = 0; i <= step; i++) {
        const sc = script[i];
        if (sc.make) {
          if (sc.side === 'away') aScore += sc.val;
          else hScore += sc.val;
        }
        const actor = sc.side === 'away' ? sp.away : sp.home;
        plays.push({
          id: `${sp.id}-p-${i}`,
          sequence: i + 1,
          text: `${actor.shortDisplayName} ${sc.text}`,
          playKind: sc.make ? (sc.val === 3 ? 'three_pt' : 'made_shot') : 'missed_shot',
          typeText: sc.make ? `+${sc.val} PT` : 'MISS',
          statYardage: sc.make ? sc.val : 0,
          scoringPlay: sc.make,
          shootingPlay: true,
          scoreValue: sc.val,
          period: 2,
          clock: sc.clock,
          awayScore: aScore,
          homeScore: hScore,
          teamId: actor.id,
          teamSide: sc.side,
          coordX: sc.x,
          coordY: sc.y
        });
      }
      const last = plays[plays.length - 1];
      const gameObj = {
        id: sp.id,
        sport: id,
        sportType: 'basketball',
        isDemo: true,
        shortName: `${sp.away.abbreviation} @ ${sp.home.abbreviation}`,
        name: `${sp.away.displayName} at ${sp.home.displayName}`,
        date: new Date().toISOString(),
        week: 'Live Simulation',
        conferences: Array.from(new Set([sp.away.conference, sp.home.conference])),
        isRanked: true,
        topRank: Math.min(sp.away.rank, sp.home.rank),
        status: {
          state: 'in',
          detail: `${last.clock} - 2nd Half`,
          shortDetail: `${last.clock} - 2nd`,
          clock: last.clock,
          period: 2,
          isHalftime: false,
          isFinal: false
        },
        away: { ...sp.away, score: aScore, linescores: [32, aScore - 32], timeouts: 2, winner: false },
        home: { ...sp.home, score: hScore, linescores: [31, hScore - 31], timeouts: 2, winner: false },
        situation: {
          down: 0, distance: 0, yardLine: null,
          downDistanceText: `${last.clock} · 2nd Half`,
          shortDownDistanceText: `${last.clock} 2nd`,
          possessionSide: last.teamSide,
          isRedZone: false,
          lastPlayText: last.text
        },
        broadcasts: [sp.broadcast],
        venue: { name: sp.venue, indoor: true },
        weather: null,
        odds: null
      };
      return { game: gameObj, plays };
    });

    return games;
  }

  async function getScoreboard({ mode = 'live', dates = null } = {}) {
    if (mode === 'demo') {
      const sim = buildDemoData();
      return {
        sport: id,
        sportType: 'basketball',
        mode: 'demo',
        week: `${name} Simulation`,
        date: dates || '',
        updatedAt: new Date().toISOString(),
        conferences: Array.from(new Set(sim.flatMap(s => s.game.conferences))).sort(),
        games: sim.map(s => s.game)
      };
    }

    const cacheKey = dates || 'today';
    const now = Date.now();
    const cached = scoreboardCache.get(cacheKey);
    if (cached && (now - cached.fetchedAt) < SCOREBOARD_TTL_MS) {
      return cached.data;
    }

    const meta = await ensureTeamAndConferenceMeta();
    const qs = new URLSearchParams();
    if (isCollege) {
      qs.set('groups', '50'); // All Division I games!
      qs.set('limit', '350');
    } else {
      qs.set('limit', '50');
    }
    if (dates) qs.set('dates', dates);

    try {
      const raw = await fetchJson(`${leagueBase}/scoreboard?${qs.toString()}`);
      const games = (raw.events || []).map(ev => normalizeEvent(ev, meta.teamConfMap));

      // Sort: Live first (Ranked on top), then Upcoming (Ranked first, then tipoff), then Final
      const stateOrder = { in: 0, pre: 1, post: 2 };
      games.sort((a, b) => {
        const sa = stateOrder[a.status.state] ?? 3;
        const sb = stateOrder[b.status.state] ?? 3;
        if (sa !== sb) return sa - sb;
        const ra = a.topRank ?? 99;
        const rb = b.topRank ?? 99;
        if (ra !== rb) return ra - rb;
        return new Date(a.date).getTime() - new Date(b.date).getTime();
      });

      const activeConfs = Array.from(new Set(games.flatMap(g => g.conferences || []))).sort();
      const dayLabel = raw.day?.date || dates || '';

      const result = {
        sport: id,
        sportType: 'basketball',
        mode: 'live',
        season: String(raw.season?.year || ''),
        week: dayLabel ? `${name} · ${dayLabel}` : name,
        date: dayLabel,
        updatedAt: new Date().toISOString(),
        conferences: activeConfs,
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
      const sim = buildDemoData();
      const hit = sim.find(s => s.game.id === eventId) || sim[0];
      const shots = hit.plays;
      return {
        mode: 'demo',
        sportType: 'basketball',
        updatedAt: new Date().toISOString(),
        game: hit.game,
        plays: shots,
        drives: {
          current: {
            id: 'all-plays',
            description: `${shots.length} recent plays`,
            teamAbbr: hit.game.home.abbreviation,
            result: '2ND HALF',
            plays: shots
          },
          previous: []
        },
        scoringPlays: shots.filter(p => p.scoringPlay).map(p => ({
          id: p.id,
          text: p.text,
          clock: p.clock,
          period: p.period,
          teamAbbr: p.teamSide === 'home' ? hit.game.home.abbreviation : hit.game.away.abbreviation,
          teamColor: p.teamSide === 'home' ? hit.game.home.color : hit.game.away.color,
          awayScore: p.awayScore,
          homeScore: p.homeScore
        })),
        winProbability: Array.from({ length: 10 }, (_, i) => {
          const hp = Math.max(0.15, Math.min(0.85, 0.5 + Math.sin(i * 0.8) * 0.18));
          return { playId: `wp-${i}`, homeWinPct: hp, awayWinPct: 1 - hp };
        }),
        teamStats: [
          { label: 'Field Goals', away: '24-52 (46%)', home: '25-54 (46%)' },
          { label: '3-Pointers', away: '8-21 (38%)', home: '9-23 (39%)' },
          { label: 'Free Throws', away: '11-14 (79%)', home: '9-12 (75%)' },
          { label: 'Rebounds', away: '31', home: '33' },
          { label: 'Assists', away: '15', home: '16' },
          { label: 'Turnovers', away: '9', home: '8' }
        ],
        leaders: []
      };
    }

    const now = Date.now();
    const cached = summaryCache.get(eventId);
    if (cached && (now - cached.fetchedAt) < SUMMARY_TTL_MS) {
      return cached.data;
    }

    const meta = await ensureTeamAndConferenceMeta();

    try {
      const [raw, sb] = await Promise.all([
        fetchJson(`${leagueBase}/summary?event=${encodeURIComponent(eventId)}`),
        getScoreboard({ mode: 'live', dates }).catch(() => null)
      ]);

      const comp = raw.header?.competitions?.[0] || {};
      const competitors = comp.competitors || [];
      const homeComp = competitors.find(c => c.homeAway === 'home') || competitors[0];
      const awayComp = competitors.find(c => c.homeAway === 'away') || competitors[1];

      const sbGame = sb?.games?.find(g => g.id === String(eventId));
      const home = sbGame ? { ...sbGame.home } : normalizeTeam(homeComp, meta.teamConfMap);
      const away = sbGame ? { ...sbGame.away } : normalizeTeam(awayComp, meta.teamConfMap);

      // Normalize basketball plays with court x/y shot coordinates
      const rawPlays = raw.plays || [];
      const plays = rawPlays.map((p, idx) => {
        const tid = String(p.team?.id || '');
        const side = tid === home.id ? 'home' : (tid === away.id ? 'away' : null);
        const cx = p.coordinate && Number.isFinite(Number(p.coordinate.x)) ? Number(p.coordinate.x) : null;
        const cy = p.coordinate && Number.isFinite(Number(p.coordinate.y)) ? Number(p.coordinate.y) : null;
        // Ignore non-shot dummy coordinates (e.g. negative sentinel or >= 200)
        const validCoord = p.shootingPlay && cx !== null && cy !== null && cx >= 0 && cx <= 50 && cy >= -3 && cy <= 47;

        let kind = 'other';
        if (p.shootingPlay) {
          if (p.scoringPlay) kind = Number(p.scoreValue) === 3 ? 'three_pt' : 'made_shot';
          else kind = 'missed_shot';
        } else if (/turnover/i.test(p.type?.text || p.text || '')) {
          kind = 'turnover';
        } else if (/foul/i.test(p.type?.text || '')) {
          kind = 'penalty';
        }

        return {
          id: String(p.id || `p-${idx}`),
          sequence: Number(p.sequenceNumber || idx + 1),
          text: (p.text || '').trim(),
          playKind: kind,
          typeText: p.scoringPlay ? `+${p.scoreValue || 2} PT` : (p.type?.text || ''),
          statYardage: p.scoringPlay ? Number(p.scoreValue || 0) : 0,
          scoringPlay: Boolean(p.scoringPlay),
          shootingPlay: Boolean(p.shootingPlay),
          scoreValue: Number(p.scoreValue || 0),
          period: Number(p.period?.number || 1),
          clock: p.clock?.displayValue || '',
          awayScore: Number(p.awayScore ?? 0),
          homeScore: Number(p.homeScore ?? 0),
          teamId: tid,
          teamSide: side,
          coordX: validCoord ? cx : null,
          coordY: validCoord ? cy : null,
          downDistanceText: p.scoringPlay ? `${away.abbreviation} ${p.awayScore} - ${home.abbreviation} ${p.homeScore}` : ''
        };
      });

      // Group plays by Period / Half so the Drive/Period selector works naturally for basketball!
      const periodsMap = new Map();
      for (const p of plays) {
        const key = p.period || 1;
        if (!periodsMap.has(key)) periodsMap.set(key, []);
        periodsMap.get(key).push(p);
      }

      const periodLabel = (num) => {
        if (isCollege && periodsPerGame === 2) {
          if (num === 1) return '1st Half';
          if (num === 2) return '2nd Half';
          return `OT${num > 3 ? num - 2 : ''}`;
        }
        if (num <= 4) return `${['1st', '2nd', '3rd', '4th'][num - 1]} Quarter`;
        return `OT${num > 5 ? num - 4 : ''}`;
      };

      const periodKeys = Array.from(periodsMap.keys()).sort((a, b) => a - b);
      const latestPeriodKey = periodKeys[periodKeys.length - 1];
      const buildPeriodBucket = (k) => {
        const list = periodsMap.get(k) || [];
        const shotsCount = list.filter(x => x.shootingPlay).length;
        return {
          id: `period-${k}`,
          description: `${list.length} plays · ${shotsCount} shots`,
          teamAbbr: periodLabel(k),
          result: `${periodLabel(k)}`,
          plays: list
        };
      };

      const currentDrive = latestPeriodKey !== undefined ? buildPeriodBucket(latestPeriodKey) : null;
      const previousDrives = periodKeys
        .filter(k => k !== latestPeriodKey)
        .reverse()
        .map(buildPeriodBucket);

      const latestPlay = plays[plays.length - 1];
      const st = comp.status || {};
      const stType = st.type || {};

      const game = sbGame ? { ...sbGame, away, home } : {
        id: String(eventId),
        sport: id,
        sportType: 'basketball',
        isDemo: false,
        shortName: `${away.abbreviation} @ ${home.abbreviation}`,
        name: `${away.displayName} at ${home.displayName}`,
        date: comp.date || '',
        week: name,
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
        situation: null,
        broadcasts: normalizeBroadcasts(raw.broadcasts || comp.broadcasts),
        venue: raw.gameInfo?.venue ? {
          name: raw.gameInfo.venue.fullName || '',
          city: raw.gameInfo.venue.address?.city || '',
          state: raw.gameInfo.venue.address?.state || '',
          indoor: true
        } : null,
        weather: null,
        odds: null
      };

      if (latestPlay) {
        game.situation = {
          ...(game.situation || {}),
          down: 0,
          distance: 0,
          yardLine: null,
          downDistanceText: game.status.state === 'in' ? (game.status.shortDetail || '') : (game.status.detail || ''),
          shortDownDistanceText: game.status.shortDetail || '',
          possessionSide: latestPlay.teamSide,
          isRedZone: false,
          lastPlayText: latestPlay.text
        };
      }

      const scoringPlays = plays.filter(p => p.scoringPlay).slice(-30).map(p => ({
        id: p.id,
        text: p.text,
        clock: p.clock,
        period: p.period,
        teamAbbr: p.teamSide === 'home' ? home.abbreviation : away.abbreviation,
        teamColor: p.teamSide === 'home' ? home.color : away.color,
        awayScore: p.awayScore,
        homeScore: p.homeScore
      }));

      const winProbability = (raw.winprobability || []).map(wp => ({
        playId: String(wp.playId || ''),
        homeWinPct: Number(wp.homeWinPercentage ?? 0.5),
        awayWinPct: 1 - Number(wp.homeWinPercentage ?? 0.5)
      }));

      // Normalize Basketball Team Stats
      const teamStats = normalizeBasketballStats(raw.boxscore, away.id, home.id);
      const leaders = normalizeBasketballLeaders(raw.leaders, away.id, home.id);

      const summary = {
        mode: 'live',
        sportType: 'basketball',
        updatedAt: new Date().toISOString(),
        game,
        plays,
        drives: { current: currentDrive, previous: previousDrives },
        scoringPlays,
        winProbability,
        teamStats,
        leaders
      };

      summaryCache.set(eventId, { data: summary, fetchedAt: now });
      return summary;
    } catch (err) {
      if (cached) return { ...cached.data, stale: true, error: err.message };
      throw err;
    }
  }

  function normalizeBasketballStats(boxscore, awayId, homeId) {
    const teams = boxscore?.teams || [];
    const awayBox = teams.find(t => String(t.team?.id) === awayId) || teams[0];
    const homeBox = teams.find(t => String(t.team?.id) === homeId) || teams[1];
    if (!awayBox || !homeBox) return [];

    const aMap = new Map((awayBox.statistics || []).map(s => [s.name, s.displayValue]));
    const hMap = new Map((homeBox.statistics || []).map(s => [s.name, s.displayValue]));

    const wanted = [
      ['fieldGoalsMade-fieldGoalsAttempted', 'Field Goals'],
      ['fieldGoalPct', 'FG %'],
      ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', '3-Pointers'],
      ['threePointFieldGoalPct', '3PT %'],
      ['freeThrowsMade-freeThrowsAttempted', 'Free Throws'],
      ['freeThrowPct', 'FT %'],
      ['totalRebounds', 'Total Rebounds'],
      ['offensiveRebounds', 'Off Rebounds'],
      ['assists', 'Assists'],
      ['steals', 'Steals'],
      ['blocks', 'Blocks'],
      ['turnovers', 'Turnovers']
    ];

    return wanted
      .filter(([k]) => aMap.has(k) || hMap.has(k))
      .map(([k, label]) => ({
        key: k,
        label,
        away: aMap.get(k) || '—',
        home: hMap.get(k) || '—'
      }));
  }

  function normalizeBasketballLeaders(leadersArr, awayId, homeId) {
    if (!Array.isArray(leadersArr)) return [];
    const awayEntry = leadersArr.find(l => String(l.team?.id) === awayId);
    const homeEntry = leadersArr.find(l => String(l.team?.id) === homeId);
    if (!awayEntry && !homeEntry) return [];

    const cats = [
      ['points', 'Points'],
      ['rebounds', 'Rebounds'],
      ['assists', 'Assists']
    ];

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

    return cats.map(([cat, label]) => ({
      category: label,
      away: extract(awayEntry, cat),
      home: extract(homeEntry, cat)
    })).filter(r => r.away || r.home);
  }

  async function getTeams() {
    const meta = await ensureTeamAndConferenceMeta();
    return {
      sport: id,
      conferences: meta.conferences,
      teams: meta.teams
    };
  }

  return {
    id,
    name,
    displayName,
    sportType: 'basketball',
    isCollege,
    supported: true,
    getScoreboard,
    getGameSummary,
    getTeams
  };
}

module.exports = {
  createBasketballAdapter
};
