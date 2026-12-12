/**
 * ESPN Public Soccer Adapter Factory
 * Powers MLS (mls -> soccer/usa.1) and Premier League (epl -> soccer/eng.1).
 * Features:
 *  - Live match scoreboards, match clock (e.g. 67', 45'+2, HT, FT), broadcasts, and full club directory
 *  - Key match events (goals, assists, yellow/red cards, penalties, substitutions) with minute marks
 *  - Formations, possession %, shots, shots on target, corners, fouls, and live ticking demo mode
 */

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const SCOREBOARD_TTL_MS = 5000;
const SUMMARY_TTL_MS = 4000;
const META_TTL_MS = 12 * 60 * 60 * 1000;
const SIM_STARTED_AT = Date.now();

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

function createSoccerAdapter({ id, leaguePath, name, displayName }) {
  const leagueBase = `${BASE}/${leaguePath}`;
  const scoreboardCache = new Map();
  const summaryCache = new Map();
  let teamMetaCache = { fetchedAt: 0, teams: [] };

  function normalizeCompetitor(comp) {
    const t = comp?.team || {};
    const overallRec = (comp?.records || []).find(r => r.type === 'total' || r.name === 'overall')?.summary || '';
    const stats = comp?.statistics || [];
    const findStat = key => stats.find(s => String(s.name || '').toLowerCase() === key)?.displayValue;
    return {
      id: String(t.id || ''),
      name: t.name || t.shortDisplayName || t.abbreviation || '',
      shortDisplayName: t.shortDisplayName || t.name || '',
      displayName: t.displayName || t.name || '',
      abbreviation: t.abbreviation || '',
      location: t.location || '',
      color: ensureHex(t.color, '#0ea5e9'),
      alternateColor: ensureHex(t.alternateColor, '#f8fafc'),
      logo: t.logo || t.logos?.[0]?.href || '',
      record: overallRec,
      form: comp?.form || '',
      score: Number(comp?.score ?? 0),
      linescores: [Number(comp?.score ?? 0)],
      possessionPct: Number(findStat('possessionpct') ?? 50),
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

    // Extract goal/card details from scoreboard details if available
    const keyEvents = (comp.details || []).map((d, idx) => ({
      id: `det-${idx}`,
      minute: d.clock?.displayValue || '',
      teamId: String(d.team?.id || ''),
      type: d.type?.text || (d.scoringPlay ? 'Goal' : d.yellowCard ? 'Yellow Card' : d.redCard ? 'Red Card' : 'Event'),
      scoringPlay: Boolean(d.scoringPlay),
      yellowCard: Boolean(d.yellowCard),
      redCard: Boolean(d.redCard),
      penaltyKick: Boolean(d.penaltyKick),
      ownGoal: Boolean(d.ownGoal),
      player: d.athletesInvolved?.[0]?.displayName || '',
      text: `${d.clock?.displayValue || ''} ${d.type?.text || ''} — ${d.athletesInvolved?.map(a => a.displayName).join(', ') || ''}`.trim()
    }));

    return {
      id: String(ev.id || ''),
      sport: id,
      sportType: 'soccer',
      isDemo: false,
      shortName: ev.shortName || '',
      name: ev.name || '',
      date: ev.date || '',
      status: {
        state: stType.state || 'pre',
        detail: stType.detail || stType.description || 'Scheduled',
        shortDetail: stType.shortDetail || stType.detail || 'Scheduled',
        clock: st.displayClock || "0'",
        period,
        isHalftime: stType.name === 'STATUS_HALFTIME',
        isFinal: Boolean(stType.completed) || stType.state === 'post'
      },
      away: normalizeCompetitor(awayComp),
      home: normalizeCompetitor(homeComp),
      situation: {
        downDistanceText: stType.detail || stType.shortDetail || '',
        shortDownDistanceText: stType.shortDetail || ''
      },
      keyEvents,
      broadcasts: normalizeBroadcasts(comp.broadcasts),
      venue: comp.venue?.fullName || ''
    };
  }

  function buildDemoGames() {
    const elapsedSec = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
    const minute = 58 + (Math.floor(elapsedSec / 5) % 32);
    const minStr = `${minute}'`;

    if (id === 'mls') {
      const events = [
        { id: 'mls-e1', minute: "18'", teamId: '20232', type: 'Goal', scoringPlay: true, player: 'Lionel Messi', text: "18' GOAL! Lionel Messi curls a left-footed free kick into the top corner (1-0 MIA)." },
        { id: 'mls-e2', minute: "34'", teamId: '18966', type: 'Yellow Card', yellowCard: true, player: 'Denis Bouanga', text: "34' Yellow Card — Denis Bouanga (LAFC) for a tactical foul." },
        { id: 'mls-e3', minute: "43'", teamId: '18966', type: 'Goal', scoringPlay: true, player: 'Denis Bouanga', text: "43' GOAL! Denis Bouanga blasts a counter-attack strike inside the far post (1-1)." },
        { id: 'mls-e4', minute: "61'", teamId: '20232', type: 'Goal', scoringPlay: true, player: 'Luis Suarez', text: "61' GOAL! Luis Suarez finishes a quick one-two in the box (2-1 MIA)." }
      ].filter(e => parseInt(e.minute, 10) <= minute);

      const homeScore = events.filter(e => e.scoringPlay && e.teamId === '20232').length;
      const awayScore = events.filter(e => e.scoringPlay && e.teamId === '18966').length;

      const g1 = {
        id: 'demo-mls-1',
        sport: 'mls',
        sportType: 'soccer',
        isDemo: true,
        shortName: 'LAFC @ MIA',
        name: 'LAFC at Inter Miami CF',
        date: new Date().toISOString(),
        status: { state: 'in', detail: minStr, shortDetail: minStr, clock: minStr, period: 2, isHalftime: false, isFinal: false },
        away: {
          id: '18966', name: 'LAFC', shortDisplayName: 'LAFC', displayName: 'LAFC',
          abbreviation: 'LAFC', location: 'Los Angeles', color: '#c39e6d', alternateColor: '#000000',
          logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/18966.png', record: '14-5-4',
          score: awayScore, linescores: [awayScore], possessionPct: 44, winner: false
        },
        home: {
          id: '20232', name: 'Inter Miami', shortDisplayName: 'Inter Miami', displayName: 'Inter Miami CF',
          abbreviation: 'MIA', location: 'Miami', color: '#f7b5cd', alternateColor: '#231f20',
          logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/20232.png', record: '16-3-4',
          score: homeScore, linescores: [homeScore], possessionPct: 56, winner: false
        },
        situation: { downDistanceText: `2nd Half · ${minStr} · MLS Matchday`, shortDownDistanceText: minStr },
        keyEvents: events,
        broadcasts: ['Apple TV', 'FS1'],
        venue: 'Chase Stadium',
        lastPlay: events[events.length - 1] || { text: 'Kickoff underway' }
      };

      const g2 = {
        id: 'demo-mls-2',
        sport: 'mls',
        sportType: 'soccer',
        isDemo: true,
        shortName: 'SEA @ POR',
        name: 'Seattle Sounders FC at Portland Timbers',
        date: new Date().toISOString(),
        status: { state: 'in', detail: "39'", shortDetail: "39'", clock: "39'", period: 1, isHalftime: false, isFinal: false },
        away: {
          id: '9726', name: 'Sounders', shortDisplayName: 'Sounders', displayName: 'Seattle Sounders FC',
          abbreviation: 'SEA', location: 'Seattle', color: '#5d9732', alternateColor: '#005595',
          logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/9726.png', record: '11-7-5',
          score: 1, linescores: [1], possessionPct: 51, winner: false
        },
        home: {
          id: '9723', name: 'Timbers', shortDisplayName: 'Timbers', displayName: 'Portland Timbers',
          abbreviation: 'POR', location: 'Portland', color: '#004812', alternateColor: '#d69a00',
          logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/9723.png', record: '10-8-5',
          score: 1, linescores: [1], possessionPct: 49, winner: false
        },
        situation: { downDistanceText: "1st Half · 39' · Cascadia Cup", shortDownDistanceText: "39'" },
        keyEvents: [
          { id: 'mls2-1', minute: "14'", teamId: '9726', type: 'Goal', scoringPlay: true, player: 'Jordan Morris', text: "14' GOAL! Jordan Morris heads home a far-post cross." },
          { id: 'mls2-2', minute: "29'", teamId: '9723', type: 'Goal', scoringPlay: true, player: 'Evander', text: "29' GOAL! Evander curls one from 22 yards out." }
        ],
        broadcasts: ['Apple TV'],
        venue: 'Providence Park',
        lastPlay: { text: "29' GOAL! Evander curls one from 22 yards out." }
      };

      return [g1, g2];
    }

    // Premier League (epl) demo
    const events = [
      { id: 'epl-e1', minute: "12'", teamId: '359', type: 'Goal', scoringPlay: true, player: 'Bukayo Saka', text: "12' GOAL! Bukayo Saka cuts inside and bends it into the far corner (1-0 ARS)." },
      { id: 'epl-e2', minute: "28'", teamId: '382', type: 'Goal', scoringPlay: true, player: 'Erling Haaland', text: "28' GOAL! Erling Haaland powers home a low cross from Kevin De Bruyne (1-1)." },
      { id: 'epl-e3', minute: "52'", teamId: '382', type: 'Yellow Card', yellowCard: true, player: 'Rodri', text: "52' Yellow Card — Rodri (MCI) for pulling back Martin Odegaard." },
      { id: 'epl-e4', minute: "64'", teamId: '359', type: 'Goal', scoringPlay: true, player: 'Martin Odegaard', text: "64' GOAL! Martin Odegaard drills a low volley from the edge of the box (2-1 ARS)." }
    ].filter(e => parseInt(e.minute, 10) <= minute);

    const awayScore = events.filter(e => e.scoringPlay && e.teamId === '359').length;
    const homeScore = events.filter(e => e.scoringPlay && e.teamId === '382').length;

    const g1 = {
      id: 'demo-epl-1',
      sport: 'epl',
      sportType: 'soccer',
      isDemo: true,
      shortName: 'ARS @ MCI',
      name: 'Arsenal at Manchester City',
      date: new Date().toISOString(),
      status: { state: 'in', detail: minStr, shortDetail: minStr, clock: minStr, period: 2, isHalftime: false, isFinal: false },
      away: {
        id: '359', name: 'Arsenal', shortDisplayName: 'Arsenal', displayName: 'Arsenal',
        abbreviation: 'ARS', location: 'London', color: '#ef0107', alternateColor: '#ffffff',
        logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png', record: '18-3-4',
        score: awayScore, linescores: [awayScore], possessionPct: 46, winner: false
      },
      home: {
        id: '382', name: 'Man City', shortDisplayName: 'Man City', displayName: 'Manchester City',
        abbreviation: 'MCI', location: 'Manchester', color: '#6cabdd', alternateColor: '#1c2c5b',
        logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/382.png', record: '17-4-4',
        score: homeScore, linescores: [homeScore], possessionPct: 54, winner: false
      },
      situation: { downDistanceText: `2nd Half · ${minStr} · Premier League`, shortDownDistanceText: minStr },
      keyEvents: events,
      broadcasts: ['NBC', 'Peacock'],
      venue: 'Etihad Stadium',
      lastPlay: events[events.length - 1] || { text: 'Kickoff underway' }
    };

    const g2 = {
      id: 'demo-epl-2',
      sport: 'epl',
      sportType: 'soccer',
      isDemo: true,
      shortName: 'LIV @ CHE',
      name: 'Liverpool at Chelsea',
      date: new Date().toISOString(),
      status: { state: 'in', detail: "45'+2", shortDetail: "45'+2", clock: "45'+2", period: 1, isHalftime: false, isFinal: false },
      away: {
        id: '364', name: 'Liverpool', shortDisplayName: 'Liverpool', displayName: 'Liverpool',
        abbreviation: 'LIV', location: 'Liverpool', color: '#c8102e', alternateColor: '#ffffff',
        logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/364.png', record: '19-2-4',
        score: 2, linescores: [2], possessionPct: 52, winner: false
      },
      home: {
        id: '363', name: 'Chelsea', shortDisplayName: 'Chelsea', displayName: 'Chelsea',
        abbreviation: 'CHE', location: 'London', color: '#034694', alternateColor: '#ffffff',
        logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/363.png', record: '14-6-5',
        score: 1, linescores: [1], possessionPct: 48, winner: false
      },
      situation: { downDistanceText: "1st Half Stoppage Time · 45'+2", shortDownDistanceText: "45'+2" },
      keyEvents: [
        { id: 'epl2-1', minute: "19'", teamId: '364', type: 'Goal', scoringPlay: true, player: 'Mohamed Salah', text: "19' GOAL! Mohamed Salah clinical finish into the bottom left corner." },
        { id: 'epl2-2', minute: "33'", teamId: '363', type: 'Goal', scoringPlay: true, player: 'Cole Palmer', text: "33' GOAL! Cole Palmer calmly converts from the penalty spot." }
      ],
      broadcasts: ['USA', 'Peacock'],
      venue: 'Stamford Bridge',
      lastPlay: { text: "33' GOAL! Cole Palmer calmly converts from the penalty spot." }
    };

    return [g1, g2];
  }

  async function getTeams() {
    const now = Date.now();
    if (teamMetaCache.teams.length && (now - teamMetaCache.fetchedAt) < META_TTL_MS) {
      return { sport: id, teams: teamMetaCache.teams, conferences: [] };
    }
    const raw = await fetchJson(`${leagueBase}/teams?limit=50`);
    const list = raw?.sports?.[0]?.leagues?.[0]?.teams || [];
    const teams = list.map(entry => {
      const t = entry.team || entry;
      return {
        id: String(t.id || ''),
        displayName: t.displayName || t.name || '',
        shortDisplayName: t.shortDisplayName || t.name || '',
        abbreviation: t.abbreviation || '',
        location: t.location || '',
        color: ensureHex(t.color, '#0ea5e9'),
        logo: t.logos?.[0]?.href || '',
        conference: ''
      };
    }).sort((a, b) => a.displayName.localeCompare(b.displayName));
    teamMetaCache = { fetchedAt: now, teams };
    return { sport: id, teams, conferences: [] };
  }

  async function getScoreboard({ mode = 'live', dates = null } = {}) {
    if (mode === 'demo') {
      return {
        sport: id,
        sportType: 'soccer',
        mode: 'demo',
        label: `${name} SIMULATION`,
        date: new Date().toISOString().slice(0, 10),
        games: buildDemoGames()
      };
    }

    const cacheKey = dates || 'today';
    const cached = scoreboardCache.get(cacheKey);
    if (cached && (Date.now() - cached.fetchedAt) < SCOREBOARD_TTL_MS) {
      return cached.data;
    }

    const url = dates ? `${leagueBase}/scoreboard?dates=${encodeURIComponent(dates)}` : `${leagueBase}/scoreboard`;
    const raw = await fetchJson(url);
    const games = (raw?.events || []).map(normalizeEvent);
    const data = {
      sport: id,
      sportType: 'soccer',
      mode: 'live',
      label: name,
      date: raw?.day?.date || new Date().toISOString().slice(0, 10),
      games
    };
    scoreboardCache.set(cacheKey, { data, fetchedAt: Date.now() });
    return data;
  }

  async function getGameSummary(eventId, { mode = 'live' } = {}) {
    if (mode === 'demo' || String(eventId).startsWith(`demo-${id}`)) {
      const games = buildDemoGames();
      const g = games.find(x => x.id === eventId) || games[0];
      const plays = (g.keyEvents || []).map(e => ({
        id: e.id,
        clock: e.minute,
        teamId: e.teamId,
        type: e.type,
        scoringPlay: Boolean(e.scoringPlay),
        text: e.text
      }));
      return {
        sport: id,
        sportType: 'soccer',
        mode: 'demo',
        game: g,
        drives: [{ id: 'match-events', description: 'Match Key Events', teamId: g.home.id, plays }],
        teamStats: [
          { label: 'Possession', away: `${g.away.possessionPct}%`, home: `${g.home.possessionPct}%` },
          { label: 'Shots', away: '11', home: '14' },
          { label: 'Shots on Target', away: '5', home: '6' },
          { label: 'Corners', away: '4', home: '7' },
          { label: 'Fouls', away: '9', home: '8' }
        ],
        leaders: [],
        winProbability: [],
        lastPlay: g.lastPlay
      };
    }

    const cached = summaryCache.get(eventId);
    if (cached && (Date.now() - cached.fetchedAt) < SUMMARY_TTL_MS) {
      return cached.data;
    }

    const raw = await fetchJson(`${leagueBase}/summary?event=${encodeURIComponent(eventId)}`);
    const headerComp = raw?.header?.competitions?.[0];
    const game = headerComp ? normalizeEvent({
      id: raw.header.id || eventId,
      shortName: headerComp.shortName || '',
      name: headerComp.name || '',
      date: headerComp.date || '',
      competitions: raw.header.competitions
    }) : {
      id: String(eventId), sport: id, sportType: 'soccer',
      status: { state: 'pre', detail: 'Scheduled', shortDetail: 'Scheduled' },
      away: { id: '', abbreviation: 'AWY', score: 0, possessionPct: 50 },
      home: { id: '', abbreviation: 'HOM', score: 0, possessionPct: 50 },
      keyEvents: [], broadcasts: []
    };

    if (raw?.gameInfo?.venue?.fullName) game.venue = raw.gameInfo.venue.fullName;

    // Merge keyEvents from summary if present
    if (Array.isArray(raw?.keyEvents) && raw.keyEvents.length) {
      game.keyEvents = raw.keyEvents.map((ke, idx) => ({
        id: String(ke.id || `ke-${idx}`),
        minute: ke.clock?.displayValue || '',
        teamId: String(ke.team?.id || ''),
        type: ke.type?.text || 'Event',
        scoringPlay: Boolean(ke.scoringPlay) || /goal/i.test(ke.type?.text || ''),
        yellowCard: /yellow/i.test(ke.type?.text || ''),
        redCard: /red/i.test(ke.type?.text || ''),
        player: ke.participants?.[0]?.athlete?.displayName || '',
        text: ke.text || ke.shortText || ke.type?.text || ''
      }));
    }

    // Extract possession & boxscore team stats
    const boxTeams = raw?.boxscore?.teams || [];
    const awayBox = boxTeams.find(t => String(t.team?.id) === game.away.id) || boxTeams[0];
    const homeBox = boxTeams.find(t => String(t.team?.id) === game.home.id) || boxTeams[1];
    const teamStats = [];
    if (awayBox?.statistics && homeBox?.statistics) {
      const homeMap = new Map(homeBox.statistics.map(s => [s.name, s.displayValue]));
      for (const st of awayBox.statistics) {
        if (st.name === 'possessionPct') {
          game.away.possessionPct = Number(st.displayValue) || 50;
          game.home.possessionPct = Number(homeMap.get(st.name)) || (100 - game.away.possessionPct);
        }
        if (homeMap.has(st.name)) {
          teamStats.push({
            label: st.label || st.name,
            away: st.displayValue ?? '0',
            home: homeMap.get(st.name) ?? '0'
          });
        }
      }
    }

    // Extract formations if available
    if (Array.isArray(raw?.rosters)) {
      for (const r of raw.rosters) {
        if (String(r.team?.id) === game.away.id && r.formation) game.away.formation = r.formation;
        if (String(r.team?.id) === game.home.id && r.formation) game.home.formation = r.formation;
      }
    }

    const plays = (game.keyEvents || []).map(e => ({
      id: e.id,
      clock: e.minute,
      teamId: e.teamId,
      type: e.type,
      scoringPlay: Boolean(e.scoringPlay),
      text: e.text
    }));
    const lastPlay = plays.length ? plays[plays.length - 1] : null;
    game.lastPlay = lastPlay;

    const data = {
      sport: id,
      sportType: 'soccer',
      mode: 'live',
      game,
      drives: plays.length ? [{ id: 'match-events', description: 'Match Key Events', teamId: game.home.id, plays }] : [],
      teamStats,
      leaders: [],
      winProbability: [],
      lastPlay
    };
    summaryCache.set(eventId, { data, fetchedAt: Date.now() });
    return data;
  }

  return {
    id,
    name,
    displayName,
    sportType: 'soccer',
    getScoreboard,
    getGameSummary,
    getTeams
  };
}

module.exports = { createSoccerAdapter };
