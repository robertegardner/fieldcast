const nfl = require('./nfl');
const ncaab = require('./ncaab');

const adapters = {
  nfl,
  ncaab
};

const registryMeta = [
  { id: 'nfl', name: 'NFL', displayName: 'NFL Football', sportType: 'football', supported: true },
  { id: 'ncaab', name: 'NCAAB', displayName: 'NCAA Basketball', sportType: 'basketball', supported: true },
  { id: 'cfb', name: 'NCAAF', displayName: 'College Football', sportType: 'football', supported: false, comingSoon: true },
  { id: 'nba', name: 'NBA', displayName: 'NBA Basketball', sportType: 'basketball', supported: false, comingSoon: true },
  { id: 'mlb', name: 'MLB', displayName: 'MLB Baseball', sportType: 'baseball', supported: false, comingSoon: true },
  { id: 'nhl', name: 'NHL', displayName: 'NHL Hockey', sportType: 'hockey', supported: false, comingSoon: true }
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
