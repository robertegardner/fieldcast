/**
 * Live NFL Demo / Simulation Engine
 * Advances realistic plays over time so users can test Gamecast, RedZone Wall,
 * TV Mode, and Audio/Video Sync Delay even when no NFL games are currently live.
 */

const SIM_STARTED_AT = Date.now();

const TEAMS = {
  KC: {
    id: '12',
    name: 'Chiefs',
    shortDisplayName: 'Chiefs',
    displayName: 'Kansas City Chiefs',
    abbreviation: 'KC',
    location: 'Kansas City',
    color: '#e31837',
    alternateColor: '#ffb612',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/kc.png',
    record: '11-2'
  },
  BUF: {
    id: '2',
    name: 'Bills',
    shortDisplayName: 'Bills',
    displayName: 'Buffalo Bills',
    abbreviation: 'BUF',
    location: 'Buffalo',
    color: '#00338d',
    alternateColor: '#c60c30',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/buf.png',
    record: '10-3'
  },
  SF: {
    id: '25',
    name: '49ers',
    shortDisplayName: '49ers',
    displayName: 'San Francisco 49ers',
    abbreviation: 'SF',
    location: 'San Francisco',
    color: '#aa0000',
    alternateColor: '#b3995d',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/sf.png',
    record: '9-4'
  },
  DET: {
    id: '8',
    name: 'Lions',
    shortDisplayName: 'Lions',
    displayName: 'Detroit Lions',
    abbreviation: 'DET',
    location: 'Detroit',
    color: '#0076b6',
    alternateColor: '#b0b7bc',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/det.png',
    record: '11-2'
  },
  BAL: {
    id: '33',
    name: 'Ravens',
    shortDisplayName: 'Ravens',
    displayName: 'Baltimore Ravens',
    abbreviation: 'BAL',
    location: 'Baltimore',
    color: '#241773',
    alternateColor: '#9e7c0c',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/bal.png',
    record: '9-4'
  },
  CIN: {
    id: '4',
    name: 'Bengals',
    shortDisplayName: 'Bengals',
    displayName: 'Cincinnati Bengals',
    abbreviation: 'CIN',
    location: 'Cincinnati',
    color: '#fb4f14',
    alternateColor: '#000000',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/cin.png',
    record: '8-5'
  },
  PHI: {
    id: '21',
    name: 'Eagles',
    shortDisplayName: 'Eagles',
    displayName: 'Philadelphia Eagles',
    abbreviation: 'PHI',
    location: 'Philadelphia',
    color: '#004c54',
    alternateColor: '#a5acaf',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/phi.png',
    record: '10-3'
  },
  DAL: {
    id: '6',
    name: 'Cowboys',
    shortDisplayName: 'Cowboys',
    displayName: 'Dallas Cowboys',
    abbreviation: 'DAL',
    location: 'Dallas',
    color: '#002244',
    alternateColor: '#869397',
    logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/dal.png',
    record: '7-6'
  }
};

// Coordinate convention matches ESPN: 0 = Home goal line (LEFT), 100 = Away goal line (RIGHT)
// Home drives LEFT -> RIGHT (0 -> 100). Away drives RIGHT -> LEFT (100 -> 0).
const SCRIPTED_GAMES = [
  {
    id: 'sim-kc-buf',
    awayKey: 'KC',
    homeKey: 'BUF',
    broadcasts: ['CBS'],
    venue: { name: 'Highmark Stadium', city: 'Orchard Park', state: 'NY', indoor: false },
    weather: { displayValue: '29°F · Heavy Snow Squall', temperature: 29 },
    odds: { details: 'BUF -2.5', overUnder: 49.5 },
    baseAwayScore: 24,
    baseHomeScore: 21,
    awayLinescores: [7, 10, 7, 0],
    homeLinescores: [7, 7, 7, 0],
    period: 4,
    possessionSide: 'home', // BUF driving left -> right toward KC endzone (100)
    plays: [
      { clock: '3:42', start: 25, end: 34, down: 1, dist: 10, nextDown: 2, nextDist: 1, kind: 'rush', yards: 9, text: '(Shotgun) J.Cook left guard to BUF 34 for 9 yards (N.Bolton).' },
      { clock: '3:08', start: 34, end: 42, down: 2, dist: 1, nextDown: 1, nextDist: 10, kind: 'rush', yards: 8, text: 'J.Allen scrambles right end to BUF 42 for 8 yards, 1ST DOWN.' },
      { clock: '2:31', start: 42, end: 64, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'pass', yards: 22, text: '(Shotgun) J.Allen pass deep middle to K.Shakir to KC 36 for 22 yards (T.McDuffie).' },
      { clock: '1:58', start: 64, end: 64, down: 1, dist: 10, nextDown: 2, nextDist: 10, kind: 'incomplete', yards: 0, text: '(No Huddle, Shotgun) J.Allen pass incomplete short right to D.Kincaid.' },
      { clock: '1:52', start: 64, end: 81, down: 2, dist: 10, nextDown: 1, nextDist: 10, kind: 'pass', yards: 17, text: '(Shotgun) J.Allen pass short left to D.Kincaid to KC 19 for 17 yards. RED ZONE.' },
      { clock: '1:18', start: 81, end: 87, down: 1, dist: 10, nextDown: 2, nextDist: 4, kind: 'rush', yards: 6, text: 'J.Cook up the middle to KC 13 for 6 yards (C.Jones).' },
      { clock: '0:49', start: 87, end: 94, down: 2, dist: 4, nextDown: 1, nextDist: 6, kind: 'pass', yards: 7, text: '(Shotgun) J.Allen pass short right to K.Coleman pushed ob at KC 6 for 7 yards. 1ST & GOAL.' },
      { clock: '0:24', start: 94, end: 100, down: 1, dist: 6, nextDown: 1, nextDist: 10, kind: 'touchdown', yards: 6, scoringPlay: true, homeDelta: 7, text: 'TOUCHDOWN! (Shotgun) J.Allen pass short middle to D.Kincaid for 6 yards, TOUCHDOWN! Extra point is GOOD!' }
    ]
  },
  {
    id: 'sim-sf-det',
    awayKey: 'SF',
    homeKey: 'DET',
    broadcasts: ['FOX'],
    venue: { name: 'Ford Field', city: 'Detroit', state: 'MI', indoor: true },
    weather: { displayValue: 'Indoors · 70°F', temperature: 70 },
    odds: { details: 'DET -3.5', overUnder: 52.0 },
    baseAwayScore: 20,
    baseHomeScore: 24,
    awayLinescores: [7, 6, 7, 0],
    homeLinescores: [7, 10, 7, 0],
    period: 4,
    possessionSide: 'away', // SF driving right -> left toward DET endzone (0)
    plays: [
      { clock: '6:15', start: 70, end: 58, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'pass', yards: 12, text: 'B.Purdy pass short middle to G.Kittle to SF 42 for 12 yards (A.Anzalone).' },
      { clock: '5:40', start: 58, end: 43, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'rush', yards: 15, text: 'C.McCaffrey left tackle to DET 43 for 15 yards (B.Branch).' },
      { clock: '5:02', start: 43, end: 49, down: 1, dist: 10, nextDown: 2, nextDist: 16, kind: 'sack', yards: -6, text: 'B.Purdy sacked at DET 49 for -6 yards (A.Hutchinson).' },
      { clock: '4:21', start: 49, end: 27, down: 2, dist: 16, nextDown: 1, nextDist: 10, kind: 'pass', yards: 22, text: '(Shotgun) B.Purdy pass deep right to B.Aiyuk to DET 27 for 22 yards.' },
      { clock: '3:44', start: 27, end: 16, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'rush', yards: 11, text: 'C.McCaffrey right end to DET 16 for 11 yards. RED ZONE.' },
      { clock: '3:05', start: 16, end: 8, down: 1, dist: 10, nextDown: 2, nextDist: 2, kind: 'pass', yards: 8, text: 'B.Purdy pass short left to D.Samuel to DET 8 for 8 yards.' },
      { clock: '2:28', start: 8, end: 0, down: 2, dist: 2, nextDown: 1, nextDist: 10, kind: 'touchdown', yards: 8, scoringPlay: true, awayDelta: 7, text: 'TOUCHDOWN! C.McCaffrey up the middle for 8 yards, TOUCHDOWN! Extra point is GOOD!' }
    ]
  },
  {
    id: 'sim-bal-cin',
    awayKey: 'BAL',
    homeKey: 'CIN',
    broadcasts: ['CBS'],
    venue: { name: 'Paycor Stadium', city: 'Cincinnati', state: 'OH', indoor: false },
    weather: { displayValue: '38°F · Storm Warning', temperature: 38 },
    odds: { details: 'BAL -1.5', overUnder: 50.5 },
    baseAwayScore: 17,
    baseHomeScore: 17,
    awayLinescores: [3, 7, 7, 0],
    homeLinescores: [7, 7, 3, 0],
    period: 3,
    possessionSide: 'home',
    plays: [
      { clock: '4:50', start: 30, end: 46, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'pass', yards: 16, text: '(Shotgun) J.Burrow pass short right to J.Chase to CIN 46 for 16 yards.' },
      { clock: '4:12', start: 46, end: 54, down: 1, dist: 10, nextDown: 2, nextDist: 2, kind: 'rush', yards: 8, text: 'C.Brown right guard to BAL 46 for 8 yards (R.Smith).' },
      { clock: '3:36', start: 54, end: 78, down: 2, dist: 2, nextDown: 1, nextDist: 10, kind: 'pass', yards: 24, text: '(Shotgun) J.Burrow pass deep left to T.Higgins to BAL 22 for 24 yards.' },
      { clock: '2:55', start: 78, end: 85, down: 1, dist: 10, nextDown: 2, nextDist: 3, kind: 'pass', yards: 7, text: 'J.Burrow pass short middle to M.Gesicki to BAL 15 for 7 yards. RED ZONE.' },
      { clock: '2:18', start: 85, end: 85, down: 2, dist: 3, nextDown: 3, nextDist: 3, kind: 'incomplete', yards: 0, text: 'J.Burrow pass incomplete short right to J.Chase (M.Humphrey).' },
      { clock: '2:12', start: 85, end: 88, down: 3, dist: 3, nextDown: 4, nextDist: 0, kind: 'rush', yards: 3, text: 'C.Brown left tackle to BAL 12 for 3 yards, 1ST DOWN.' }
    ]
  },
  {
    id: 'sim-phi-dal',
    awayKey: 'PHI',
    homeKey: 'DAL',
    broadcasts: ['FOX'],
    venue: { name: 'AT&T Stadium', city: 'Arlington', state: 'TX', indoor: true },
    weather: { displayValue: 'Indoors · 72°F', temperature: 72 },
    odds: { details: 'PHI -4.0', overUnder: 47.5 },
    baseAwayScore: 27,
    baseHomeScore: 13,
    awayLinescores: [7, 10, 10, 0],
    homeLinescores: [3, 7, 3, 0],
    period: 4,
    possessionSide: 'away',
    plays: [
      { clock: '8:10', start: 68, end: 52, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'rush', yards: 16, text: 'S.Barkley left end to PHI 48 for 16 yards (M.Parsons).' },
      { clock: '7:25', start: 52, end: 36, down: 1, dist: 10, nextDown: 1, nextDist: 10, kind: 'pass', yards: 16, text: '(Shotgun) J.Hurts pass short right to A.Brown to DAL 36 for 16 yards.' },
      { clock: '6:40', start: 36, end: 29, down: 1, dist: 10, nextDown: 2, nextDist: 3, kind: 'rush', yards: 7, text: 'S.Barkley up the middle to DAL 29 for 7 yards.' },
      { clock: '5:54', start: 29, end: 18, down: 2, dist: 3, nextDown: 1, nextDist: 10, kind: 'pass', yards: 11, text: '(Shotgun) J.Hurts pass short left to D.Smith to DAL 18 for 11 yards. RED ZONE.' },
      { clock: '5:10', start: 18, end: 12, down: 1, dist: 10, nextDown: 2, nextDist: 4, kind: 'rush', yards: 6, text: 'J.Hurts right guard to DAL 12 for 6 yards.' }
    ]
  }
];

function formatYardText(yardLine, homeAbbr, awayAbbr) {
  if (yardLine === 50) return '50';
  if (yardLine < 50) return `${homeAbbr} ${Math.max(1, yardLine)}`;
  return `${awayAbbr} ${Math.max(1, 100 - yardLine)}`;
}

function ordinalDown(down) {
  return ['1st', '2nd', '3rd', '4th'][down - 1] || `${down}th`;
}

function buildSimGameState(spec) {
  const elapsedSec = Math.floor((Date.now() - SIM_STARTED_AT) / 1000);
  // Advance 1 play every 9 seconds, looping cleanly through the drive
  const stepIndex = Math.floor(elapsedSec / 9) % spec.plays.length;
  const activePlays = spec.plays.slice(0, stepIndex + 1);
  const currentPlay = activePlays[activePlays.length - 1];

  const awayTeam = TEAMS[spec.awayKey];
  const homeTeam = TEAMS[spec.homeKey];

  let awayScore = spec.baseAwayScore;
  let homeScore = spec.baseHomeScore;
  const awayLinescores = [...spec.awayLinescores];
  const homeLinescores = [...spec.homeLinescores];

  for (const p of activePlays) {
    if (p.awayDelta) {
      awayScore += p.awayDelta;
      awayLinescores[3] += p.awayDelta;
    }
    if (p.homeDelta) {
      homeScore += p.homeDelta;
      homeLinescores[3] += p.homeDelta;
    }
  }

  const possTeam = spec.possessionSide === 'home' ? homeTeam : awayTeam;
  const ballSpot = currentPlay.end;
  const yardsToEndzone = spec.possessionSide === 'home' ? 100 - ballSpot : ballSpot;
  const isRedZone = !currentPlay.scoringPlay && yardsToEndzone <= 20 && yardsToEndzone > 0;
  const isGoalToGo = !currentPlay.scoringPlay && yardsToEndzone <= currentPlay.nextDist;

  const posText = formatYardText(ballSpot, homeTeam.abbreviation, awayTeam.abbreviation);
  const shortDownDist = currentPlay.scoringPlay
    ? 'TOUCHDOWN'
    : `${ordinalDown(currentPlay.nextDown)} & ${isGoalToGo ? 'Goal' : currentPlay.nextDist}`;
  const downDistText = currentPlay.scoringPlay
    ? `TOUCHDOWN ${possTeam.abbreviation}`
    : `${shortDownDist} at ${posText}`;

  const periodSuffix = ['1st', '2nd', '3rd', '4th'][spec.period - 1] || 'OT';

  const game = {
    id: spec.id,
    sport: 'nfl',
    isDemo: true,
    shortName: `${awayTeam.abbreviation} @ ${homeTeam.abbreviation}`,
    name: `${awayTeam.displayName} at ${homeTeam.displayName}`,
    date: new Date().toISOString(),
    week: 'Week 14 · SIM',
    status: {
      state: 'in',
      detail: `${currentPlay.clock} - ${periodSuffix}`,
      shortDetail: `${currentPlay.clock} - ${periodSuffix}`,
      clock: currentPlay.clock,
      period: spec.period,
      isHalftime: false,
      isFinal: false
    },
    away: { ...awayTeam, score: awayScore, linescores: awayLinescores, timeouts: 2, winner: false },
    home: { ...homeTeam, score: homeScore, linescores: homeLinescores, timeouts: 2, winner: false },
    situation: {
      down: currentPlay.scoringPlay ? 0 : currentPlay.nextDown,
      distance: currentPlay.scoringPlay ? 0 : currentPlay.nextDist,
      yardLine: ballSpot,
      yardsToEndzone,
      downDistanceText: downDistText,
      shortDownDistanceText: shortDownDist,
      possessionText: posText,
      possessionTeamId: possTeam.id,
      possessionSide: spec.possessionSide,
      isRedZone,
      homeTimeouts: 2,
      awayTimeouts: 2,
      lastPlayText: currentPlay.text
    },
    broadcasts: spec.broadcasts,
    venue: spec.venue,
    weather: spec.weather,
    odds: spec.odds
  };

  const normalizedPlays = activePlays.map((p, idx) => ({
    id: `${spec.id}-play-${idx}`,
    sequence: idx + 1,
    text: p.text,
    playKind: p.kind,
    typeText: p.kind.replace('_', ' ').toUpperCase(),
    statYardage: p.yards,
    scoringPlay: Boolean(p.scoringPlay),
    period: spec.period,
    clock: p.clock,
    awayScore: spec.baseAwayScore + (p.awayDelta || 0),
    homeScore: spec.baseHomeScore + (p.homeDelta || 0),
    possessionTeamId: possTeam.id,
    possessionSide: spec.possessionSide,
    startYardLine: p.start,
    endYardLine: p.end,
    down: p.down,
    distance: p.dist,
    downDistanceText: `${ordinalDown(p.down)} & ${p.dist} at ${formatYardText(p.start, homeTeam.abbreviation, awayTeam.abbreviation)}`
  }));

  const currentDrive = {
    id: `${spec.id}-drive-cur`,
    description: `${normalizedPlays.length} plays, ${Math.abs(ballSpot - spec.plays[0].start)} yards`,
    teamId: possTeam.id,
    teamAbbr: possTeam.abbreviation,
    teamColor: possTeam.color,
    result: currentPlay.scoringPlay ? 'TD' : 'IN PROGRESS',
    isScore: Boolean(currentPlay.scoringPlay),
    plays: normalizedPlays
  };

  const prevTeam = spec.possessionSide === 'home' ? awayTeam : homeTeam;
  const prevDrive = {
    id: `${spec.id}-drive-prev`,
    description: '8 plays, 71 yards, 4:12',
    teamId: prevTeam.id,
    teamAbbr: prevTeam.abbreviation,
    teamColor: prevTeam.color,
    result: 'FG',
    isScore: true,
    plays: [
      {
        id: `${spec.id}-prev-1`,
        sequence: 1,
        text: `${prevTeam.abbreviation} 38 yard field goal is GOOD, Center-Snap, Holder-Clean.`,
        playKind: 'field_goal',
        typeText: 'FIELD GOAL',
        statYardage: 38,
        scoringPlay: true,
        period: spec.period,
        clock: '6:55',
        awayScore: spec.baseAwayScore,
        homeScore: spec.baseHomeScore,
        possessionTeamId: prevTeam.id,
        possessionSide: spec.possessionSide === 'home' ? 'away' : 'home',
        startYardLine: spec.possessionSide === 'home' ? 20 : 80,
        endYardLine: spec.possessionSide === 'home' ? 0 : 100,
        down: 4,
        distance: 4,
        downDistanceText: '4th & 4'
      }
    ]
  };

  const wpBase = spec.possessionSide === 'home' ? 0.36 : 0.64;
  const winProbability = Array.from({ length: 14 }, (_, i) => {
    const progress = i / 13;
    const shift = spec.possessionSide === 'home'
      ? (stepIndex / spec.plays.length) * 0.42
      : -(stepIndex / spec.plays.length) * 0.38;
    const wave = Math.sin(i * 0.7) * 0.08;
    const homeWinPct = Math.max(0.06, Math.min(0.94, wpBase + wave + progress * shift));
    return { playId: `wp-${i}`, homeWinPct, awayWinPct: 1 - homeWinPct };
  });

  const teamStats = [
    { label: 'Total Yards', away: String(318 + stepIndex * 6), home: String(334 + stepIndex * 9) },
    { label: 'Passing Yards', away: String(226 + stepIndex * 4), home: String(241 + stepIndex * 7) },
    { label: 'Rushing Yards', away: String(92 + stepIndex * 2), home: String(93 + stepIndex * 2) },
    { label: 'First Downs', away: '19', home: String(20 + Math.floor(stepIndex / 2)) },
    { label: '3rd Down Eff', away: '6-11', home: '7-12' },
    { label: 'Turnovers', away: '1', home: '1' },
    { label: 'Penalties', away: '5-42', home: '4-35' },
    { label: 'Time of Poss', away: '27:14', home: '28:58' }
  ];

  const leaders = [
    {
      category: 'Passing',
      away: { name: `${awayTeam.abbreviation} QB1`, stats: '24/33, 268 YDS, 2 TD', headshot: '' },
      home: { name: `${homeTeam.abbreviation} QB1`, stats: '22/31, 281 YDS, 2 TD', headshot: '' }
    },
    {
      category: 'Rushing',
      away: { name: `${awayTeam.abbreviation} RB1`, stats: '17 CAR, 86 YDS, 1 TD', headshot: '' },
      home: { name: `${homeTeam.abbreviation} RB1`, stats: '16 CAR, 91 YDS, 1 TD', headshot: '' }
    },
    {
      category: 'Receiving',
      away: { name: `${awayTeam.abbreviation} WR1`, stats: '7 REC, 104 YDS, 1 TD', headshot: '' },
      home: { name: `${homeTeam.abbreviation} WR1`, stats: '8 REC, 112 YDS, 1 TD', headshot: '' }
    }
  ];

  return {
    game,
    drives: { current: currentDrive, previous: [prevDrive] },
    scoringPlays: activePlays.filter(p => p.scoringPlay).map((p, i) => ({
      id: `${spec.id}-sp-${i}`,
      text: p.text,
      clock: p.clock,
      period: spec.period,
      teamAbbr: possTeam.abbreviation,
      teamColor: possTeam.color,
      awayScore,
      homeScore
    })),
    winProbability,
    teamStats,
    leaders
  };
}

function getDemoScoreboard() {
  const states = SCRIPTED_GAMES.map(buildSimGameState);
  return {
    sport: 'nfl',
    mode: 'demo',
    season: '2026',
    week: 'Week 14 (Live Simulation)',
    updatedAt: new Date().toISOString(),
    games: states.map(s => s.game)
  };
}

function getDemoSummary(eventId) {
  const spec = SCRIPTED_GAMES.find(g => g.id === eventId) || SCRIPTED_GAMES[0];
  const state = buildSimGameState(spec);
  return {
    ...state,
    mode: 'demo',
    updatedAt: new Date().toISOString()
  };
}

module.exports = {
  getDemoScoreboard,
  getDemoSummary
};
