/**
 * Live Ticking NCAA Men's Basketball Simulation ("SIM" mode)
 * Advances every 7 seconds with realistic shot coordinates, 3-pointers, dunks,
 * fouls, turnovers, Crunch Time drama, and win probability curves.
 */

const SIM_START_MS = Date.now();
const TICK_INTERVAL_MS = 7000;

const SIM_PLAYS = [
  { side: 'away', kind: 'three_pt', scoring: true, pts: 3, period: 2, clock: '4:42', x: 10, y: 20, text: 'C. Flagg makes 24-foot three point jumper (T. Proctor assists)' },
  { side: 'home', kind: 'two_pt', scoring: true, pts: 2, period: 2, clock: '4:18', x: 23, y: 4, text: 'H. Dickinson makes 5-foot hook shot in the paint' },
  { side: 'away', kind: 'miss', scoring: false, pts: 3, period: 2, clock: '3:55', x: 46, y: 8, text: 'K. Knueppel misses 23-foot corner three point jumper' },
  { side: 'home', kind: 'rebound', scoring: false, pts: 0, period: 2, clock: '3:52', x: null, y: null, text: 'K. Adams Jr. defensive rebound' },
  { side: 'home', kind: 'dunk', scoring: true, pts: 2, period: 2, clock: '3:31', x: 25, y: 1, text: 'K. Adams Jr. makes alley-oop dunk (D. Harris Jr. assists)' },
  { side: 'away', kind: 'two_pt', scoring: true, pts: 2, period: 2, clock: '3:04', x: 29, y: 9, text: 'T. Proctor makes 10-foot floating jump shot' },
  { side: 'home', kind: 'turnover', scoring: false, pts: 0, period: 2, clock: '2:45', x: null, y: null, text: 'D. Harris Jr. bad pass turnover (C. Flagg steals)' },
  { side: 'away', kind: 'dunk', scoring: true, pts: 2, period: 2, clock: '2:38', x: 26, y: 1, text: 'C. Flagg makes fast-break transition dunk!' },
  { side: 'home', kind: 'three_pt', scoring: true, pts: 3, period: 2, clock: '2:11', x: 35, y: 23, text: 'Z. Mayo makes 25-foot step-back three point jumper!' },
  { side: 'away', kind: 'foul', scoring: false, pts: 0, period: 2, clock: '1:54', x: null, y: null, text: 'Shooting foul on K. Adams Jr. (Team Foul 7 — Bonus)' },
  { side: 'away', kind: 'free_throw', scoring: true, pts: 1, period: 2, clock: '1:54', x: 25, y: 0, text: 'C. Flagg makes free throw 1 of 2' },
  { side: 'away', kind: 'free_throw', scoring: true, pts: 1, period: 2, clock: '1:54', x: 25, y: 0, text: 'C. Flagg makes free throw 2 of 2' },
  { side: 'home', kind: 'miss', scoring: false, pts: 2, period: 2, clock: '1:28', x: 18, y: 12, text: 'H. Dickinson misses 14-foot turnaround jumper' },
  { side: 'away', kind: 'three_pt', scoring: true, pts: 3, period: 2, clock: '0:58', x: 14, y: 22, text: 'K. Knueppel drains clutch 24-foot wing three pointer!' },
  { side: 'home', kind: 'three_pt', scoring: true, pts: 3, period: 2, clock: '0:36', x: 47, y: 4, text: 'Z. Mayo answers with a deep corner three! Tie ballgame!' },
  { side: 'away', kind: 'two_pt', scoring: true, pts: 2, period: 2, clock: '0:12', x: 27, y: 6, text: 'C. Flagg hits go-ahead 7-foot fadeaway jumper!' }
];

function buildSimulatedMatchup(tick) {
  const step = Math.max(4, (tick % SIM_PLAYS.length) + 1);
  let awayScore = 59;
  let homeScore = 60;

  // Baseline 1st half + early 2nd half shots so the court already has a rich shot chart
  const baseShots = [
    { id: 'nc-base-1', side: 'away', kind: 'three_pt', scoring: true, pts: 3, period: 1, clock: '16:40', x: 8, y: 15, text: 'T. Proctor makes 23-foot three point jumper', awayScore: 10, homeScore: 8 },
    { id: 'nc-base-2', side: 'away', kind: 'miss', scoring: false, pts: 2, period: 1, clock: '14:12', x: 33, y: 11, text: 'C. Flagg misses 13-foot jumper', awayScore: 14, homeScore: 15 },
    { id: 'nc-base-3', side: 'away', kind: 'two_pt', scoring: true, pts: 2, period: 1, clock: '11:05', x: 24, y: 2, text: 'K. Maluach makes tip-in layup', awayScore: 22, homeScore: 21 },
    { id: 'nc-base-4', side: 'away', kind: 'three_pt', scoring: true, pts: 3, period: 1, clock: '6:18', x: 40, y: 20, text: 'K. Knueppel makes 24-foot three point jumper', awayScore: 31, homeScore: 30 },
    { id: 'nc-base-5', side: 'away', kind: 'miss', scoring: false, pts: 3, period: 2, clock: '13:20', x: 22, y: 26, text: 'T. Proctor misses 26-foot three point jumper', awayScore: 46, homeScore: 48 },
    { id: 'nc-base-6', side: 'away', kind: 'two_pt', scoring: true, pts: 2, period: 2, clock: '9:10', x: 20, y: 6, text: 'C. Flagg makes driving layup', awayScore: 55, homeScore: 54 },
    { id: 'nc-base-7', side: 'home', kind: 'two_pt', scoring: true, pts: 2, period: 1, clock: '17:20', x: 26, y: 3, text: 'H. Dickinson makes layup', awayScore: 6, homeScore: 8 },
    { id: 'nc-base-8', side: 'home', kind: 'three_pt', scoring: true, pts: 3, period: 1, clock: '12:45', x: 45, y: 14, text: 'Z. Mayo makes 24-foot three point jumper', awayScore: 18, homeScore: 21 },
    { id: 'nc-base-9', side: 'home', kind: 'miss', scoring: false, pts: 3, period: 1, clock: '8:30', x: 11, y: 21, text: 'R. Griffen misses 25-foot three point jumper', awayScore: 27, homeScore: 27 },
    { id: 'nc-base-10', side: 'home', kind: 'dunk', scoring: true, pts: 2, period: 2, clock: '15:02', x: 25, y: 1, text: 'K. Adams Jr. makes two-handed dunk', awayScore: 44, homeScore: 46 },
    { id: 'nc-base-11', side: 'home', kind: 'miss', scoring: false, pts: 2, period: 2, clock: '10:44', x: 31, y: 14, text: 'D. Harris Jr. misses 15-foot pullup jumper', awayScore: 51, homeScore: 54 },
    { id: 'nc-base-12', side: 'home', kind: 'three_pt', scoring: true, pts: 3, period: 2, clock: '6:50', x: 16, y: 23, text: 'Z. Mayo makes 25-foot three point jumper', awayScore: 59, homeScore: 60 }
  ];

  const plays = baseShots.map((s, idx) => ({
    id: s.id,
    sequence: idx + 1,
    text: s.text,
    playKind: s.kind,
    typeText: s.kind === 'three_pt' ? '3PT Jump Shot' : s.kind === 'dunk' ? 'Dunk' : s.kind === 'miss' ? 'Missed Shot' : 'Jump Shot',
    shootingPlay: true,
    scoringPlay: s.scoring,
    scoreValue: s.pts,
    period: s.period,
    clock: s.clock,
    awayScore: s.awayScore,
    homeScore: s.homeScore,
    teamId: s.side === 'away' ? '150' : '2305',
    teamSide: s.side,
    teamAbbr: s.side === 'away' ? 'DUKE' : 'KU',
    teamColor: s.side === 'away' ? '#003087' : '#0051ba',
    coordinate: { x: s.x, y: s.y }
  }));

  const wp = [
    { homeWinPct: 0.52, awayWinPct: 0.48, playId: 'nc-base-1' },
    { homeWinPct: 0.56, awayWinPct: 0.44, playId: 'nc-base-4' },
    { homeWinPct: 0.49, awayWinPct: 0.51, playId: 'nc-base-6' },
    { homeWinPct: 0.58, awayWinPct: 0.42, playId: 'nc-base-10' },
    { homeWinPct: 0.55, awayWinPct: 0.45, playId: 'nc-base-12' }
  ];

  for (let i = 0; i < step; i++) {
    const p = SIM_PLAYS[i];
    if (p.scoring) {
      if (p.side === 'away') awayScore += p.pts;
      else homeScore += p.pts;
    }
    const id = `sim-nc-p-${i + 1}`;
    const isShot = ['three_pt', 'two_pt', 'dunk', 'free_throw', 'miss'].includes(p.kind);
    plays.push({
      id,
      sequence: plays.length + 1,
      text: p.text,
      playKind: p.kind,
      typeText: p.kind === 'three_pt' ? '3PT Made' : p.kind === 'dunk' ? 'Dunk' : p.kind === 'two_pt' ? '2PT Made' : p.kind === 'free_throw' ? 'Free Throw' : p.kind === 'miss' ? 'Missed Shot' : p.kind.toUpperCase(),
      shootingPlay: isShot,
      scoringPlay: p.scoring,
      scoreValue: p.pts,
      period: p.period,
      clock: p.clock,
      awayScore,
      homeScore,
      teamId: p.side === 'away' ? '150' : '2305',
      teamSide: p.side,
      teamAbbr: p.side === 'away' ? 'DUKE' : 'KU',
      teamColor: p.side === 'away' ? '#003087' : '#0051ba',
      coordinate: p.x !== null && p.y !== null ? { x: p.x, y: p.y } : null
    });

    const diff = homeScore - awayScore;
    const hPct = Math.max(0.08, Math.min(0.92, 0.5 + diff * 0.065));
    wp.push({ homeWinPct: Number(hPct.toFixed(3)), awayWinPct: Number((1 - hPct).toFixed(3)), playId: id });
  }

  const latest = plays[plays.length - 1];
  const diff = Math.abs(homeScore - awayScore);
  const leadText = homeScore === awayScore
    ? 'Tie Game'
    : (homeScore > awayScore ? `KU leads by ${diff}` : `DUKE leads by ${diff}`);

  const awayH1 = 36;
  const homeH1 = 35;

  const game = {
    id: 'sim-ncaab-1',
    sport: 'ncaab',
    sportType: 'basketball',
    name: 'Duke Blue Devils at Kansas Jayhawks',
    shortName: 'DUKE @ KU',
    date: new Date().toISOString(),
    status: {
      state: 'in',
      period: latest.period,
      clock: latest.clock,
      detail: `${latest.clock} - 2nd Half`,
      shortDetail: `${latest.clock} - 2nd`,
      periodLabel: '2ND',
      isHalftime: false,
      isFinal: false
    },
    away: {
      id: '150',
      name: 'Blue Devils',
      shortDisplayName: 'Duke',
      displayName: 'Duke Blue Devils',
      abbreviation: 'DUKE',
      location: 'Duke',
      color: '#003087',
      alternateColor: '#f8fafc',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/150.png',
      score: awayScore,
      record: '9-1',
      rank: 2,
      linescores: [awayH1, awayScore - awayH1],
      timeouts: 2,
      winner: false
    },
    home: {
      id: '2305',
      name: 'Jayhawks',
      shortDisplayName: 'Kansas',
      displayName: 'Kansas Jayhawks',
      abbreviation: 'KU',
      location: 'Kansas',
      color: '#0051ba',
      alternateColor: '#e8000d',
      logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2305.png',
      score: homeScore,
      record: '10-0',
      rank: 1,
      linescores: [homeH1, homeScore - homeH1],
      timeouts: 2,
      winner: false
    },
    situation: {
      possessionTeamId: latest.teamId,
      possessionSide: latest.teamSide,
      isCrunchTime: true,
      isRedZone: true, // Highlights in Multi-Game Wall as Crunch Time
      downDistanceText: `CRUNCH TIME · ${leadText}`,
      shortDownDistanceText: leadText,
      lastPlayText: latest.text,
      awayTimeouts: 2,
      homeTimeouts: 2
    },
    broadcasts: ['ESPN'],
    venue: { name: 'Allen Fieldhouse', city: 'Lawrence', state: 'KS', indoor: true },
    odds: { details: 'KU -1.5', overUnder: 148.5 }
  };

  return { game, plays, wp };
}

function getDemoScoreboard() {
  const tick = Math.floor((Date.now() - SIM_START_MS) / TICK_INTERVAL_MS);
  const featured = buildSimulatedMatchup(tick);

  const games = [
    featured.game,
    {
      id: 'sim-ncaab-2',
      sport: 'ncaab',
      sportType: 'basketball',
      name: 'Alabama Crimson Tide at Houston Cougars',
      shortName: 'ALA @ HOU',
      date: new Date().toISOString(),
      status: { state: 'in', period: 2, clock: '3:14', detail: '3:14 - 2nd Half', shortDetail: '3:14 - 2nd', periodLabel: '2ND', isHalftime: false, isFinal: false },
      away: { id: '333', name: 'Crimson Tide', shortDisplayName: 'Alabama', displayName: 'Alabama Crimson Tide', abbreviation: 'ALA', location: 'Alabama', color: '#9e1b32', alternateColor: '#ffffff', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/333.png', score: 66 + (tick % 4) * 2, record: '7-2', rank: 8, linescores: [33, 33 + (tick % 4) * 2], timeouts: 2, winner: false },
      home: { id: '248', name: 'Cougars', shortDisplayName: 'Houston', displayName: 'Houston Cougars', abbreviation: 'HOU', location: 'Houston', color: '#c8102e', alternateColor: '#ffffff', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/248.png', score: 68 + (tick % 3) * 2, record: '10-0', rank: 3, linescores: [35, 33 + (tick % 3) * 2], timeouts: 3, winner: false },
      situation: { possessionSide: tick % 2 === 0 ? 'home' : 'away', isCrunchTime: true, isRedZone: true, downDistanceText: 'CRUNCH TIME · 1-possession game', shortDownDistanceText: 'Crunch Time', lastPlayText: 'L. Cryer hits step-back jumper from the elbow.', awayTimeouts: 2, homeTimeouts: 3 },
      broadcasts: ['CBS'],
      venue: { name: 'Fertitta Center', city: 'Houston', state: 'TX', indoor: true },
      odds: { details: 'HOU -4.5', overUnder: 144.5 }
    },
    {
      id: 'sim-ncaab-3',
      sport: 'ncaab',
      sportType: 'basketball',
      name: 'Purdue Boilermakers at UConn Huskies',
      shortName: 'PUR @ CONN',
      date: new Date().toISOString(),
      status: { state: 'in', period: 1, clock: '6:40', detail: '6:40 - 1st Half', shortDetail: '6:40 - 1st', periodLabel: '1ST', isHalftime: false, isFinal: false },
      away: { id: '2509', name: 'Boilermakers', shortDisplayName: 'Purdue', displayName: 'Purdue Boilermakers', abbreviation: 'PUR', location: 'Purdue', color: '#cfb991', alternateColor: '#000000', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2509.png', score: 29, record: '8-2', rank: 9, linescores: [29, 0], timeouts: 3, winner: false },
      home: { id: '41', name: 'Huskies', shortDisplayName: 'UConn', displayName: 'UConn Huskies', abbreviation: 'CONN', location: 'UConn', color: '#0c2340', alternateColor: '#ffffff', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/41.png', score: 34, record: '9-1', rank: 4, linescores: [34, 0], timeouts: 3, winner: false },
      situation: { possessionSide: 'away', isCrunchTime: false, isRedZone: false, downDistanceText: '1st Half · CONN leads by 5', shortDownDistanceText: 'CONN +5', lastPlayText: 'A. Karaban drains wing 3-pointer off screen.', awayTimeouts: 3, homeTimeouts: 3 },
      broadcasts: ['FOX'],
      venue: { name: 'Gampel Pavilion', city: 'Storrs', state: 'CT', indoor: true },
      odds: { details: 'CONN -3.5', overUnder: 149.0 }
    },
    {
      id: 'sim-ncaab-4',
      sport: 'ncaab',
      sportType: 'basketball',
      name: 'Gonzaga Bulldogs at Arizona Wildcats',
      shortName: 'GONZ @ ARIZ',
      date: new Date().toISOString(),
      status: { state: 'in', period: 2, clock: '11:05', detail: '11:05 - 2nd Half', shortDetail: '11:05 - 2nd', periodLabel: '2ND', isHalftime: false, isFinal: false },
      away: { id: '2250', name: 'Bulldogs', shortDisplayName: 'Gonzaga', displayName: 'Gonzaga Bulldogs', abbreviation: 'GONZ', location: 'Gonzaga', color: '#041e42', alternateColor: '#c8102e', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2250.png', score: 54, record: '8-1', rank: 6, linescores: [38, 16], timeouts: 3, winner: false },
      home: { id: '12', name: 'Wildcats', shortDisplayName: 'Arizona', displayName: 'Arizona Wildcats', abbreviation: 'ARIZ', location: 'Arizona', color: '#cc0033', alternateColor: '#003366', logo: 'https://a.espncdn.com/i/teamlogos/ncaa/500/12.png', score: 51, record: '7-2', rank: 11, linescores: [36, 15], timeouts: 3, winner: false },
      situation: { possessionSide: 'home', isCrunchTime: false, isRedZone: false, downDistanceText: '2nd Half · GONZ leads by 3', shortDownDistanceText: 'GONZ +3', lastPlayText: 'R. Nembhard drives baseline for reverse layup.', awayTimeouts: 3, homeTimeouts: 3 },
      broadcasts: ['FS1'],
      venue: { name: 'McKale Center', city: 'Tucson', state: 'AZ', indoor: true },
      odds: { details: 'ARIZ -1.5', overUnder: 158.5 }
    }
  ];

  return {
    sport: 'ncaab',
    sportType: 'basketball',
    mode: 'demo',
    season: '2026-27',
    week: 'Top 25 Sim',
    updatedAt: new Date().toISOString(),
    games
  };
}

function getDemoSummary(eventId) {
  const tick = Math.floor((Date.now() - SIM_START_MS) / TICK_INTERVAL_MS);
  const sb = getDemoScoreboard();
  const base = buildSimulatedMatchup(tick);

  const selectedGame = sb.games.find(g => g.id === eventId) || base.game;
  const plays = base.plays.map(p => ({
    ...p,
    teamAbbr: p.teamSide === 'away' ? selectedGame.away.abbreviation : selectedGame.home.abbreviation,
    teamColor: p.teamSide === 'away' ? selectedGame.away.color : selectedGame.home.color
  }));

  const shots = plays.filter(p => p.shootingPlay && p.coordinate);
  const scoringPlays = plays.filter(p => p.scoringPlay).slice(-14);

  return {
    sport: 'ncaab',
    sportType: 'basketball',
    mode: 'demo',
    updatedAt: new Date().toISOString(),
    game: selectedGame,
    plays,
    shots,
    drives: { current: null, previous: [] },
    scoringPlays,
    winProbability: base.wp,
    teamStats: [
      { key: 'fg', label: 'Field Goals', away: '25-51 (49%)', home: '26-54 (48%)' },
      { key: 'threePt', label: '3-Pointers', away: '9-22 (41%)', home: '7-19 (37%)' },
      { key: 'ft', label: 'Free Throws', away: '12-14 (86%)', home: '11-15 (73%)' },
      { key: 'reb', label: 'Rebounds', away: '31', home: '34' },
      { key: 'ast', label: 'Assists', away: '16', home: '18' },
      { key: 'tov', label: 'Turnovers', away: '8', home: '10' },
      { key: 'paint', label: 'Points in Paint', away: '28', home: '34' },
      { key: 'fastBreak', label: 'Fast Break Pts', away: '11', home: '9' },
      { key: 'fouls', label: 'Fouls', away: '14', home: '15' }
    ],
    leaders: [
      {
        category: 'Points',
        away: { name: 'C. Flagg', stats: '24 PTS, 8 REB, 4 AST', headshot: '' },
        home: { name: 'H. Dickinson', stats: '21 PTS, 11 REB, 2 BLK', headshot: '' }
      },
      {
        category: 'Rebounds',
        away: { name: 'K. Maluach', stats: '10 REB, 3 BLK', headshot: '' },
        home: { name: 'H. Dickinson', stats: '11 REB, 4 OREB', headshot: '' }
      },
      {
        category: 'Assists',
        away: { name: 'T. Proctor', stats: '7 AST, 1 TOV', headshot: '' },
        home: { name: 'D. Harris Jr.', stats: '9 AST, 2 STL', headshot: '' }
      }
    ]
  };
}

module.exports = {
  getDemoScoreboard,
  getDemoSummary
};
