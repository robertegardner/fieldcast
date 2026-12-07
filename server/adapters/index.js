const nfl = require('./nfl');

const adapters = {
  nfl
};

const registryMeta = [
  { id: 'nfl', name: 'NFL', displayName: 'NFL Football', supported: true },
  { id: 'cfb', name: 'NCAAF', displayName: 'College Football', supported: false, comingSoon: true },
  { id: 'nba', name: 'NBA', displayName: 'NBA Basketball', supported: false, comingSoon: true },
  { id: 'mlb', name: 'MLB', displayName: 'MLB Baseball', supported: false, comingSoon: true },
  { id: 'nhl', name: 'NHL', displayName: 'NHL Hockey', supported: false, comingSoon: true }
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
