const nfl = require('./nfl');
const ncaaf = require('./ncaaf');
const mlb = require('./mlb');
const nhl = require('./nhl');
const { createBasketballAdapter } = require('./basketball');
const { createSoccerAdapter } = require('./soccer');

const ncaam = createBasketballAdapter({
  id: 'ncaam',
  leaguePath: 'mens-college-basketball',
  name: 'NCAAM',
  displayName: "NCAA Men's Basketball",
  isCollege: true,
  periodsPerGame: 2
});

const ncaaw = createBasketballAdapter({
  id: 'ncaaw',
  leaguePath: 'womens-college-basketball',
  name: 'NCAAW',
  displayName: "NCAA Women's Basketball",
  isCollege: true,
  periodsPerGame: 4
});

const nba = createBasketballAdapter({
  id: 'nba',
  leaguePath: 'nba',
  name: 'NBA',
  displayName: 'NBA Basketball',
  isCollege: false,
  periodsPerGame: 4
});

const mls = createSoccerAdapter({
  id: 'mls',
  leaguePath: 'usa.1',
  name: 'MLS',
  displayName: 'Major League Soccer'
});

const epl = createSoccerAdapter({
  id: 'epl',
  leaguePath: 'eng.1',
  name: 'EPL',
  displayName: 'Premier League'
});

const adapters = {
  nfl,
  ncaaf,
  cfb: ncaaf,
  mlb,
  ncaam,
  ncaab: ncaam,
  ncaaw,
  nba,
  nhl,
  mls,
  epl,
  premierleague: epl
};

const registryMeta = [
  { id: 'nfl', name: 'NFL', displayName: 'NFL Football', sportType: 'football', supported: true },
  { id: 'ncaaf', name: 'NCAAF', displayName: 'NCAA Football', sportType: 'football', isCollege: true, supported: true },
  { id: 'mlb', name: 'MLB', displayName: 'MLB Baseball', sportType: 'baseball', supported: true },
  { id: 'ncaam', name: 'NCAAM', displayName: "NCAA Men's Basketball", sportType: 'basketball', isCollege: true, supported: true },
  { id: 'ncaaw', name: 'NCAAW', displayName: "NCAA Women's Basketball", sportType: 'basketball', isCollege: true, supported: true },
  { id: 'nba', name: 'NBA', displayName: 'NBA Basketball', sportType: 'basketball', supported: true },
  { id: 'nhl', name: 'NHL', displayName: 'NHL Hockey', sportType: 'hockey', supported: true },
  { id: 'mls', name: 'MLS', displayName: 'Major League Soccer', sportType: 'soccer', supported: true },
  { id: 'epl', name: 'EPL', displayName: 'Premier League', sportType: 'soccer', supported: true }
];

function getAdapter(sportId) {
  return adapters[String(sportId || 'nfl').toLowerCase()] || null;
}

function listSports() {
  return registryMeta;
}

module.exports = {
  getAdapter,
  listSports
};
