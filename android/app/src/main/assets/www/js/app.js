/**
 * FieldCast Main Application Controller
 * - Multi-sport live polling: NFL, NCAA Men's Basketball (All D1), NCAA Women's Basketball, NBA
 * - Smart Game Discovery: Instant search, Conference filter, Top 25 filter, TV Network filter,
 *   Date switcher, and Full-Slate Game Finder Modal for 100+ game NCAA slates
 * - Favorite Teams Engine: Server-persisted favorites across all sports, 1-click stars everywhere,
 *   searchable 365+ team directory modal, and automatic favorite-first pinning
 * - Spoiler-Free Time-Shift Ring Buffer (+0s..+45s) + 3 Layout Modes (Gamecast, Multi-Game Wall, TV Mode)
 */

(function () {
  const WEB_UI_VERSION = '1.13.0';

  const COLLEGE_SPORTS = new Set(['ncaaf', 'ncaam', 'ncaaw']);
  const BASKETBALL_SPORTS = new Set(['ncaam', 'ncaaw', 'nba']);
  const BASEBALL_SPORTS = new Set(['mlb']);
  const HOCKEY_SPORTS = new Set(['nhl']);
  const SOCCER_SPORTS = new Set(['mls', 'epl']);
  const SPORT_LABELS = {
    nfl: 'NFL',
    ncaaf: 'NCAA Football',
    mlb: 'MLB',
    ncaam: "NCAA Men's",
    ncaaw: "NCAA Women's",
    nba: 'NBA',
    nhl: 'NHL',
    mls: 'MLS',
    epl: 'Premier League'
  };

  async function initVersionMark() {
    const badgeEl = document.getElementById('appVersionBadge');
    const settingsInfoEl = document.getElementById('settingsVersionInfo');

    let serverVer = WEB_UI_VERSION;
    let serviceName = 'fieldcast';
    let hasFfmpeg = null;
    let hasAdb = null;
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const h = await res.json();
        if (h.version) serverVer = String(h.version);
        if (h.service) serviceName = String(h.service);
        if (typeof h.ffmpeg === 'boolean') hasFfmpeg = h.ffmpeg;
        if (typeof h.adb === 'boolean') hasAdb = h.adb;
      }
    } catch {}

    let androidVer = '';
    let androidBuild = '';
    let isRemoteLab = false;
    if (window.FieldCastAndroid) {
      try {
        if (typeof window.FieldCastAndroid.getAppVersion === 'function') {
          androidVer = String(window.FieldCastAndroid.getAppVersion() || '');
        }
        if (typeof window.FieldCastAndroid.getAppVersionCode === 'function') {
          androidBuild = String(window.FieldCastAndroid.getAppVersionCode() || '');
        }
        if (typeof window.FieldCastAndroid.getRemoteServerUrl === 'function') {
          isRemoteLab = Boolean((window.FieldCastAndroid.getRemoteServerUrl() || '').trim());
        }
      } catch {}
    }

    if (badgeEl) {
      if (window.FieldCastAndroid) {
        const apkTag = androidVer ? `v${androidVer}` : `v${WEB_UI_VERSION}`;
        badgeEl.textContent = isRemoteLab
          ? `APK ${apkTag} · LAB v${serverVer}`
          : `${apkTag} · APK`;
        badgeEl.title = `FieldCast Android ${apkTag}${androidBuild ? ` (build ${androidBuild})` : ''} · UI v${WEB_UI_VERSION} · Server v${serverVer}`;
      } else if (serverVer !== WEB_UI_VERSION) {
        badgeEl.textContent = `UI v${WEB_UI_VERSION} · SRV v${serverVer}`;
        badgeEl.title = `Web UI v${WEB_UI_VERSION} · Server v${serverVer} (${serviceName})`;
      } else {
        badgeEl.textContent = `v${WEB_UI_VERSION}`;
        badgeEl.title = `FieldCast Web & Server v${serverVer}${hasFfmpeg !== null ? ` · FFmpeg ${hasFfmpeg ? 'ready' : 'not installed'}` : ''}${hasAdb !== null ? ` · ADB ${hasAdb ? 'ready' : 'not installed'}` : ''}`;
      }
    }

    if (settingsInfoEl) {
      const parts = [`Web UI v${WEB_UI_VERSION}`, `Server v${serverVer}`];
      if (window.FieldCastAndroid) {
        parts.push(`Android APK v${androidVer || WEB_UI_VERSION}${androidBuild ? ` (#${androidBuild})` : ''}`);
      }
      if (hasFfmpeg !== null) {
        parts.push(`FFmpeg: ${hasFfmpeg ? 'Ready' : 'Not installed'}`);
      }
      if (hasAdb !== null) {
        parts.push(`ADB: ${hasAdb ? 'Ready' : 'Not installed'}`);
      }
      settingsInfoEl.textContent = parts.join(' · ');
    }
  }

  const state = {
    sport: 'nfl',
    feedMode: 'live',       // 'live' | 'demo'
    layoutMode: 'gamecast', // 'gamecast' | 'redzone' | 'tv'
    dateOffsetDays: 0,      // 0 = today, -1 = yesterday, +1 = tomorrow
    selectedGameId: null,
    selectedDriveId: '__current__',
    highlightedPlayId: null,

    // Game Selection Filters (synced across ticker & Game Finder)
    searchQuery: '',
    statusFilter: 'all',    // 'all' | 'favorites' | 'live' | 'ranked' | 'pre' | 'post'
    confFilter: 'all',
    networkFilter: 'all',
    rzOnlyLive: false,
    rzOnlyFavs: false,

    // Favorite Teams (server-persisted in data/config.json + localStorage backup)
    favorites: { nfl: [], ncaaf: [], mlb: [], ncaam: [], ncaaw: [], nba: [], nhl: [], mls: [], epl: [] },
    favModalSport: 'ncaam',
    favSearchQuery: '',
    favConfFilter: 'all',
    teamsDirectoryCache: new Map(), // sport -> { teams, conferences }

    // Time-shift ring buffers for spoiler-free graphics delay
    scoreboardHistory: [],
    summaryHistory: new Map(),

    // Currently rendered snapshots
    scoreboard: null,
    summary: null,
    lastScores: { away: null, home: null }
  };

  let pollTimer = null;
  let tvIdleTimer = null;
  let toastTimer = null;

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isBasketball(sport = state.sport) {
    return BASKETBALL_SPORTS.has(sport);
  }

  function isBaseball(sport = state.sport) {
    return BASEBALL_SPORTS.has(sport);
  }

  function isHockey(sport = state.sport) {
    return HOCKEY_SPORTS.has(sport);
  }

  function isSoccer(sport = state.sport) {
    return SOCCER_SPORTS.has(sport);
  }

  function isCollege(sport = state.sport) {
    return COLLEGE_SPORTS.has(sport);
  }

  function getDateParam() {
    if ((!isCollege() && !isBasketball() && !isBaseball() && !isHockey() && !isSoccer()) || state.dateOffsetDays === 0) return null;
    const d = new Date();
    d.setDate(d.getDate() + state.dateOffsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}${m}${day}`;
  }

  function getDateDisplayLabel() {
    if (state.dateOffsetDays === 0) return state.sport === 'ncaaf' ? 'This Week' : 'Today';
    if (state.dateOffsetDays === -1) return 'Yesterday';
    if (state.dateOffsetDays === 1) return 'Tomorrow';
    const d = new Date();
    d.setDate(d.getDate() + state.dateOffsetDays);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  // ======================== FAVORITE TEAMS ENGINE ========================

  function getFavList(sport = state.sport) {
    if (!Array.isArray(state.favorites[sport])) state.favorites[sport] = [];
    return state.favorites[sport];
  }

  function isFavoriteTeam(teamId, sport = state.sport) {
    if (!teamId) return false;
    const idStr = String(teamId);
    return getFavList(sport).some(t => String(t.id) === idStr);
  }

  function isFavoriteGame(game, sport = state.sport) {
    if (!game) return false;
    return isFavoriteTeam(game.away?.id, sport) || isFavoriteTeam(game.home?.id, sport);
  }

  function getTotalFavoritesCount() {
    return Object.values(state.favorites).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
  }

  function updateFavoritesBadge() {
    const el = document.getElementById('favHeaderCount');
    if (el) el.textContent = String(getTotalFavoritesCount());
  }

  async function loadPreferences() {
    // Load instant fallback from localStorage first
    try {
      const local = JSON.parse(localStorage.getItem('fieldcast_prefs_v1') || 'null');
      if (local?.favorites) state.favorites = { ...state.favorites, ...local.favorites };
      if (local?.defaultSport && SPORT_LABELS[local.defaultSport]) state.sport = local.defaultSport;
    } catch {}

    // Hydrate from FieldCast server (authoritative across devices in homelab)
    try {
      const res = await fetch('/api/preferences');
      if (res.ok) {
        const data = await res.json();
        if (data.favorites) {
          state.favorites = { ...state.favorites, ...data.favorites };
        }
        if (data.preferences?.defaultSport && SPORT_LABELS[data.preferences.defaultSport]) {
          state.sport = data.preferences.defaultSport;
        }
      }
    } catch {}

    updateFavoritesBadge();
    syncSportButtons();
  }

  async function syncFavoritesFromServer() {
    try {
      const res = await fetch('/api/preferences');
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.favorites) return;
      const merged = { nfl: [], ncaaf: [], mlb: [], ncaam: [], ncaaw: [], nba: [], nhl: [], mls: [], epl: [], ...data.favorites };
      if (JSON.stringify(merged) !== JSON.stringify(state.favorites)) {
        state.favorites = merged;
        try {
          localStorage.setItem('fieldcast_prefs_v1', JSON.stringify({
            favorites: state.favorites,
            preferences: { defaultSport: state.sport }
          }));
        } catch {}
        updateFavoritesBadge();
        applyDelayedRender();
        if (!document.getElementById('gameFinderModal')?.classList.contains('hidden')) {
          renderGameFinder();
        }
        if (!document.getElementById('favoritesModal')?.classList.contains('hidden')) {
          renderFavoritesModal();
        }
      }
    } catch {}
  }

  async function importStandaloneFavorites() {
    if (!window.FieldCastAndroid || typeof window.FieldCastAndroid.getStandaloneFavoritesJson !== 'function') {
      return 0;
    }
    try {
      const raw = window.FieldCastAndroid.getStandaloneFavoritesJson();
      const parsed = raw ? JSON.parse(raw) : null;
      const srcFavs = parsed?.favorites || {};
      let addedCount = 0;
      for (const sport of Object.keys(state.favorites)) {
        const incoming = Array.isArray(srcFavs[sport]) ? srcFavs[sport] : [];
        const existing = getFavList(sport);
        const existingIds = new Set(existing.map(t => String(t.id)));
        for (const t of incoming) {
          if (t && t.id && !existingIds.has(String(t.id))) {
            existing.push(t);
            existingIds.add(String(t.id));
            addedCount++;
          }
        }
      }
      if (addedCount > 0) {
        updateFavoritesBadge();
        await persistPreferences();
        applyDelayedRender();
      }
      return addedCount;
    } catch {
      return 0;
    }
  }

  window.FieldCastApp = {
    importStandaloneFavorites,
    syncFavoritesFromServer
  };

  async function persistPreferences() {
    const payload = {
      favorites: state.favorites,
      preferences: { defaultSport: state.sport }
    };
    try {
      localStorage.setItem('fieldcast_prefs_v1', JSON.stringify(payload));
    } catch {}
    try {
      const res = await fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        console.warn('[FieldCast] Failed saving preferences to server:', res.status);
      }
    } catch {}
  }

  function toggleFavoriteTeam(teamObj, sport = state.sport) {
    if (!teamObj?.id) return;
    const list = getFavList(sport);
    const idStr = String(teamObj.id);
    const idx = list.findIndex(t => String(t.id) === idStr);
    let added = false;

    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push({
        id: idStr,
        abbreviation: teamObj.abbreviation || '',
        displayName: teamObj.displayName || teamObj.shortDisplayName || teamObj.name || '',
        shortDisplayName: teamObj.shortDisplayName || teamObj.name || teamObj.abbreviation || '',
        logo: teamObj.logo || '',
        color: teamObj.color || '#334155',
        conference: teamObj.conference || ''
      });
      added = true;
    }

    updateFavoritesBadge();
    persistPreferences();
    showToast(added
      ? `★ Added ${teamObj.shortDisplayName || teamObj.displayName} to favorites`
      : `Removed ${teamObj.shortDisplayName || teamObj.displayName} from favorites`);

    // Re-render all visible UI immediately
    applyDelayedRender();
    if (!document.getElementById('gameFinderModal').classList.contains('hidden')) {
      renderGameFinder();
    }
    if (!document.getElementById('favoritesModal').classList.contains('hidden')) {
      renderFavoritesModal();
    }
  }

  // ======================== SMART GAME FILTERING ========================

  function getFilteredAndSortedGames(games) {
    const raw = Array.isArray(games) ? games : [];
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = raw.filter(g => {
      const isFav = isFavoriteGame(g);
      if (state.statusFilter === 'favorites' && !isFav) return false;
      if (state.statusFilter === 'live' && g.status?.state !== 'in') return false;
      if (state.statusFilter === 'pre' && g.status?.state !== 'pre') return false;
      if (state.statusFilter === 'post' && g.status?.state !== 'post') return false;
      if (state.statusFilter === 'ranked' && !g.isRanked) return false;

      if (state.confFilter !== 'all') {
        const confs = g.conferences || [];
        if (!confs.includes(state.confFilter)) return false;
      }

      if (state.networkFilter !== 'all') {
        const nets = g.broadcasts || [];
        if (!nets.includes(state.networkFilter)) return false;
      }

      if (q) {
        const haystack = [
          g.shortName,
          g.name,
          g.away?.displayName,
          g.away?.shortDisplayName,
          g.away?.abbreviation,
          g.away?.conference,
          g.home?.displayName,
          g.home?.shortDisplayName,
          g.home?.abbreviation,
          g.home?.conference,
          ...(g.broadcasts || []),
          ...(g.conferences || [])
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    // Sort: ★ Favorites FIRST, then Live (Red Zone / Top Ranked), then Upcoming (Top Ranked -> time), then Final
    const stateOrder = { in: 0, pre: 1, post: 2 };
    filtered.sort((a, b) => {
      const fa = isFavoriteGame(a) ? 0 : 1;
      const fb = isFavoriteGame(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;

      const sa = stateOrder[a.status?.state] ?? 3;
      const sb = stateOrder[b.status?.state] ?? 3;
      if (sa !== sb) return sa - sb;

      if (a.status?.state === 'in') {
        const rza = a.situation?.isRedZone ? 0 : 1;
        const rzb = b.situation?.isRedZone ? 0 : 1;
        if (rza !== rzb) return rza - rzb;
      }

      const ra = a.topRank ?? 99;
      const rb = b.topRank ?? 99;
      if (ra !== rb) return ra - rb;

      return new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime();
    });

    return filtered;
  }

  function updateFilterControlsFromSlate(games) {
    const list = Array.isArray(games) ? games : [];
    const college = isCollege();
    const hasDivisions = college || isBaseball();

    // Show/hide college/division filters & date stepper
    document.getElementById('fpRanked').classList.toggle('hidden', !college);
    document.getElementById('finderRankedPill').classList.toggle('hidden', !college);
    document.getElementById('confFilterSelect').classList.toggle('hidden', !hasDivisions);
    document.getElementById('finderConfSelect').classList.toggle('hidden', !hasDivisions);
    document.getElementById('dateStepper').classList.toggle('hidden', !college && !isBasketball() && !isBaseball() && !isHockey() && !isSoccer());
    document.getElementById('finderDateStepper').classList.toggle('hidden', !college && !isBasketball() && !isBaseball() && !isHockey() && !isSoccer());

    const dateLbl = getDateDisplayLabel();
    document.getElementById('dateTodayBtn').textContent = dateLbl;
    document.getElementById('finderDateTodayBtn').textContent = dateLbl;

    // Live counts on filter pills
    const favCount = list.filter(g => isFavoriteGame(g)).length;
    const liveCount = list.filter(g => g.status?.state === 'in').length;
    const rankedCount = list.filter(g => g.isRanked).length;

    document.getElementById('fpAll').textContent = `All (${list.length})`;
    document.getElementById('fpFavorites').textContent = favCount ? `★ Favs (${favCount})` : '★ Favs';
    document.getElementById('fpLive').textContent = liveCount ? `Live (${liveCount})` : 'Live';
    document.getElementById('fpRanked').textContent = rankedCount ? `Top 25 (${rankedCount})` : 'Top 25';
    document.getElementById('browseGamesLabel').textContent = `All Games (${list.length})`;

    // Populate Conference / Division dropdowns with game counts
    if (hasDivisions) {
      const confCounts = new Map();
      for (const g of list) {
        for (const c of (g.conferences || [])) {
          confCounts.set(c, (confCounts.get(c) || 0) + 1);
        }
      }
      const priority = ['SEC', 'Big Ten', 'Big 12', 'ACC', 'Pac-12', 'American', 'MWC', 'Sun Belt', 'MAC', 'CUSA', 'FBS Indep.', 'Big East', 'WCC', 'A-10',
        'AL East', 'AL Central', 'AL West', 'NL East', 'NL Central', 'NL West'];
      const confs = Array.from(confCounts.keys()).sort((a, b) => {
        const pa = priority.indexOf(a);
        const pb = priority.indexOf(b);
        if (pa !== -1 && pb !== -1) return pa - pb;
        if (pa !== -1) return -1;
        if (pb !== -1) return 1;
        return a.localeCompare(b);
      });

      if (state.confFilter !== 'all' && !confCounts.has(state.confFilter)) {
        state.confFilter = 'all';
      }

      const allLbl = isBaseball() ? `All Divisions` : `All Conferences (${confs.length})`;
      const confOpts = `<option value="all">${allLbl}</option>` +
        confs.map(c => `<option value="${esc(c)}" ${c === state.confFilter ? 'selected' : ''}>${esc(c)} (${confCounts.get(c)})</option>`).join('');
      document.getElementById('confFilterSelect').innerHTML = confOpts;
      document.getElementById('finderConfSelect').innerHTML = confOpts;
    }

    // Populate TV Network dropdowns with game counts
    const netCounts = new Map();
    for (const g of list) {
      for (const n of (g.broadcasts || [])) {
        netCounts.set(n, (netCounts.get(n) || 0) + 1);
      }
    }
    const nets = Array.from(netCounts.keys()).sort((a, b) => netCounts.get(b) - netCounts.get(a));
    if (state.networkFilter !== 'all' && !netCounts.has(state.networkFilter)) {
      state.networkFilter = 'all';
    }
    const netOpts = `<option value="all">All TV Networks</option>` +
      nets.map(n => `<option value="${esc(n)}" ${n === state.networkFilter ? 'selected' : ''}>${esc(n)} (${netCounts.get(n)})</option>`).join('');
    document.getElementById('networkFilterSelect').innerHTML = netOpts;
    document.getElementById('finderNetSelect').innerHTML = netOpts;
  }

  function syncFilterUI() {
    document.getElementById('gameSearchInput').value = state.searchQuery;
    document.getElementById('finderSearchInput').value = state.searchQuery;
    document.querySelectorAll('.filter-pill[data-filter]').forEach(b => {
      b.classList.toggle('active', b.dataset.filter === state.statusFilter);
    });
    document.querySelectorAll('.filter-pill[data-ffilter]').forEach(b => {
      b.classList.toggle('active', b.dataset.ffilter === state.statusFilter);
    });
    const cs = document.getElementById('confFilterSelect');
    const fcs = document.getElementById('finderConfSelect');
    if (cs) cs.value = state.confFilter;
    if (fcs) fcs.value = state.confFilter;
    const ns = document.getElementById('networkFilterSelect');
    const fns = document.getElementById('finderNetSelect');
    if (ns) ns.value = state.networkFilter;
    if (fns) fns.value = state.networkFilter;
  }

  // ======================== TIME-SHIFT BUFFER ========================

  function pushHistory(list, data) {
    const now = Date.now();
    list.push({ ts: now, data });
    const cutoff = now - 70000;
    while (list.length > 2 && list[0].ts < cutoff) {
      list.shift();
    }
  }

  function pickDelayedSnapshot(list, delaySec) {
    if (!list || !list.length) return null;
    if (delaySec <= 0) return list[list.length - 1].data;
    const targetTs = Date.now() - delaySec * 1000;
    let chosen = list[0].data;
    for (let i = 0; i < list.length; i++) {
      if (list[i].ts <= targetTs) chosen = list[i].data;
      else break;
    }
    return chosen;
  }

  // ======================== DATA POLLING ========================

  async function pollData() {
    const qs = new URLSearchParams();
    if (state.feedMode === 'demo') qs.set('mode', 'demo');
    const dateParam = getDateParam();
    if (dateParam) qs.set('dates', dateParam);
    const qsStr = qs.toString() ? `?${qs.toString()}` : '';

    try {
      const sbRes = await fetch(`/api/sports/${state.sport}/scoreboard${qsStr}`);
      if (!sbRes.ok) throw new Error(`HTTP ${sbRes.status}`);
      const sbData = await sbRes.json();

      pushHistory(state.scoreboardHistory, sbData);

      const games = sbData.games || [];
      if (!state.selectedGameId || !games.some(g => g.id === state.selectedGameId)) {
        // Priority auto-pick: Live Favorite -> Upcoming Favorite -> Live -> Ranked -> First game
        const pick =
          games.find(g => isFavoriteGame(g) && g.status?.state === 'in') ||
          games.find(g => isFavoriteGame(g) && g.status?.state === 'pre') ||
          games.find(g => isFavoriteGame(g)) ||
          games.find(g => g.status?.state === 'in') ||
          games.find(g => g.isRanked) ||
          games[0] || null;
        state.selectedGameId = pick ? pick.id : null;
        state.selectedDriveId = '__current__';
        state.highlightedPlayId = null;
        state.lastScores = { away: null, home: null };
      }

      if (state.selectedGameId) {
        const sumRes = await fetch(`/api/sports/${state.sport}/games/${encodeURIComponent(state.selectedGameId)}${qsStr}`);
        if (sumRes.ok) {
          const sumData = await sumRes.json();
          if (!state.summaryHistory.has(state.selectedGameId)) {
            state.summaryHistory.set(state.selectedGameId, []);
          }
          pushHistory(state.summaryHistory.get(state.selectedGameId), sumData);
        }
      }

      applyDelayedRender();
    } catch (err) {
      console.warn('[FieldCast] Poll warning:', err.message);
    }
  }

  function applyDelayedRender() {
    const delaySec = window.MediaController.getDataDelaySec();
    const sb = pickDelayedSnapshot(state.scoreboardHistory, delaySec);
    if (sb) {
      window.FieldCastTime?.localizeScoreboard(sb);
      state.scoreboard = sb;
      renderHeaderWeek(sb);
      updateFilterControlsFromSlate(sb.games || []);
      renderTicker(sb);
      if (state.layoutMode === 'redzone') {
        renderRedZoneWall(sb);
      }
      if (!document.getElementById('gameFinderModal').classList.contains('hidden')) {
        renderGameFinder();
      }
    }

    if (state.selectedGameId) {
      const hist = state.summaryHistory.get(state.selectedGameId);
      const sum = pickDelayedSnapshot(hist, delaySec);
      if (sum) {
        window.FieldCastTime?.localizeSummary(sum);
        state.summary = sum;
        renderGamecast(sum);
      }
    }
  }

  // ======================== RENDERING: HEADER & TICKER ========================

  function syncSportButtons() {
    document.querySelectorAll('.sport-btn[data-sport]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sport === state.sport);
    });
    const nonFootball = isBasketball() || isBaseball() || isHockey() || isSoccer();
    document.getElementById('wallModeLabel').textContent = nonFootball ? 'Multi-Game Wall' : 'RedZone Wall';
    document.getElementById('wallHeading').textContent = nonFootball
      ? `${SPORT_LABELS[state.sport]} Multi-Game Wall`
      : 'Multi-Game RedZone Wall';
  }

  function renderHeaderWeek(sb) {
    const weekEl = document.getElementById('weekLabel');
    if (weekEl) {
      const label = SPORT_LABELS[state.sport] || state.sport.toUpperCase();
      weekEl.textContent = sb.week ? sb.week : `${label} LIVE`;
    }
    const dot = document.getElementById('liveDot');
    if (dot) dot.classList.toggle('sim', sb.mode === 'demo');
  }

  function renderTicker(sb) {
    const wrap = document.getElementById('tickerGames');
    const allGames = sb.games || [];
    const games = getFilteredAndSortedGames(allGames);

    if (!allGames.length) {
      wrap.innerHTML = `
        <div class="ticker-loading" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span>No ${SPORT_LABELS[state.sport]} games scheduled for ${getDateDisplayLabel()}${isBaseball() ? ' (MLB Offseason)' : ''}.</span>
          <button class="btn-ghost-sm" id="offseasonFavsBtn">★ Pick ${SPORT_LABELS[state.sport]} Favorites</button>
          <button class="btn-primary-sm" id="offseasonSimBtn">Preview ${SPORT_LABELS[state.sport]} Live SIM</button>
        </div>
      `;
      document.getElementById('offseasonFavsBtn')?.addEventListener('click', openFavoritesModal);
      document.getElementById('offseasonSimBtn')?.addEventListener('click', () => setFeedMode('demo'));
      return;
    }

    if (!games.length) {
      wrap.innerHTML = `
        <div class="ticker-loading">
          No games match your current filter (${allGames.length} total on slate).
          <button class="link-btn" id="clearTickerFiltersBtn" style="margin-left:8px;">Reset Filters</button>
        </div>
      `;
      document.getElementById('clearTickerFiltersBtn')?.addEventListener('click', resetFilters);
      return;
    }

    const capped = games.slice(0, 45);
    const showPossDot = !isBasketball() && !isBaseball() && !isHockey() && !isSoccer();

    wrap.innerHTML = capped.map(g => {
      const isSelected = g.id === state.selectedGameId;
      const isLive = g.status?.state === 'in';
      const isRz = Boolean(showPossDot && isLive && g.situation?.isRedZone);
      const isFav = isFavoriteGame(g);
      const net = (g.broadcasts || [])[0] || '';
      const awayPoss = isLive && g.situation?.possessionSide === 'away';
      const homePoss = isLive && g.situation?.possessionSide === 'home';

      return `
        <button class="ticker-card ${isSelected ? 'selected' : ''} ${isRz ? 'is-redzone' : ''} ${isFav ? 'is-favorite' : ''}" data-gid="${esc(g.id)}">
          <div class="ticker-head">
            <span class="${isLive ? 'ticker-state-live' : ''}">${isFav ? '<span class="ticker-fav-star">★</span> ' : ''}${esc(g.status?.shortDetail || '')}</span>
            ${isRz ? '<span class="ticker-rz">RZ</span>' : `<span class="ticker-net">${esc(net)}</span>`}
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
              ${g.away.rank ? `<span class="ticker-rank">#${g.away.rank}</span>` : ''}
              <span>${esc(g.away.abbreviation)}</span>
              ${awayPoss && showPossDot ? '<span class="ticker-poss"></span>' : ''}
            </span>
            <span>${g.status?.state === 'pre' ? '' : g.away.score}</span>
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
              ${g.home.rank ? `<span class="ticker-rank">#${g.home.rank}</span>` : ''}
              <span>${esc(g.home.abbreviation)}</span>
              ${homePoss && showPossDot ? '<span class="ticker-poss"></span>' : ''}
            </span>
            <span>${g.status?.state === 'pre' ? '' : g.home.score}</span>
          </div>
        </button>
      `;
    }).join('') + (games.length > 45
      ? `<button class="ticker-card" id="tickerOpenMoreBtn" style="justify-content:center;align-items:center;min-width:130px;color:#7dd3fc;"><strong>+${games.length - 45} more</strong><span style="font-size:11px;color:var(--text-secondary);">Open Game Finder</span></button>`
      : '');

    wrap.querySelectorAll('.ticker-card[data-gid]').forEach(btn => {
      btn.addEventListener('click', () => selectGame(btn.dataset.gid));
    });
    document.getElementById('tickerOpenMoreBtn')?.addEventListener('click', openGameFinder);
  }

  function resetFilters() {
    state.searchQuery = '';
    state.statusFilter = 'all';
    state.confFilter = 'all';
    state.networkFilter = 'all';
    syncFilterUI();
    applyDelayedRender();
  }

  async function selectGame(gameId, switchToGamecast = false) {
    if (switchToGamecast && state.layoutMode === 'redzone') {
      setLayoutMode('gamecast');
    }
    state.selectedGameId = gameId;
    state.selectedDriveId = '__current__';
    state.highlightedPlayId = null;
    state.lastScores = { away: null, home: null };
    await pollData();
  }

  // ======================== RENDERING: GAMECAST & TV ========================

  function renderTimeoutPips(containerId, remaining, show) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!show) {
      el.innerHTML = '';
      return;
    }
    const count = Math.max(0, Math.min(3, Number(remaining ?? 3)));
    el.innerHTML = [0, 1, 2].map(i => `<span class="timeout-pip ${i < count ? '' : 'used'}"></span>`).join('');
  }

  function renderGamecast(summary) {
    const g = summary.game;
    if (!g) return;

    const away = g.away;
    const home = g.home;
    const sit = g.situation;
    const isLive = g.status?.state === 'in';
    const bball = g.sportType === 'basketball' || isBasketball();
    const baseball = g.sportType === 'baseball' || isBaseball();
    const football = !bball && !baseball;

    // Scorebug Away
    document.getElementById('sbAwayStripe').style.background = away.color;
    const awayLogo = document.getElementById('sbAwayLogo');
    awayLogo.src = away.logo || '';
    awayLogo.alt = away.displayName;
    const awayRankEl = document.getElementById('sbAwayRank');
    if (away.rank) {
      awayRankEl.textContent = `#${away.rank}`;
      awayRankEl.classList.remove('hidden');
    } else {
      awayRankEl.classList.add('hidden');
    }
    document.getElementById('sbAwayAbbr').textContent = away.abbreviation;
    const awaySub = [away.record, away.conference].filter(Boolean).join(' · ');
    document.getElementById('sbAwayRecord').textContent = awaySub;
    document.getElementById('sbAwayPoss').classList.toggle('hidden', bball || !(isLive && sit?.possessionSide === 'away'));
    renderTimeoutPips('sbAwayTimeouts', sit?.awayTimeouts ?? away.timeouts, football);

    const awayFavBtn = document.getElementById('sbAwayFavBtn');
    const awayIsFav = isFavoriteTeam(away.id);
    awayFavBtn.textContent = awayIsFav ? '★' : '☆';
    awayFavBtn.classList.toggle('is-fav', awayIsFav);
    awayFavBtn.onclick = () => toggleFavoriteTeam(away);

    // Scorebug Home
    document.getElementById('sbHomeStripe').style.background = home.color;
    const homeLogo = document.getElementById('sbHomeLogo');
    homeLogo.src = home.logo || '';
    homeLogo.alt = home.displayName;
    const homeRankEl = document.getElementById('sbHomeRank');
    if (home.rank) {
      homeRankEl.textContent = `#${home.rank}`;
      homeRankEl.classList.remove('hidden');
    } else {
      homeRankEl.classList.add('hidden');
    }
    document.getElementById('sbHomeAbbr').textContent = home.abbreviation;
    const homeSub = [home.record, home.conference].filter(Boolean).join(' · ');
    document.getElementById('sbHomeRecord').textContent = homeSub;
    document.getElementById('sbHomePoss').classList.toggle('hidden', bball || !(isLive && sit?.possessionSide === 'home'));
    renderTimeoutPips('sbHomeTimeouts', sit?.homeTimeouts ?? home.timeouts, football);

    const homeFavBtn = document.getElementById('sbHomeFavBtn');
    const homeIsFav = isFavoriteTeam(home.id);
    homeFavBtn.textContent = homeIsFav ? '★' : '☆';
    homeFavBtn.classList.toggle('is-fav', homeIsFav);
    homeFavBtn.onclick = () => toggleFavoriteTeam(home);

    // Score flash
    const awayScoreEl = document.getElementById('sbAwayScore');
    const homeScoreEl = document.getElementById('sbHomeScore');
    if (state.lastScores.away !== null && state.lastScores.away !== away.score) {
      awayScoreEl.classList.add('score-flash');
      setTimeout(() => awayScoreEl.classList.remove('score-flash'), 1400);
    }
    if (state.lastScores.home !== null && state.lastScores.home !== home.score) {
      homeScoreEl.classList.add('score-flash');
      setTimeout(() => homeScoreEl.classList.remove('score-flash'), 1400);
    }
    awayScoreEl.textContent = String(away.score);
    homeScoreEl.textContent = String(home.score);
    state.lastScores = { away: away.score, home: home.score };

    // Center Clock & Situation
    const periodEl = document.getElementById('sbPeriod');
    const clockEl = document.getElementById('sbClock');
    if (isLive) {
      if (baseball) {
        periodEl.textContent = (g.status.shortDetail || `INN ${g.status.period}`).toUpperCase();
        clockEl.textContent = sit ? `${sit.balls}-${sit.strikes}` : '';
      } else if (g.status.isHalftime) {
        periodEl.textContent = 'HALF';
        clockEl.textContent = '';
      } else if (state.sport === 'ncaam') {
        const hLabels = ['', '1ST HALF', '2ND HALF', 'OT', '2OT', '3OT'];
        periodEl.textContent = hLabels[g.status.period] || `P${g.status.period}`;
        clockEl.textContent = g.status.clock || '0:00';
      } else {
        const qLabels = ['', '1ST', '2ND', '3RD', '4TH', 'OT', '2OT'];
        periodEl.textContent = qLabels[g.status.period] || `Q${g.status.period}`;
        clockEl.textContent = g.status.clock || '0:00';
      }
    } else {
      const isFinal = g.status.state === 'post';
      periodEl.textContent = isFinal ? 'FINAL' : 'PRE';
      clockEl.textContent = isFinal ? (g.status.detail && !/^final$/i.test(g.status.detail) ? g.status.detail.replace(/^final\/?/i, '') : '') : (g.status.shortDetail || '');
    }

    const rzEl = document.getElementById('sbRedzone');
    if (baseball && isLive && sit?.isRedZone) {
      rzEl.textContent = 'RISP';
      rzEl.classList.remove('hidden');
    } else if (football && isLive && sit?.isRedZone) {
      rzEl.textContent = 'RED ZONE';
      rzEl.classList.remove('hidden');
    } else {
      rzEl.classList.add('hidden');
    }

    const downDistEl = document.getElementById('sbDownDist');
    if (baseball) {
      if (isLive && sit) {
        downDistEl.textContent = `${sit.outs} Out${sit.outs === 1 ? '' : 's'}${sit.batter?.name ? ' · AB: ' + sit.batter.name : ''}`;
      } else if (g.status.state === 'post') {
        downDistEl.textContent = `${away.shortDisplayName} at ${home.shortDisplayName}`;
      } else {
        downDistEl.textContent = g.odds?.details || g.status.detail || 'Scheduled';
      }
    } else if (bball) {
      const confLine = (g.conferences || []).join(' vs ');
      if (isLive) {
        downDistEl.textContent = confLine || g.status.detail || 'LIVE';
      } else if (g.status.state === 'post') {
        downDistEl.textContent = confLine || `${away.shortDisplayName} at ${home.shortDisplayName}`;
      } else {
        downDistEl.textContent = g.odds?.details ? `${g.odds.details}${confLine ? ' · ' + confLine : ''}` : (confLine || g.status.detail || 'Scheduled');
      }
    } else {
      const bowlNote = (state.sport === 'ncaaf' && g.week && !/^Week\s+\d+/i.test(g.week)) ? g.week : '';
      if (isLive && sit?.downDistanceText) {
        downDistEl.textContent = sit.downDistanceText;
      } else if (isLive && g.status.isHalftime) {
        downDistEl.textContent = 'HALFTIME';
      } else if (g.status.state === 'post') {
        downDistEl.textContent = bowlNote || `${away.shortDisplayName} at ${home.shortDisplayName}`;
      } else {
        const preParts = [bowlNote, g.odds?.details || (!bowlNote ? (g.status.detail || 'Scheduled') : '')].filter(Boolean);
        downDistEl.textContent = preParts.join(' · ') || g.status.detail || 'Scheduled';
      }
    }

    // Broadcast Network + Quick Local Tune + MLB.TV Direct Game Feeds
    const broadcasts = g.broadcasts || [];
    const bcChip = document.getElementById('sbBroadcast');
    const quickTuneBtn = document.getElementById('quickTuneBtn');
    const mlbFeedsEl = document.getElementById('sbMlbTvFeeds');

    window.MediaController.updateGameBroadcasts(broadcasts, g);

    let matched = null;
    if (broadcasts.length || g.mlbTv || g.espnWatch) {
      if (broadcasts.length) {
        bcChip.textContent = broadcasts.join(' / ');
        bcChip.classList.remove('hidden');
      } else {
        bcChip.classList.add('hidden');
      }

      matched = window.MediaController.findBestMatchForBroadcasts(broadcasts, g);
      quickTuneBtn.classList.remove('hidden');
      quickTuneBtn.textContent = matched
        ? (matched.isGoogleTv
            ? `${matched.captureLabel || 'TV'} · ${matched.name}`
            : (matched.isExternal ? `Watch on ${matched.name} ↗` : `Tune ${matched.name}`))
        : `Tune ${broadcasts[0] || (g.espnWatch ? g.espnWatch.network : 'MLB.TV')}`;
      quickTuneBtn.title = matched?.isGoogleTv
        ? (matched.directUrl
            ? `Direct 1-click launch (${matched.name}) on Google TV Streamer & tune ${matched.captureLabel || 'Capture Channel'} — zero menu navigation`
            : `Launch ${matched.name} on Google TV Streamer & tune ${matched.captureLabel || 'Capture Channel'}`)
        : (matched?.isExternal
            ? `Open ${matched.name} for ${broadcasts.join(' / ') || g.shortName}`
            : `Tune matching local channel for ${broadcasts.join(' / ')}`);
      quickTuneBtn.onclick = () => window.MediaController.tuneMatchingChannel(broadcasts, null, g);
    } else {
      bcChip.classList.add('hidden');
      quickTuneBtn.classList.add('hidden');
    }

    if (mlbFeedsEl) {
      const chips = [];
      const armed = window.MediaController.isLiveAutoTuneArmed(g.id);
      const isPregame = g.status?.state === 'pre';
      const hasLiveDirect = Boolean(g.mlbTv?.isLive || g.espnWatch?.isLive);

      if (g.sport === 'mlb' && g.mlbTv) {
        const mlbTv = g.mlbTv;
        const enFeeds = (mlbTv.feeds || []).filter(f => f.language === 'en').slice(0, 2);
        const feedsToShow = enFeeds.length ? enFeeds : (mlbTv.feeds || []).slice(0, 2);
        if (feedsToShow.length) {
          chips.push(...feedsToShow.map(f => `
            <button class="mlbtv-feed-btn ${f.isLive ? 'is-live' : ''}" data-sb-mlbtv-feed="${esc(f.id)}" title="Direct link to ${esc(f.name)} (${esc(f.homeAway || 'TV')}) on MLB.TV">
              ${f.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}MLB.TV ${esc(f.callSign || f.homeAway || 'Feed')}${f.homeAway ? ` (${esc(f.homeAway)})` : ''}
            </button>
          `));
        } else {
          chips.push(`<button class="mlbtv-feed-btn ${mlbTv.isLive ? 'is-live' : ''}" data-sb-mlbtv-feed="" title="Open MLB.TV game feed directly">${mlbTv.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}MLB.TV ${mlbTv.isLive ? 'LIVE' : 'Hub'}</button>`);
        }
      }

      if (g.espnWatch?.tvUrl) {
        const ew = g.espnWatch;
        chips.push(`
          <button class="mlbtv-feed-btn ${ew.isLive ? 'is-live' : ''}" id="sbEspnDirectBtn" title="Direct 1-click jump straight into ${esc(ew.title || g.shortName || 'game')} inside the ESPN app (bypasses menus)">
            ${ew.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}⚡ ${esc(ew.network || 'ESPN')} Direct${ew.isLive ? ' · LIVE' : ''}
          </button>
        `);
      }

      if (!hasLiveDirect && isPregame && (g.mlbTv || g.espnWatch || matched)) {
        chips.push(`<button class="mlbtv-auto-btn ${armed ? 'armed' : ''}" id="sbLiveAutoTuneBtn" title="Automatically launch this game's direct feed or channel the moment it goes live">${armed ? '✓ Auto-Tune Armed' : '🔔 Auto-Tune When Live'}</button>`);
      }

      if (chips.length) {
        mlbFeedsEl.innerHTML = chips.join('');
        mlbFeedsEl.classList.remove('hidden');

        mlbFeedsEl.querySelectorAll('[data-sb-mlbtv-feed]').forEach(btn => {
          btn.onclick = () => window.MediaController.launchMlbTvFeed(g, btn.dataset.sbMlbtvFeed || null);
        });
        const sbEspn = document.getElementById('sbEspnDirectBtn');
        if (sbEspn) {
          sbEspn.onclick = () => window.MediaController.launchEspnWatchGame(g);
        }
        const sbAuto = document.getElementById('sbLiveAutoTuneBtn');
        if (sbAuto) {
          sbAuto.onclick = () => {
            window.MediaController.toggleLiveAutoTune(g);
            renderGamecast();
          };
        }
      } else {
        mlbFeedsEl.innerHTML = '';
        mlbFeedsEl.classList.add('hidden');
      }
    }

    const venueEl = document.getElementById('sbVenue');
    const rawWeather = String(g.weather?.displayValue || '').trim();
    const cleanWeather = rawWeather && /[a-zA-Z]/.test(rawWeather) ? rawWeather : '';
    const tempPart = g.weather?.temperature !== null && g.weather?.temperature !== undefined && !cleanWeather.includes('°')
      ? `${g.weather.temperature}°F`
      : '';
    const weatherCombined = [tempPart, cleanWeather].filter(Boolean).join(' · ');
    venueEl.textContent = g.venue?.name
      ? `${g.venue.name}${weatherCombined ? ' · ' + weatherCombined : ''}`
      : weatherCombined;

    // Drives (Football), Periods/Halves (Basketball), or Innings (Baseball)
    const allDrives = [];
    if (summary.drives?.current) {
      allDrives.push({
        key: '__current__',
        label: football
          ? `Current: ${summary.drives.current.teamAbbr} (${summary.drives.current.description})`
          : `${summary.drives.current.teamAbbr} (${summary.drives.current.description})`,
        drive: summary.drives.current
      });
    }
    (summary.drives?.previous || []).forEach((d, idx) => {
      allDrives.push({
        key: d.id || `prev-${idx}`,
        label: football ? `${d.teamAbbr || 'Drive'} · ${d.result || d.description}` : `${d.teamAbbr} (${d.description})`,
        drive: d
      });
    });

    const selectedEntry = allDrives.find(d => d.key === state.selectedDriveId) || allDrives[0] || null;
    const activeDrive = selectedEntry?.drive || null;

    // Render Hero Field / Basketball Court / Baseball Diamond / Hockey Rink / Soccer Pitch
    const heroContainer = document.getElementById('heroFieldContainer');
    const hockey = g.sportType === 'hockey' || isHockey();
    const soccer = g.sportType === 'soccer' || isSoccer();
    heroContainer.classList.toggle('is-basketball', bball);
    if (hockey && window.RinkRenderer) {
      window.RinkRenderer.renderHeroRink(heroContainer, g, activeDrive, state.highlightedPlayId);
    } else if (soccer && window.PitchRenderer) {
      window.PitchRenderer.renderHeroPitch(heroContainer, g, activeDrive, state.highlightedPlayId);
    } else if (baseball) {
      window.DiamondRenderer.renderHeroDiamond(heroContainer, g, activeDrive, state.highlightedPlayId);
    } else if (bball) {
      window.CourtRenderer.renderHeroCourt(heroContainer, g, activeDrive, state.highlightedPlayId);
    } else {
      window.FieldRenderer.renderHeroField(heroContainer, g, activeDrive, state.highlightedPlayId);
    }

    // Event Banner
    const latestPlay = summary.drives?.current?.plays?.slice(-1)[0];
    const banner = document.getElementById('fieldEventBanner');
    if (football && latestPlay && (latestPlay.playKind === 'touchdown' || latestPlay.playKind === 'turnover' || latestPlay.playKind === 'field_goal')) {
      const kicker = latestPlay.playKind === 'touchdown' ? 'TOUCHDOWN'
        : latestPlay.playKind === 'field_goal' ? 'FIELD GOAL'
        : 'TURNOVER';
      document.getElementById('bannerKicker').textContent = kicker;
      document.getElementById('bannerDetail').textContent = latestPlay.text.slice(0, 96);
      banner.classList.remove('hidden');
    } else if (bball && isLive && latestPlay && latestPlay.playKind === 'three_pt') {
      document.getElementById('bannerKicker').textContent = '3-POINTER';
      document.getElementById('bannerDetail').textContent = latestPlay.text.slice(0, 96);
      banner.classList.remove('hidden');
    } else if (baseball && isLive && latestPlay && latestPlay.playKind === 'home_run') {
      document.getElementById('bannerKicker').textContent = 'HOME RUN';
      document.getElementById('bannerDetail').textContent = latestPlay.text.slice(0, 96);
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    // Last Play & Linescore
    const lastText = sit?.lastPlayText || latestPlay?.text || (g.status.state === 'pre' ? `Scheduled: ${g.status.detail}` : 'Game complete.');
    document.getElementById('lastPlayText').textContent = lastText;
    renderLinescoreMini(away, home, bball, baseball);

    renderPlayByPlay(allDrives, selectedEntry, bball, baseball);
    renderWinProbAndScoring(summary);
    renderTeamStats(summary.teamStats, away, home);
    renderLeaders(summary.leaders, away, home);
  }

  function renderLinescoreMini(away, home, bball, baseball) {
    const el = document.getElementById('linescoreMini');
    if (baseball) {
      const inns = Math.max(9, away.linescores?.length || 0, home.linescores?.length || 0);
      const startIdx = Math.max(0, inns - 6);
      const cols = [];
      for (let i = startIdx; i < inns; i++) cols.push(i);
      const rowInns = (ls) => cols.map(i => `<td>${ls?.[i] !== undefined ? ls[i] : '·'}</td>`).join('');
      el.innerHTML = `
        <table class="linescore-table">
          <thead>
            <tr><th></th>${cols.map(i => `<th>${i + 1}</th>`).join('')}<th>R</th><th>H</th><th>E</th></tr>
          </thead>
          <tbody>
            <tr><td class="ls-team">${esc(away.abbreviation)}</td>${rowInns(away.linescores)}<td class="ls-total">${away.score}</td><td>${away.hits ?? 0}</td><td>${away.errors ?? 0}</td></tr>
            <tr><td class="ls-team">${esc(home.abbreviation)}</td>${rowInns(home.linescores)}<td class="ls-total">${home.score}</td><td>${home.hits ?? 0}</td><td>${home.errors ?? 0}</td></tr>
          </tbody>
        </table>
      `;
      return;
    }

    const isHalves = state.sport === 'ncaam';
    const basePeriods = isHalves ? 2 : 4;
    const pCount = Math.max(basePeriods, away.linescores?.length || basePeriods, home.linescores?.length || basePeriods);
    const headers = Array.from({ length: pCount }, (_, i) => {
      if (isHalves) return i < 2 ? `${i + 1}H` : `OT${i - 1 || ''}`;
      return i < 4 ? `Q${i + 1}` : `OT${i - 3 || ''}`;
    });
    const rowCells = (ls) => Array.from({ length: pCount }, (_, i) => `<td>${ls?.[i] ?? 0}</td>`).join('');

    el.innerHTML = `
      <table class="linescore-table">
        <thead>
          <tr><th></th>${headers.map(h => `<th>${h}</th>`).join('')}<th>T</th></tr>
        </thead>
        <tbody>
          <tr><td class="ls-team">${esc(away.abbreviation)}</td>${rowCells(away.linescores)}<td class="ls-total">${away.score}</td></tr>
          <tr><td class="ls-team">${esc(home.abbreviation)}</td>${rowCells(home.linescores)}<td class="ls-total">${home.score}</td></tr>
        </tbody>
      </table>
    `;
  }

  function renderPlayByPlay(allDrives, selectedEntry, bball, baseball) {
    const select = document.getElementById('driveSelect');
    const summaryStrip = document.getElementById('driveSummaryStrip');
    const listEl = document.getElementById('pbpList');

    if (!allDrives.length) {
      select.innerHTML = `<option>${baseball ? 'No innings yet' : bball ? 'No plays yet' : 'No drives yet'}</option>`;
      summaryStrip.textContent = baseball
        ? 'At-bats will appear once first pitch is thrown.'
        : bball ? 'Shot chart and plays will appear once tipoff begins.' : 'Drives will appear once kickoff begins.';
      listEl.innerHTML = '';
      return;
    }

    select.innerHTML = allDrives.map(d =>
      `<option value="${esc(d.key)}" ${d.key === selectedEntry?.key ? 'selected' : ''}>${esc(d.label)}</option>`
    ).join('');

    const drive = selectedEntry?.drive;
    summaryStrip.textContent = drive
      ? `${drive.teamAbbr || ''} · ${drive.description || ''}${!bball && !baseball && drive.result ? ' · Result: ' + drive.result : ''}`
      : '';

    const plays = [...(drive?.plays || [])].reverse().slice(0, 120);
    if (!plays.length) {
      listEl.innerHTML = `<div style="padding:16px;color:var(--text-muted);font-size:12px;">No plays recorded yet.</div>`;
      return;
    }

    listEl.innerHTML = plays.map(p => {
      const isHighlighted = p.id === state.highlightedPlayId;
      let badgeText = '';
      let yClass = '';
      if (baseball) {
        badgeText = p.scoringPlay ? `+${p.scoreValue || 1} RUN` : (p.typeText || '');
        yClass = p.scoringPlay ? 'pos' : (p.playKind === 'strikeout' ? 'neg' : '');
      } else if (bball) {
        badgeText = p.scoringPlay ? `+${p.scoreValue || 2} PT` : (p.shootingPlay ? 'MISS' : (p.typeText || ''));
        yClass = p.scoringPlay ? 'pos' : (p.playKind === 'turnover' ? 'neg' : '');
      } else {
        badgeText = p.statYardage !== 0 ? `${p.statYardage > 0 ? '+' : ''}${p.statYardage} YD` : (p.typeText || '');
        yClass = p.statYardage > 0 ? 'pos' : (p.statYardage < 0 ? 'neg' : '');
      }

      const periodPrefix = baseball
        ? (p.clock || `Inn ${p.period}`)
        : (state.sport === 'ncaam' ? (p.period <= 2 ? `${p.period}H` : `OT`) : `Q${p.period}`);
      const cls = [
        'pbp-item',
        isHighlighted ? 'highlighted' : '',
        p.scoringPlay ? 'is-score' : '',
        p.playKind === 'turnover' ? 'is-turnover' : ''
      ].filter(Boolean).join(' ');

      return `
        <div class="${cls}" data-play-id="${esc(p.id)}">
          <div class="pbp-meta">
            <span>${esc(periodPrefix)}${!baseball && p.clock ? ' · ' + esc(p.clock) : ''}${p.downDistanceText ? ' · ' + esc(p.downDistanceText) : ''}</span>
            <span class="pbp-yards ${yClass}">${esc(badgeText)}</span>
          </div>
          <div class="pbp-text">${esc(p.text)}</div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.pbp-item').forEach(item => {
      item.addEventListener('click', () => {
        const pid = item.dataset.playId;
        state.highlightedPlayId = state.highlightedPlayId === pid ? null : pid;
        if (state.summary) renderGamecast(state.summary);
      });
    });
  }

  function renderWinProbAndScoring(summary) {
    const wp = summary.winProbability || [];
    const away = summary.game.away;
    const home = summary.game.home;

    const latestWp = wp[wp.length - 1];
    const homePct = latestWp ? Math.round(latestWp.homeWinPct * 100) : 50;
    const awayPct = 100 - homePct;

    document.getElementById('wpAwayLabel').textContent = `${away.abbreviation} ${awayPct}%`;
    document.getElementById('wpHomeLabel').textContent = `${home.abbreviation} ${homePct}%`;
    window.FieldRenderer.renderWinProbChart(document.getElementById('winprobChart'), wp, away, home);

    const sList = document.getElementById('scoringList');
    const plays = [...(summary.scoringPlays || [])].reverse();
    if (!plays.length) {
      sList.innerHTML = `<div style="font-size:12px;color:var(--text-muted);padding:12px 0;">No scoring plays yet.</div>`;
      return;
    }

    const pTag = (p) => state.sport === 'ncaam' ? (p <= 2 ? `${p}H` : 'OT') : `Q${p}`;
    sList.innerHTML = plays.map(sp => `
      <div class="scoring-item" style="border-left-color:${esc(sp.teamColor || '#f5c518')}">
        <div>
          <div class="scoring-meta">${pTag(sp.period)} ${esc(sp.clock)} · ${esc(sp.teamAbbr)} · ${away.abbreviation} ${sp.awayScore} - ${home.abbreviation} ${sp.homeScore}</div>
          <div>${esc(sp.text)}</div>
        </div>
      </div>
    `).join('');
  }

  function renderTeamStats(stats, away, home) {
    const grid = document.getElementById('teamStatsGrid');
    if (!stats || !stats.length) {
      grid.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">Team statistics will populate once the game starts.</div>`;
      return;
    }

    grid.innerHTML = stats.map(s => {
      const aNum = parseFloat(String(s.away).replace(/[^0-9.]/g, ''));
      const hNum = parseFloat(String(s.home).replace(/[^0-9.]/g, ''));
      let aPct = 50;
      if (Number.isFinite(aNum) && Number.isFinite(hNum) && (aNum + hNum) > 0) {
        aPct = Math.max(8, Math.min(92, (aNum / (aNum + hNum)) * 100));
      }
      return `
        <div class="stat-row-card">
          <div class="stat-row-top">
            <span>${esc(s.away)}</span>
            <span class="stat-label">${esc(s.label)}</span>
            <span>${esc(s.home)}</span>
          </div>
          <div class="stat-bar-track">
            <div style="width:${aPct}%;background:${esc(away.color)};"></div>
            <div style="width:${100 - aPct}%;background:${esc(home.color)};"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderLeaders(leaders, away, home) {
    const grid = document.getElementById('gameLeadersGrid');
    if (!leaders || !leaders.length) {
      grid.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">Individual game leaders will appear once stats are logged.</div>`;
      return;
    }

    const renderSide = (entry, abbr) => {
      if (!entry) return '';
      const img = entry.headshot
        ? `<img class="leader-avatar" src="${esc(entry.headshot)}" alt="${esc(entry.name)}" />`
        : `<div class="leader-avatar" style="display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;">${esc(abbr)}</div>`;
      return `
        <div class="leader-entry">
          ${img}
          <div>
            <div class="leader-name">${esc(entry.name)} <span style="color:var(--text-muted);font-weight:500;">(${esc(abbr)})</span></div>
            <div class="leader-stats">${esc(entry.stats)}</div>
          </div>
        </div>
      `;
    };

    grid.innerHTML = leaders.map(l => `
      <div class="leader-card">
        <div class="leader-cat">${esc(l.category)}</div>
        ${renderSide(l.away, away.abbreviation)}
        ${renderSide(l.home, home.abbreviation)}
      </div>
    `).join('');
  }

  // ======================== VIEW 2: MULTI-GAME / REDZONE WALL ========================

  function renderRedZoneWall(sb) {
    const grid = document.getElementById('redzoneGrid');
    const countEl = document.getElementById('redzoneCount');
    const bball = isBasketball();
    const baseball = isBaseball();

    let games = getFilteredAndSortedGames(sb.games || []);
    const liveCount = (sb.games || []).filter(g => g.status?.state === 'in').length;
    const rzCount = (sb.games || []).filter(g => g.status?.state === 'in' && g.situation?.isRedZone).length;
    countEl.textContent = `${liveCount} Live · ${games.length} Shown${!bball && !baseball && rzCount ? ` · ${rzCount} in Red Zone` : ''}`;

    if (state.rzOnlyLive) games = games.filter(g => g.status?.state !== 'post');
    if (state.rzOnlyFavs) games = games.filter(g => isFavoriteGame(g));

    if (!games.length) {
      grid.innerHTML = `<div style="color:var(--text-secondary);padding:20px;">No games match your filters. Adjust search/division filters, add ★ Favorite Teams, or switch to SIM mode.</div>`;
      return;
    }

    grid.innerHTML = games.slice(0, 36).map(g => {
      const isLive = g.status?.state === 'in';
      const isRz = Boolean(!bball && !baseball && isLive && g.situation?.isRedZone);
      const isFav = isFavoriteGame(g);
      const net = (g.broadcasts || [])[0] || '';
      const confTag = (g.conferences || []).slice(0, 2).join(' · ');
      const wallMatch = (net || g.mlbTv) ? window.MediaController.findBestMatchForBroadcasts(g.broadcasts || [], g) : null;
      const wallBtnLabel = wallMatch?.isGoogleTv
        ? `${wallMatch.captureLabel || 'TV'} · ${wallMatch.name}`
        : (wallMatch?.isExternal ? `${wallMatch.name} ↗` : `Tune ${net || 'MLB.TV'}`);
      const wallBtnTitle = wallMatch?.isGoogleTv
        ? `Launch ${wallMatch.name} on Google TV Streamer & tune ${wallMatch.captureLabel || 'Capture Ch'}`
        : (wallMatch?.isExternal ? `Open ${wallMatch.name}` : `Tune local ${net} channel`);

      return `
        <article class="rz-card ${isRz ? 'is-redzone' : ''} ${isFav ? 'is-favorite' : ''}" data-rz-gid="${esc(g.id)}">
          <div class="rz-card-head">
            <div class="rz-teams">
              <span class="rz-team-chip">
                ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
                ${g.away.rank ? `<span class="ticker-rank">#${g.away.rank}</span>` : ''}
                ${esc(g.away.abbreviation)} ${g.status?.state === 'pre' ? '' : g.away.score}
              </span>
              <span style="color:var(--text-muted);font-size:14px;">@</span>
              <span class="rz-team-chip">
                ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
                ${g.home.rank ? `<span class="ticker-rank">#${g.home.rank}</span>` : ''}
                ${esc(g.home.abbreviation)} ${g.status?.state === 'pre' ? '' : g.home.score}
              </span>
            </div>
            <div class="rz-clock-wrap">
              <span>${isFav ? '<span class="ticker-fav-star">★</span> ' : ''}${isRz ? '<span class="ticker-rz">RED ZONE</span> ' : ''}${esc(g.status?.shortDetail || '')}</span>
              <span class="rz-down">${esc((!bball ? g.situation?.shortDownDistanceText : confTag) || net)}</span>
            </div>
          </div>

          <div class="rz-minifield ${bball ? 'is-basketball' : ''}">
            ${isHockey() && window.RinkRenderer ? window.RinkRenderer.renderMiniRinkHtml(g) : isSoccer() && window.PitchRenderer ? window.PitchRenderer.renderMiniPitchHtml(g) : baseball ? window.DiamondRenderer.renderMiniDiamondHtml(g) : bball ? window.CourtRenderer.renderMiniCourtHtml(g) : window.FieldRenderer.renderMiniFieldHtml(g)}
          </div>

          <div class="rz-card-foot">
            <div class="rz-last-play" title="${esc(g.situation?.lastPlayText || '')}">
              ${esc(g.situation?.lastPlayText || (net ? `TV: ${net}` : g.status?.detail || ''))}
            </div>
            <div class="rz-actions">
              ${(net || g.mlbTv) ? `<button class="ch-btn" data-rz-tune="${esc(g.id)}" title="${esc(wallBtnTitle)}">${esc(wallBtnLabel)}</button>` : ''}
              <button class="ch-btn" data-rz-open="${esc(g.id)}">Gamecast</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-rz-open]').forEach(btn => {
      btn.addEventListener('click', () => selectGame(btn.dataset.rzOpen, true));
    });
    grid.querySelectorAll('[data-rz-tune]').forEach(btn => {
      btn.addEventListener('click', () => {
        const game = (state.scoreboard?.games || []).find(g => g.id === btn.dataset.rzTune);
        if (game) {
          const m = window.MediaController.findBestMatchForBroadcasts(game.broadcasts || [], game);
          if (m && !m.isExternal) {
            window.MediaController.setPipMode(true);
          }
          window.MediaController.tuneMatchingChannel(game.broadcasts || [], null, game);
        }
      });
    });
  }

  // ======================== FULL-SLATE GAME FINDER MODAL ========================

  function openGameFinder() {
    document.getElementById('gameFinderModal').classList.remove('hidden');
    document.getElementById('gameFinderTitle').textContent = `Browse ${SPORT_LABELS[state.sport]} Games`;
    syncFilterUI();
    renderGameFinder();
    document.getElementById('finderSearchInput')?.focus();
  }

  function closeGameFinder() {
    document.getElementById('gameFinderModal').classList.add('hidden');
  }

  function renderGameFinder() {
    const body = document.getElementById('gameFinderBody');
    const countEl = document.getElementById('finderResultCount');
    const allGames = state.scoreboard?.games || [];
    const games = getFilteredAndSortedGames(allGames);

    countEl.textContent = `Showing ${games.length} of ${allGames.length} games`;

    if (!games.length) {
      body.innerHTML = `
        <div style="text-align:center;padding:36px 16px;color:var(--text-secondary);">
          <p style="margin:0 0 10px;">No games match your filters on ${getDateDisplayLabel()}'s slate.</p>
          <button class="btn-ghost-sm" id="finderResetBtn">Reset Filters</button>
        </div>
      `;
      document.getElementById('finderResetBtn')?.addEventListener('click', resetFilters);
      return;
    }

    // Group games clearly for fast visual scanning across 100+ NCAA games
    const groups = [
      { key: 'fav', title: '★ Your Favorite Teams', isFavGroup: true, items: [] },
      { key: 'live', title: 'Live Now', isFavGroup: false, items: [] },
      { key: 'ranked', title: 'Top 25 Ranked Matchups', isFavGroup: false, items: [] },
      { key: 'pre', title: 'Upcoming Games', isFavGroup: false, items: [] },
      { key: 'post', title: 'Final', isFavGroup: false, items: [] }
    ];

    for (const g of games) {
      if (isFavoriteGame(g)) groups[0].items.push(g);
      else if (g.status?.state === 'in') groups[1].items.push(g);
      else if (g.isRanked && g.status?.state === 'pre') groups[2].items.push(g);
      else if (g.status?.state === 'pre') groups[3].items.push(g);
      else groups[4].items.push(g);
    }

    const renderTeamLine = (team, score, isPre, gid, side) => {
      const fav = isFavoriteTeam(team.id);
      return `
        <div class="finder-team-row">
          <div class="finder-team-left">
            ${team.logo ? `<img src="${esc(team.logo)}" alt="" />` : ''}
            ${team.rank ? `<span class="ticker-rank">#${team.rank}</span>` : ''}
            <span class="finder-team-name">${esc(team.shortDisplayName || team.displayName)}</span>
            ${team.record ? `<span class="finder-team-rec">${esc(team.record)}</span>` : ''}
          </div>
          <div class="finder-team-right">
            <button class="star-btn ${fav ? 'is-fav' : ''}" data-star-gid="${esc(gid)}" data-star-side="${side}" title="Star / Unstar ${esc(team.shortDisplayName)}">${fav ? '★' : '☆'}</button>
            ${isPre ? '' : `<span class="finder-score">${score}</span>`}
          </div>
        </div>
      `;
    };

    body.innerHTML = groups.filter(gr => gr.items.length > 0).map(gr => `
      <section>
        <h3 class="finder-group-title ${gr.isFavGroup ? 'is-fav-group' : ''}">
          <span>${gr.title}</span>
          <span style="font-family:var(--font-mono);font-size:11px;font-weight:600;">${gr.items.length}</span>
        </h3>
        <div class="finder-group-grid">
          ${gr.items.map(g => {
            const isSelected = g.id === state.selectedGameId;
            const isFav = isFavoriteGame(g);
            const isLive = g.status?.state === 'in';
            const isPre = g.status?.state === 'pre';
            const net = (g.broadcasts || []).slice(0, 2).join(' / ');
            const conf = (g.conferences || []).slice(0, 2).join(' · ');
            return `
              <div class="finder-card ${isSelected ? 'selected' : ''} ${isFav ? 'is-favorite' : ''}" data-pick-gid="${esc(g.id)}">
                <div class="finder-card-top">
                  <span class="${isLive ? 'ticker-state-live' : ''}">${esc(g.status?.shortDetail || '')}</span>
                  <div style="display:flex;gap:5px;align-items:center;">
                    ${conf ? `<span class="finder-conf-tag">${esc(conf)}</span>` : ''}
                    ${net ? `<span class="broadcast-chip">${esc(net)}</span>` : ''}
                  </div>
                </div>
                ${renderTeamLine(g.away, g.away.score, isPre, g.id, 'away')}
                ${renderTeamLine(g.home, g.home.score, isPre, g.id, 'home')}
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `).join('');

    body.querySelectorAll('.finder-card[data-pick-gid]').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.star-btn')) return;
        selectGame(card.dataset.pickGid, true);
        closeGameFinder();
      });
    });

    body.querySelectorAll('.star-btn[data-star-gid]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const game = allGames.find(g => g.id === btn.dataset.starGid);
        if (!game) return;
        const team = btn.dataset.starSide === 'away' ? game.away : game.home;
        toggleFavoriteTeam(team);
      });
    });
  }

  // ======================== FAVORITE TEAMS MANAGER MODAL ========================

  async function openFavoritesModal() {
    state.favModalSport = state.sport;
    state.favSearchQuery = '';
    state.favConfFilter = 'all';
    document.getElementById('favTeamSearchInput').value = '';
    document.getElementById('favoritesModal').classList.remove('hidden');
    await switchFavoritesModalSport(state.favModalSport);
    document.getElementById('favTeamSearchInput')?.focus();
  }

  function closeFavoritesModal() {
    document.getElementById('favoritesModal').classList.add('hidden');
  }

  async function switchFavoritesModalSport(sport) {
    state.favModalSport = sport;
    state.favConfFilter = 'all';
    document.querySelectorAll('.fav-sport-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.favSport === sport);
    });

    const grid = document.getElementById('favTeamsGrid');
    if (!state.teamsDirectoryCache.has(sport)) {
      grid.innerHTML = `<div class="ticker-loading">Loading ${SPORT_LABELS[sport]} team directory...</div>`;
      try {
        const res = await fetch(`/api/sports/${sport}/teams`);
        if (res.ok) {
          const data = await res.json();
          state.teamsDirectoryCache.set(sport, data);
        }
      } catch (err) {
        grid.innerHTML = `<div class="ticker-loading" style="color:#f87171;">Failed loading teams: ${esc(err.message)}</div>`;
        return;
      }
    }

    const dir = state.teamsDirectoryCache.get(sport) || { teams: [], conferences: [] };
    const confSelect = document.getElementById('favTeamConfSelect');
    const confs = dir.conferences || [];
    if (confs.length) {
      confSelect.classList.remove('hidden');
      const groupWord = sport === 'mlb' ? 'Divisions' : 'Conferences';
      confSelect.innerHTML = `<option value="all">All ${groupWord} (${confs.length})</option>` +
        confs.map(c => `<option value="${esc(c.shortName)}">${esc(c.shortName)} — ${esc(c.name)}</option>`).join('');
    } else {
      confSelect.classList.add('hidden');
    }

    renderFavoritesModal();
  }

  function renderFavoritesModal() {
    const sport = state.favModalSport;
    const strip = document.getElementById('favSelectedStrip');
    const grid = document.getElementById('favTeamsGrid');
    const favs = getFavList(sport);

    if (!favs.length) {
      strip.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">No ${SPORT_LABELS[sport]} favorites yet — click any team below to star them.</span>`;
    } else {
      strip.innerHTML = favs.map(t => `
        <span class="fav-chip">
          ${t.logo ? `<img src="${esc(t.logo)}" alt="" />` : ''}
          <span>${esc(t.shortDisplayName || t.displayName)}</span>
          <button data-remove-fav="${esc(t.id)}" title="Remove favorite">✕</button>
        </span>
      `).join('');
      strip.querySelectorAll('[data-remove-fav]').forEach(btn => {
        btn.addEventListener('click', () => {
          const hit = favs.find(x => String(x.id) === btn.dataset.removeFav);
          if (hit) toggleFavoriteTeam(hit, sport);
        });
      });
    }

    const dir = state.teamsDirectoryCache.get(sport);
    if (!dir) return;
    const q = state.favSearchQuery.trim().toLowerCase();

    const filtered = (dir.teams || []).filter(t => {
      if (state.favConfFilter !== 'all' && t.conference !== state.favConfFilter) return false;
      if (q) {
        const hay = `${t.displayName} ${t.shortDisplayName} ${t.abbreviation} ${t.location} ${t.conference} ${t.conferenceFull || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Starred teams first, then alphabetical
    filtered.sort((a, b) => {
      const fa = isFavoriteTeam(a.id, sport) ? 0 : 1;
      const fb = isFavoriteTeam(b.id, sport) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.displayName.localeCompare(b.displayName);
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="ticker-loading">No teams match "${esc(state.favSearchQuery)}".</div>`;
      return;
    }

    grid.innerHTML = filtered.slice(0, 120).map(t => {
      const fav = isFavoriteTeam(t.id, sport);
      return `
        <div class="fav-team-card ${fav ? 'is-fav' : ''}" data-fav-tid="${esc(t.id)}">
          <div class="fav-team-info">
            ${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy" />` : ''}
            <div style="min-width:0;">
              <div class="fav-team-title">${esc(t.displayName)}</div>
              <div class="fav-team-conf">${esc([t.abbreviation, t.conference].filter(Boolean).join(' · '))}</div>
            </div>
          </div>
          <span class="star-btn ${fav ? 'is-fav' : ''}">${fav ? '★' : '☆'}</span>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.fav-team-card').forEach(card => {
      card.addEventListener('click', () => {
        const team = filtered.find(t => String(t.id) === card.dataset.favTid);
        if (team) toggleFavoriteTeam(team, sport);
      });
    });
  }

  // ======================== SPORT & LAYOUT SWITCHING ========================

  function switchSport(newSport) {
    if (!SPORT_LABELS[newSport] || state.sport === newSport) return;
    state.sport = newSport;
    state.dateOffsetDays = 0;
    state.selectedGameId = null;
    state.selectedDriveId = '__current__';
    state.highlightedPlayId = null;
    state.searchQuery = '';
    state.statusFilter = 'all';
    state.confFilter = 'all';
    state.networkFilter = 'all';
    state.scoreboardHistory = [];
    state.summaryHistory.clear();
    state.lastScores = { away: null, home: null };

    syncSportButtons();
    syncFilterUI();
    persistPreferences();
    showToast(`Switched to ${SPORT_LABELS[newSport]}`);
    pollData();
  }

  function shiftDate(deltaDays) {
    state.dateOffsetDays = deltaDays === 0 ? 0 : (state.dateOffsetDays + deltaDays);
    state.selectedGameId = null;
    state.scoreboardHistory = [];
    state.summaryHistory.clear();
    pollData();
  }

  function setLayoutMode(mode) {
    state.layoutMode = mode;
    document.body.classList.remove('layout-gamecast', 'layout-redzone', 'layout-tv', 'tv-idle');
    document.body.classList.add(`layout-${mode}`);

    document.querySelectorAll('.mode-tab').forEach(b => b.classList.toggle('active', b.dataset.layout === mode));
    document.getElementById('gamecastView').classList.toggle('hidden', mode === 'redzone');
    document.getElementById('redzoneView').classList.toggle('hidden', mode !== 'redzone');

    if (mode === 'redzone' && state.scoreboard) renderRedZoneWall(state.scoreboard);
    if (mode === 'tv') resetTvIdleTimer();
    else clearTimeout(tvIdleTimer);
  }

  function resetTvIdleTimer() {
    if (state.layoutMode !== 'tv') return;
    document.body.classList.remove('tv-idle');
    clearTimeout(tvIdleTimer);
    tvIdleTimer = setTimeout(() => {
      if (state.layoutMode === 'tv') document.body.classList.add('tv-idle');
    }, 5500);
  }

  function setFeedMode(mode) {
    if (state.feedMode === mode) return;
    state.feedMode = mode;
    state.selectedGameId = null;
    state.scoreboardHistory = [];
    state.summaryHistory.clear();
    document.getElementById('feedLiveBtn').classList.toggle('active', mode === 'live');
    document.getElementById('feedDemoBtn').classList.toggle('active', mode === 'demo');
    showToast(mode === 'demo' ? `Switched to ${SPORT_LABELS[state.sport]} Live Simulation` : `Switched to Live ESPN ${SPORT_LABELS[state.sport]} Feed`);
    pollData();
  }

  function bindGlobalEvents() {
    // Sport buttons
    document.querySelectorAll('.sport-btn[data-sport]').forEach(btn => {
      btn.addEventListener('click', () => switchSport(btn.dataset.sport));
    });

    // Layout mode tabs
    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.addEventListener('click', () => setLayoutMode(btn.dataset.layout));
    });

    // Live vs Sim toggle
    document.getElementById('feedLiveBtn').addEventListener('click', () => setFeedMode('live'));
    document.getElementById('feedDemoBtn').addEventListener('click', () => setFeedMode('demo'));

    // Smart Filter Bar controls (synced with Game Finder Modal)
    const onSearch = (val) => {
      state.searchQuery = val;
      syncFilterUI();
      applyDelayedRender();
    };
    document.getElementById('gameSearchInput').addEventListener('input', (e) => onSearch(e.target.value));
    document.getElementById('finderSearchInput').addEventListener('input', (e) => onSearch(e.target.value));

    document.querySelectorAll('.filter-pill[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.statusFilter = btn.dataset.filter;
        syncFilterUI();
        applyDelayedRender();
      });
    });
    document.querySelectorAll('.filter-pill[data-ffilter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.statusFilter = btn.dataset.ffilter;
        syncFilterUI();
        applyDelayedRender();
      });
    });

    const onConf = (val) => {
      state.confFilter = val;
      syncFilterUI();
      applyDelayedRender();
    };
    document.getElementById('confFilterSelect').addEventListener('change', (e) => onConf(e.target.value));
    document.getElementById('finderConfSelect').addEventListener('change', (e) => onConf(e.target.value));

    const onNet = (val) => {
      state.networkFilter = val;
      syncFilterUI();
      applyDelayedRender();
    };
    document.getElementById('networkFilterSelect').addEventListener('change', (e) => onNet(e.target.value));
    document.getElementById('finderNetSelect').addEventListener('change', (e) => onNet(e.target.value));

    // Date navigation
    document.getElementById('datePrevBtn').addEventListener('click', () => shiftDate(-1));
    document.getElementById('dateTodayBtn').addEventListener('click', () => shiftDate(0));
    document.getElementById('dateNextBtn').addEventListener('click', () => shiftDate(1));
    document.getElementById('finderDatePrevBtn').addEventListener('click', () => shiftDate(-1));
    document.getElementById('finderDateTodayBtn').addEventListener('click', () => shiftDate(0));
    document.getElementById('finderDateNextBtn').addEventListener('click', () => shiftDate(1));

    // Game Finder modal
    document.getElementById('openGameFinderBtn').addEventListener('click', openGameFinder);
    document.getElementById('closeGameFinderBtn').addEventListener('click', closeGameFinder);
    document.getElementById('gameFinderModal').addEventListener('click', (e) => {
      if (e.target.id === 'gameFinderModal') closeGameFinder();
    });

    // Favorite Teams modal
    document.getElementById('openFavoritesBtn').addEventListener('click', openFavoritesModal);
    document.getElementById('closeFavoritesBtn').addEventListener('click', closeFavoritesModal);
    document.getElementById('doneFavoritesBtn').addEventListener('click', closeFavoritesModal);
    document.getElementById('favoritesModal').addEventListener('click', (e) => {
      if (e.target.id === 'favoritesModal') closeFavoritesModal();
    });
    document.querySelectorAll('.fav-sport-tab').forEach(tab => {
      tab.addEventListener('click', () => switchFavoritesModalSport(tab.dataset.favSport));
    });
    document.getElementById('favTeamSearchInput').addEventListener('input', (e) => {
      state.favSearchQuery = e.target.value;
      renderFavoritesModal();
    });
    document.getElementById('favTeamConfSelect').addEventListener('change', (e) => {
      state.favConfFilter = e.target.value;
      renderFavoritesModal();
    });

    // Drive / Period selector
    document.getElementById('driveSelect').addEventListener('change', (e) => {
      state.selectedDriveId = e.target.value;
      state.highlightedPlayId = null;
      if (state.summary) renderGamecast(state.summary);
    });

    // Lower telemetry tabs
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        document.querySelectorAll('.panel-tab').forEach(t => t.classList.toggle('active', t === tab));
        document.getElementById('tabWinprob').classList.toggle('active', target === 'winprob');
        document.getElementById('tabStats').classList.toggle('active', target === 'stats');
        document.getElementById('tabLeaders').classList.toggle('active', target === 'leaders');
      });
    });

    // Multi-game wall toggles
    document.getElementById('rzOnlyLiveToggle').addEventListener('change', (e) => {
      state.rzOnlyLive = e.target.checked;
      if (state.scoreboard) renderRedZoneWall(state.scoreboard);
    });
    document.getElementById('rzOnlyFavsToggle').addEventListener('change', (e) => {
      state.rzOnlyFavs = e.target.checked;
      if (state.scoreboard) renderRedZoneWall(state.scoreboard);
    });

    // Fullscreen
    document.getElementById('fullscreenBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    });

    // Keyboard shortcuts
    window.addEventListener('mousemove', resetTvIdleTimer);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeGameFinder();
        closeFavoritesModal();
        return;
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('gameSearchInput')?.focus();
      } else if (e.key === 'g' || e.key === 'G') {
        openGameFinder();
      } else if (e.key === 's' || e.key === 'S') {
        openFavoritesModal();
      } else if (e.key === '1') setLayoutMode('gamecast');
      else if (e.key === '2') setLayoutMode('redzone');
      else if (e.key === '3') setLayoutMode('tv');
      else if (e.key === 'f' || e.key === 'F') document.getElementById('fullscreenBtn').click();
      else if (e.key === 'm' || e.key === 'M') window.MediaController.toggleMute();
      else if (e.key === '[') window.MediaController.setSyncOffset(window.MediaController.getSyncOffset() - 1);
      else if (e.key === ']') window.MediaController.setSyncOffset(window.MediaController.getSyncOffset() + 1);
    });
  }

  // ======================== BOOT ========================

  function initTimezoneControls() {
    const sel = document.getElementById('cfgTimezoneSelect');
    const badge = document.getElementById('cfgTimezoneActiveBadge');
    const T = window.FieldCastTime;
    if (!sel || !T) return;

    const detected = T.detectDeviceTimeZone();
    const detectedAbbr = T.getShortZoneAbbr(detected);
    sel.innerHTML = T.TIMEZONE_OPTIONS.map(opt => {
      const label = opt.value === 'auto'
        ? `Auto — Follow Device Location (${detectedAbbr ? detectedAbbr + ' · ' : ''}${detected})`
        : opt.label;
      return `<option value="${esc(opt.value)}">${esc(label)}</option>`;
    }).join('');

    const syncUi = () => {
      sel.value = T.getStoredPreference();
      if (badge) badge.textContent = T.getSummaryLabel().toUpperCase();
    };
    syncUi();

    sel.addEventListener('change', () => {
      T.setPreference(sel.value);
      syncUi();
      showToast(`Game times set to ${T.getSummaryLabel()}`);
    });

    T.onChange(() => {
      syncUi();
      applyDelayedRender();
    });
  }

  async function boot() {
    initVersionMark();
    initTimezoneControls();
    window.MediaController.init({
      onSyncChange: () => applyDelayedRender(),
      onChannelsUpdated: () => {
        if (state.summary) renderGamecast(state.summary);
        if (state.scoreboard && state.layoutMode === 'redzone') renderRedZoneWall(state.scoreboard);
      },
      showToast
    });
    bindGlobalEvents();
    await loadPreferences();
    await pollData();
    pollTimer = setInterval(pollData, 5000);
    setInterval(syncFavoritesFromServer, 20000);
    window.addEventListener('focus', syncFavoritesFromServer);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncFavoritesFromServer();
    });
  }

  window.FieldCastApp = {
    getActiveContext() {
      const g = state.summary?.game || state.scoreboard?.games?.find(x => String(x.id) === String(state.selectedGameId));
      const awayAbbr = g?.away?.abbreviation || g?.away?.abbr || 'AWY';
      const homeAbbr = g?.home?.abbreviation || g?.home?.abbr || 'HOM';
      const gameLabel = g ? `${awayAbbr} ${g.away?.score ?? 0} - ${g.home?.score ?? 0} ${homeAbbr}` : '';
      return {
        sport: state.sport,
        gameId: state.selectedGameId,
        gameLabel,
        mode: state.feedMode || 'live'
      };
    }
  };

  document.addEventListener('DOMContentLoaded', boot);
})();
