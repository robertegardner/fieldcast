/**
 * FieldCast TV — 10-Foot Google TV / Android TV Controller
 * Supports D-pad navigation, Broadcast Stage, Multi-Game Wall, Split Stage + Video,
 * Multi-Source Simulcast (2-Up / 4-Up), Spoiler-Free Sync Delay, and real-time
 * remote control from any FieldCast Web UI or Chromebook APK.
 */
(function () {
  'use strict';

  const SPORT_LABELS = {
    nfl: 'NFL',
    ncaaf: 'NCAAF',
    mlb: 'MLB',
    ncaam: 'NCAAM',
    ncaaw: 'NCAAW',
    nba: 'NBA',
    nhl: 'NHL',
    mls: 'MLS',
    epl: 'EPL'
  };

  const LAYOUT_LABELS = {
    stage: 'Broadcast Stage',
    wall: 'Multi-Game Wall',
    split: 'Split Stage + Video',
    multiview: 'Simulcast Multi-View'
  };

  const urlParams = new URLSearchParams(window.location.search);

  function getOrCreateDisplayId() {
    const fromQuery = urlParams.get('displayId');
    if (fromQuery) {
      try { localStorage.setItem('fieldcast_tv_display_id', fromQuery); } catch {}
      return fromQuery;
    }
    try {
      let saved = localStorage.getItem('fieldcast_tv_display_id');
      if (!saved) {
        saved = 'tv-' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('fieldcast_tv_display_id', saved);
      }
      return saved;
    } catch {
      return 'tv-' + Math.random().toString(36).slice(2, 10);
    }
  }

  function getDisplayName() {
    const fromQuery = urlParams.get('name');
    if (fromQuery) {
      try { localStorage.setItem('fieldcast_tv_display_name', fromQuery); } catch {}
      return fromQuery;
    }
    try {
      return localStorage.getItem('fieldcast_tv_display_name') || 'FieldCast TV';
    } catch {
      return 'FieldCast TV';
    }
  }

  const state = {
    displayId: getOrCreateDisplayId(),
    displayName: getDisplayName(),
    sport: 'nfl',
    gameId: null,
    gameLabel: '',
    mode: 'live',
    layout: 'stage',
    syncDelaySec: 0,
    autoCycle: { enabled: false, intervalSec: 30, favoritesOnly: false },
    multiViewCount: 2,
    activeAudioSlot: 0,
    muted: false,
    videoSlots: [null, null, null, null],

    // Runtime data
    games: [],
    favorites: {},
    activeGameSummary: null,
    summaryBuffer: [], // { ts, data } for spoiler-free graphics delay
    channels: [],
    selectedDrawerSlot: 0,
    drawerOpen: false,
    focusedMvSlot: 0,
    focusedWallIdx: 0,
    sseConnected: false
  };

  // Active video playback instances per slot (0..3)
  const slotPlayers = [0, 1, 2, 3].map(() => ({
    hls: null,
    sessionId: null,
    tunedKey: null,
    videoEl: null
  }));

  let sse = null;
  let sseReconnectTimer = null;
  let pollTimer = null;
  let cycleTimer = null;
  let hudDimTimer = null;
  let toastTimer = null;
  let reportTimer = null;

  const $ = id => document.getElementById(id);

  function showToast(msg, durationMs = 3200) {
    const el = $('tvToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
  }

  function wakeHud() {
    document.body.classList.remove('hud-dim');
    clearTimeout(hudDimTimer);
    if (!state.drawerOpen) {
      hudDimTimer = setTimeout(() => {
        if (!state.drawerOpen) document.body.classList.add('hud-dim');
      }, 6000);
    }
  }

  function isBaseball(sport) { return sport === 'mlb'; }
  function isBasketball(sport) { return sport === 'ncaam' || sport === 'ncaaw' || sport === 'nba'; }
  function isHockey(sport) { return sport === 'nhl'; }
  function isSoccer(sport) { return sport === 'mls' || sport === 'epl'; }

  function teamAbbr(team, fallback = '---') {
    if (!team) return fallback;
    return team.abbreviation || team.abbr || team.shortDisplayName || team.name || fallback;
  }

  function gameState(g) {
    return g?.status?.state || g?.state || 'pre';
  }

  function gameStatusShort(g) {
    return g?.status?.shortDetail || g?.status?.detail || g?.statusShort || g?.statusDetail || '';
  }

  function gameStatusDetail(g) {
    return g?.status?.detail || g?.status?.shortDetail || g?.statusDetail || g?.statusShort || '';
  }

  function isFavoriteGame(game) {
    const favs = state.favorites?.[state.sport] || [];
    if (!favs.length || !game) return false;
    const set = new Set(favs.map(x => String(x?.abbreviation || x?.id || x).toUpperCase()));
    return set.has(String(teamAbbr(game.away, '')).toUpperCase()) ||
      set.has(String(teamAbbr(game.home, '')).toUpperCase()) ||
      set.has(String(game.away?.id || '').toUpperCase()) ||
      set.has(String(game.home?.id || '').toUpperCase());
  }

  function sortGames(games) {
    return [...(games || [])].sort((a, b) => {
      const fa = isFavoriteGame(a) ? 0 : 1;
      const fb = isFavoriteGame(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const rank = s => (s === 'in' ? 0 : s === 'pre' ? 1 : 2);
      return rank(gameState(a)) - rank(gameState(b));
    });
  }

  function formatGameShortLabel(g) {
    if (!g) return '';
    return `${teamAbbr(g.away, 'AWY')} ${g.away?.score ?? 0} - ${g.home?.score ?? 0} ${teamAbbr(g.home, 'HOM')}`;
  }

  // ========================
  // SERVER STATE REPORTING & SSE
  // ========================
  function scheduleReportState() {
    clearTimeout(reportTimer);
    reportTimer = setTimeout(async () => {
      try {
        await fetch(`/api/tv-displays/${encodeURIComponent(state.displayId)}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: state.displayName,
            state: {
              sport: state.sport,
              gameId: state.gameId,
              gameLabel: state.gameLabel,
              mode: state.mode,
              layout: state.layout,
              syncDelaySec: state.syncDelaySec,
              autoCycle: state.autoCycle,
              multiViewCount: state.multiViewCount,
              activeAudioSlot: state.activeAudioSlot,
              muted: state.muted,
              videoSlots: state.videoSlots
            }
          })
        });
      } catch {}
    }, 180);
  }

  function connectSse() {
    if (sse) {
      try { sse.close(); } catch {}
    }
    const qs = new URLSearchParams({
      displayId: state.displayId,
      name: state.displayName
    });
    sse = new EventSource(`/api/tv-displays/events?${qs.toString()}`);

    sse.onopen = () => {
      state.sseConnected = true;
      $('tvConnDot')?.classList.add('online');
    };

    sse.addEventListener('init', ev => {
      try {
        const data = JSON.parse(ev.data);
        if (data.name) {
          state.displayName = data.name;
          try { localStorage.setItem('fieldcast_tv_display_name', data.name); } catch {}
        }
        if (data.state) {
          applyServerState(data.state, false);
        }
        updateHudBadges();
      } catch {}
    });

    sse.addEventListener('command', ev => {
      try {
        const cmd = JSON.parse(ev.data);
        handleRemoteCommand(cmd);
      } catch {}
    });

    sse.onerror = () => {
      state.sseConnected = false;
      $('tvConnDot')?.classList.remove('online');
      try { sse.close(); } catch {}
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = setTimeout(connectSse, 3000);
    };
  }

  function applyServerState(remote, showFeedback = false) {
    const prevSport = state.sport;
    const prevMode = state.mode;
    const prevLayout = state.layout;
    const prevMv = state.multiViewCount;

    if (remote.sport) state.sport = remote.sport;
    if (remote.gameId !== undefined) state.gameId = remote.gameId;
    if (remote.gameLabel !== undefined) state.gameLabel = remote.gameLabel;
    if (remote.mode === 'live' || remote.mode === 'demo') state.mode = remote.mode;
    if (remote.layout) state.layout = remote.layout;
    if (remote.syncDelaySec !== undefined) state.syncDelaySec = Number(remote.syncDelaySec) || 0;
    if (remote.autoCycle) state.autoCycle = { ...state.autoCycle, ...remote.autoCycle };
    if (remote.multiViewCount === 2 || remote.multiViewCount === 4) state.multiViewCount = remote.multiViewCount;
    if (remote.activeAudioSlot !== undefined) state.activeAudioSlot = Number(remote.activeAudioSlot) || 0;
    if (typeof remote.muted === 'boolean') state.muted = remote.muted;
    if (Array.isArray(remote.videoSlots)) {
      state.videoSlots = [0, 1, 2, 3].map(i => remote.videoSlots[i] || null);
    }

    applyLayoutClasses();
    updateHudBadges();
    syncAllVideoSlots();
    restartAutoCycleTimer();

    if (prevSport !== state.sport || prevMode !== state.mode) {
      state.summaryBuffer = [];
      refreshScoreboard(true);
    } else if (state.gameId) {
      refreshActiveGame();
    } else if (prevLayout !== state.layout || prevMv !== state.multiViewCount) {
      renderCurrentView();
    }

    if (state.drawerOpen) renderDrawerState();
    if (showFeedback) wakeHud();
  }

  function handleRemoteCommand(cmd) {
    const sender = cmd.sender || 'Remote';
    if (cmd.name && cmd.name !== state.displayName) {
      state.displayName = cmd.name;
      try { localStorage.setItem('fieldcast_tv_display_name', cmd.name); } catch {}
    }

    if (cmd.type === 'openMenu') {
      toggleDrawer(true);
      return;
    }
    if (cmd.type === 'reload') {
      window.location.reload();
      return;
    }

    if (cmd.state) {
      applyServerState(cmd.state, true);
    }

    const labelMap = {
      setGame: `📺 ${sender}: Switched game${cmd.payload?.gameLabel ? ' → ' + cmd.payload.gameLabel : ''}`,
      setSport: `📺 ${sender}: Switched to ${SPORT_LABELS[state.sport] || state.sport.toUpperCase()}`,
      setLayout: `📺 ${sender}: Layout → ${LAYOUT_LABELS[state.layout] || state.layout}`,
      setDelay: `📺 ${sender}: Sync Delay → +${state.syncDelaySec}s`,
      setFeedMode: `📺 ${sender}: Feed Mode → ${state.mode.toUpperCase()}`,
      setAutoCycle: `📺 ${sender}: Auto-Cycle ${state.autoCycle.enabled ? 'ON (' + state.autoCycle.intervalSec + 's)' : 'OFF'}`,
      tuneSlot: `📺 ${sender}: Tuned Slot ${Number(cmd.payload?.slotIndex ?? 0) + 1}${cmd.payload?.channel?.name ? ' → ' + cmd.payload.channel.name : ''}`,
      clearSlot: `📺 ${sender}: Cleared Slot ${Number(cmd.payload?.slotIndex ?? 0) + 1}`,
      setAudioSlot: `🔊 ${sender}: Audio Focus → Slot ${state.activeAudioSlot + 1}`,
      setMuted: `${state.muted ? '🔇' : '🔊'} ${sender}: ${state.muted ? 'Muted' : 'Unmuted'}`,
      setMultiViewCount: `📺 ${sender}: Simulcast ${state.multiViewCount}-Up`,
      rename: `📺 Renamed display to "${state.displayName}"`
    };
    showToast(labelMap[cmd.type] || `📺 Updated from ${sender}`);
  }

  // ========================
  // LAYOUT & HUD
  // ========================
  function applyLayoutClasses() {
    document.body.classList.remove('tv-layout-stage', 'tv-layout-wall', 'tv-layout-split', 'tv-layout-multiview');
    document.body.classList.add(`tv-layout-${state.layout}`);

    $('tvStageWrap').classList.toggle('hidden', state.layout !== 'stage' && state.layout !== 'split');
    $('tvWallWrap').classList.toggle('hidden', state.layout !== 'wall');
    $('tvMultiViewWrap').classList.toggle('hidden', state.layout !== 'multiview');

    const mvGrid = $('tvMultiViewGrid');
    mvGrid.classList.toggle('count-2', state.multiViewCount !== 4);
    mvGrid.classList.toggle('count-4', state.multiViewCount === 4);
  }

  function updateHudBadges() {
    $('tvDisplayNameBadge').textContent = state.displayName;
    $('tvSportBadge').textContent = SPORT_LABELS[state.sport] || state.sport.toUpperCase();
    const layoutText = state.layout === 'multiview'
      ? `Simulcast ${state.multiViewCount}-Up`
      : (LAYOUT_LABELS[state.layout] || state.layout);
    $('tvLayoutBadge').textContent = layoutText;

    const modeBadge = $('tvModeBadge');
    modeBadge.textContent = state.mode === 'demo' ? 'SIM' : 'LIVE';
    modeBadge.classList.toggle('live', state.mode === 'live');
    modeBadge.classList.toggle('demo', state.mode === 'demo');

    const delayBadge = $('tvDelayBadge');
    delayBadge.textContent = `SYNC +${state.syncDelaySec}s`;
    delayBadge.classList.toggle('hidden', state.syncDelaySec <= 0);

    const cycleBadge = $('tvCycleBadge');
    cycleBadge.textContent = `CYCLE ${state.autoCycle.intervalSec}s`;
    cycleBadge.classList.toggle('hidden', !state.autoCycle.enabled);
  }

  // ========================
  // SPORTS DATA & RENDERING
  // ========================
  async function loadPreferences() {
    try {
      const res = await fetch('/api/preferences');
      if (res.ok) {
        const data = await res.json();
        state.favorites = data.favorites || {};
      }
    } catch {}
  }

  async function refreshScoreboard(selectDefault = false) {
    try {
      const res = await fetch(`/api/sports/${encodeURIComponent(state.sport)}/scoreboard?mode=${state.mode}`);
      if (!res.ok) return;
      const data = await res.json();
      window.FieldCastTime?.localizeScoreboard(data);
      state.games = sortGames(data.games || []);

      if (state.games.length) {
        const exists = state.gameId && state.games.some(g => String(g.id) === String(state.gameId));
        if (!exists || (selectDefault && !state.gameId)) {
          const picked = state.games[0];
          state.gameId = picked.id;
          state.gameLabel = formatGameShortLabel(picked);
        }
      }

      renderTicker();
      if (state.layout === 'wall') renderWall();
      if (state.drawerOpen) renderDrawerGames();
      if (state.gameId) await refreshActiveGame();
    } catch (err) {
      console.warn('[FieldCastTV] Scoreboard error:', err);
    }
  }

  async function refreshActiveGame() {
    if (!state.gameId) return;
    try {
      const res = await fetch(`/api/sports/${encodeURIComponent(state.sport)}/games/${encodeURIComponent(state.gameId)}?mode=${state.mode}`);
      if (!res.ok) return;
      const data = await res.json();
      const now = Date.now();
      state.summaryBuffer.push({ ts: now, data });
      // Trim buffer older than 65s
      const cutoff = now - 65000;
      while (state.summaryBuffer.length > 1 && state.summaryBuffer[0].ts < cutoff) {
        state.summaryBuffer.shift();
      }
      renderBufferedGame();
    } catch {}
  }

  function getDelayedSummary() {
    if (!state.summaryBuffer.length) return state.activeGameSummary;
    if (state.syncDelaySec <= 0) {
      return state.summaryBuffer[state.summaryBuffer.length - 1].data;
    }
    const targetTs = Date.now() - state.syncDelaySec * 1000;
    let chosen = state.summaryBuffer[0].data;
    for (const item of state.summaryBuffer) {
      if (item.ts <= targetTs) chosen = item.data;
      else break;
    }
    return chosen;
  }

  function renderBufferedGame() {
    const summary = getDelayedSummary();
    if (!summary || !summary.game) return;
    window.FieldCastTime?.localizeSummary(summary);
    state.activeGameSummary = summary;
    state.gameLabel = formatGameShortLabel(summary.game);
    if (state.layout === 'stage' || state.layout === 'split') {
      renderStage(summary);
    }
  }

  function renderCurrentView() {
    renderTicker();
    if (state.layout === 'wall') {
      renderWall();
    } else if (state.layout === 'stage' || state.layout === 'split') {
      if (state.activeGameSummary) renderStage(state.activeGameSummary);
    }
  }

  function renderStage(summary) {
    const g = summary.game;
    const away = g.away || {};
    const home = g.home || {};

    $('tvSbAwayStripe').style.background = away.color || '#38bdf8';
    $('tvSbHomeStripe').style.background = home.color || '#f5c518';
    $('tvSbAwayLogo').src = away.logo || '';
    $('tvSbHomeLogo').src = home.logo || '';
    $('tvSbAwayAbbr').textContent = teamAbbr(away);
    $('tvSbHomeAbbr').textContent = teamAbbr(home);
    $('tvSbAwayScore').textContent = away.score ?? 0;
    $('tvSbHomeScore').textContent = home.score ?? 0;
    $('tvSbAwayRec').textContent = away.record || '';
    $('tvSbHomeRec').textContent = home.record || '';

    const awayRank = $('tvSbAwayRank');
    awayRank.textContent = away.rank ? `#${away.rank}` : '';
    awayRank.classList.toggle('hidden', !away.rank);
    const homeRank = $('tvSbHomeRank');
    homeRank.textContent = home.rank ? `#${home.rank}` : '';
    homeRank.classList.toggle('hidden', !home.rank);

    const possTeamId = g.situation?.possession || g.possession;
    $('tvSbAwayPoss').classList.toggle('hidden', !possTeamId || String(possTeamId) !== String(away.id));
    $('tvSbHomePoss').classList.toggle('hidden', !possTeamId || String(possTeamId) !== String(home.id));

    $('tvSbClock').textContent = gameStatusDetail(g) || (gameState(g) === 'in' ? 'LIVE' : 'UPCOMING');
    $('tvSbSituation').textContent = g.situation?.downDistanceText || g.situation?.shortDownDistanceText || g.headline || g.venue || '';
    $('tvSbNet').textContent = (g.broadcasts && g.broadcasts.length) ? `TV: ${g.broadcasts.join(', ')}` : '';

    const heroCanvas = $('tvHeroCanvas');
    const drives = summary.drives || [];
    const activeDrive = drives.length ? drives[drives.length - 1] : null;
    if (isHockey(state.sport) && window.RinkRenderer) {
      window.RinkRenderer.renderHeroRink(heroCanvas, g, activeDrive, null);
    } else if (isSoccer(state.sport) && window.PitchRenderer) {
      window.PitchRenderer.renderHeroPitch(heroCanvas, g, activeDrive, null);
    } else if (isBaseball(state.sport) && window.DiamondRenderer) {
      window.DiamondRenderer.renderHeroDiamond(heroCanvas, g, activeDrive, null);
    } else if (isBasketball(state.sport) && window.CourtRenderer) {
      window.CourtRenderer.renderHeroCourt(heroCanvas, g, activeDrive, null);
    } else if (window.FieldRenderer) {
      window.FieldRenderer.renderHeroField(heroCanvas, g, activeDrive, null);
    }

    const lastPlay = g.lastPlay?.text || summary.lastPlay?.text ||
      (activeDrive?.plays?.length ? activeDrive.plays[activeDrive.plays.length - 1].text : '') ||
      (gameState(g) === 'pre' ? `${away.displayName || teamAbbr(away)} at ${home.displayName || teamAbbr(home)} — ${gameStatusDetail(g) || 'Upcoming'}` : 'Live broadcast active');
    $('tvPlayText').textContent = lastPlay;
  }

  function renderWall() {
    const grid = $('tvWallGrid');
    if (!state.games.length) {
      grid.innerHTML = '<div class="tv-empty-state">No games found for this sport.</div>';
      return;
    }
    const bball = isBasketball(state.sport);
    const baseball = isBaseball(state.sport);
    const hockey = isHockey(state.sport);
    const soccer = isSoccer(state.sport);
    grid.innerHTML = state.games.slice(0, 12).map((g, idx) => {
      const mini = hockey && window.RinkRenderer
        ? window.RinkRenderer.renderMiniRinkHtml(g)
        : soccer && window.PitchRenderer
          ? window.PitchRenderer.renderMiniPitchHtml(g)
          : baseball && window.DiamondRenderer
            ? window.DiamondRenderer.renderMiniDiamondHtml(g)
            : bball && window.CourtRenderer
              ? window.CourtRenderer.renderMiniCourtHtml(g)
              : window.FieldRenderer
                ? window.FieldRenderer.renderMiniFieldHtml(g)
                : '';
      const favStar = isFavoriteGame(g) ? '★ ' : '';
      return `
        <div class="tv-wall-card ${idx === state.focusedWallIdx ? 'tv-focused' : ''}" data-game-id="${g.id}" data-wall-idx="${idx}" tabindex="0">
          <div class="tv-wall-card-head">
            <span>${favStar}${teamAbbr(g.away)} ${g.away?.score ?? 0} – ${g.home?.score ?? 0} ${teamAbbr(g.home)}</span>
            <span class="tv-wall-card-status">${gameStatusShort(g)}</span>
          </div>
          <div class="tv-wall-mini">${mini}</div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.tv-wall-card').forEach(card => {
      card.addEventListener('click', () => {
        selectGame(card.dataset.gameId, 'stage');
      });
    });
  }

  function renderTicker() {
    const track = $('tvTickerTrack');
    if (!state.games.length) {
      track.innerHTML = '<span class="tv-muted-note">No games scheduled.</span>';
      return;
    }
    track.innerHTML = state.games.slice(0, 20).map(g => {
      const active = String(g.id) === String(state.gameId);
      const fav = isFavoriteGame(g) ? '★ ' : '';
      return `
        <div class="tv-ticker-chip ${active ? 'active' : ''}" data-game-id="${g.id}">
          <span>${fav}${teamAbbr(g.away)} ${g.away?.score ?? 0} - ${g.home?.score ?? 0} ${teamAbbr(g.home)}</span>
          <span class="tv-tc-status">${gameStatusShort(g)}</span>
        </div>
      `;
    }).join('');
  }

  function selectGame(gameId, switchLayout = null) {
    const g = state.games.find(x => String(x.id) === String(gameId));
    state.gameId = gameId;
    state.gameLabel = g ? formatGameShortLabel(g) : '';
    state.summaryBuffer = [];
    if (switchLayout) {
      state.layout = switchLayout;
      applyLayoutClasses();
    }
    updateHudBadges();
    renderTicker();
    refreshActiveGame();
    scheduleReportState();
  }

  function stepGame(delta) {
    if (!state.games.length) return;
    const idx = Math.max(0, state.games.findIndex(g => String(g.id) === String(state.gameId)));
    const nextIdx = (idx + delta + state.games.length) % state.games.length;
    selectGame(state.games[nextIdx].id);
    showToast(`${SPORT_LABELS[state.sport]}: ${formatGameShortLabel(state.games[nextIdx])}`, 2000);
  }

  function restartAutoCycleTimer() {
    clearInterval(cycleTimer);
    if (!state.autoCycle.enabled) return;
    const ms = Math.max(10, Number(state.autoCycle.intervalSec || 30)) * 1000;
    cycleTimer = setInterval(() => {
      const pool = state.autoCycle.favoritesOnly
        ? state.games.filter(g => isFavoriteGame(g))
        : state.games;
      const livePool = pool.filter(g => gameState(g) === 'in');
      const list = livePool.length ? livePool : pool;
      if (list.length < 2) return;
      const idx = list.findIndex(g => String(g.id) === String(state.gameId));
      const next = list[(idx + 1) % list.length];
      selectGame(next.id);
    }, ms);
  }

  // ========================
  // MULTI-SOURCE SIMULCAST VIDEO ENGINE (Slots 0..3)
  // ========================
  async function loadTunerChannels() {
    try {
      const res = await fetch('/api/media/channels');
      if (!res.ok) return;
      const data = await res.json();
      const flat = [];
      for (const srcKey of ['plex', 'jellyfin', 'hdhomerun', 'm3u', 'presets']) {
        const src = data.sources?.[srcKey];
        if (!src || !Array.isArray(src.channels)) continue;
        for (const ch of src.channels) {
          flat.push({
            source: ch.source || (srcKey === 'presets' ? 'preset' : srcKey),
            channelId: ch.id || ch.channelId || '',
            streamUrl: ch.streamUrl || '',
            name: ch.name || 'Channel',
            number: ch.number || '',
            mediaType: ch.mediaType || 'video',
            isSportsLikely: Boolean(ch.isSportsLikely)
          });
        }
      }
      flat.sort((a, b) => Number(b.isSportsLikely) - Number(a.isSportsLikely));
      state.channels = flat;
      if (state.drawerOpen) renderDrawerChannels();
    } catch {}
  }

  function getVideoElementForSlot(slotIdx) {
    if (state.layout === 'split' && slotIdx === 0) {
      return $('tvSplitVideoEl');
    }
    return $(`tvMvVideo${slotIdx}`);
  }

  function stopSlotPlayer(slotIdx, releaseServerSession = true) {
    const p = slotPlayers[slotIdx];
    if (p.hls) {
      try { p.hls.destroy(); } catch {}
      p.hls = null;
    }
    if (p.videoEl) {
      try {
        p.videoEl.pause();
        p.videoEl.removeAttribute('src');
        p.videoEl.load();
      } catch {}
      p.videoEl = null;
    }
    if (releaseServerSession && p.sessionId) {
      const sid = p.sessionId;
      p.sessionId = null;
      fetch('/api/media/stop-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid })
      }).catch(() => {});
    }
    p.tunedKey = null;
  }

  function updateSlotAudioAndLabels() {
    // Split slot 0
    const slot0 = state.videoSlots[0];
    $('tvSplitLabel').textContent = slot0 ? `${slot0.number ? slot0.number + ' · ' : ''}${slot0.name}` : 'Tuner Slot 1 — Empty';
    $('tvSplitEmpty').classList.toggle('hidden', Boolean(slot0));
    const splitMuted = state.muted;
    $('tvSplitAudioBadge').textContent = splitMuted ? '🔇 MUTED' : '🔊 AUDIO';
    $('tvSplitAudioBadge').classList.toggle('muted', splitMuted);
    const splitVid = $('tvSplitVideoEl');
    if (splitVid) splitVid.muted = splitMuted;

    // Multi-view slots 0..3
    for (let i = 0; i < 4; i++) {
      const slot = state.videoSlots[i];
      const tile = $(`tvMvTile${i}`);
      const label = $(`tvMvLabel${i}`);
      const empty = $(`tvMvEmpty${i}`);
      const audioBadge = $(`tvMvAudio${i}`);
      const vid = $(`tvMvVideo${i}`);

      const isActiveAudio = !state.muted && i === state.activeAudioSlot;
      label.textContent = slot ? `${slot.number ? slot.number + ' · ' : ''}${slot.name}` : `Slot ${i + 1} — Empty`;
      empty.classList.toggle('hidden', Boolean(slot));
      tile.classList.toggle('active-audio', isActiveAudio);
      tile.classList.toggle('tv-focused', state.layout === 'multiview' && !state.drawerOpen && i === state.focusedMvSlot);
      audioBadge.textContent = isActiveAudio ? '🔊 AUDIO' : '🔇 MUTED';
      audioBadge.classList.toggle('muted', !isActiveAudio);
      if (vid) vid.muted = !isActiveAudio;
    }
  }

  async function tuneSlot(slotIdx) {
    const slot = state.videoSlots[slotIdx];
    const p = slotPlayers[slotIdx];

    const slotVisible = (state.layout === 'split' && slotIdx === 0) ||
      (state.layout === 'multiview' && slotIdx < state.multiViewCount);

    if (!slot || !slotVisible) {
      stopSlotPlayer(slotIdx, true);
      return;
    }

    const targetVideoEl = getVideoElementForSlot(slotIdx);
    const key = `${state.layout}:${slot.source}:${slot.channelId}:${slot.streamUrl}`;
    if (p.tunedKey === key && p.videoEl === targetVideoEl) {
      updateSlotAudioAndLabels();
      return;
    }

    const prevSessionId = p.sessionId;
    stopSlotPlayer(slotIdx, false);
    p.tunedKey = key;
    p.videoEl = targetVideoEl;

    try {
      const res = await fetch('/api/media/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: slot.source,
          channelId: slot.channelId,
          streamUrl: slot.streamUrl,
          mode: slot.mode || 'video',
          mediaType: slot.mediaType || 'video',
          keepExistingSessions: true,
          previousSessionId: prevSessionId
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(`Slot ${slotIdx + 1} tune failed: ${data.error || 'Error'}`);
        return;
      }
      if (p.tunedKey !== key) return; // superseded
      p.sessionId = data.sessionId || null;

      const isActiveAudio = state.layout === 'split'
        ? !state.muted
        : (!state.muted && slotIdx === state.activeAudioSlot);
      targetVideoEl.muted = !isActiveAudio;

      if (data.streamType === 'hls' && window.Hls && window.Hls.isSupported()) {
        const hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: 15
        });
        hls.loadSource(data.playbackUrl);
        hls.attachMedia(targetVideoEl);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          targetVideoEl.play().catch(() => {});
        });
        p.hls = hls;
      } else {
        targetVideoEl.src = data.playbackUrl;
        targetVideoEl.play().catch(() => {});
      }
      updateSlotAudioAndLabels();
    } catch (err) {
      showToast(`Slot ${slotIdx + 1} error: ${err.message}`);
    }
  }

  function syncAllVideoSlots() {
    updateSlotAudioAndLabels();
    for (let i = 0; i < 4; i++) {
      tuneSlot(i);
    }
  }

  // ========================
  // D-PAD CONTROL DRAWER
  // ========================
  function toggleDrawer(forceOpen = null) {
    const next = forceOpen !== null ? forceOpen : !state.drawerOpen;
    state.drawerOpen = next;
    $('tvDrawerBackdrop').classList.toggle('hidden', !next);
    wakeHud();
    if (next) {
      renderDrawerState();
      const firstBtn = $('tvDrawer').querySelector('.tv-btn.active') || $('tvDrawer').querySelector('.tv-btn');
      if (firstBtn) firstBtn.focus();
    } else {
      updateSlotAudioAndLabels();
    }
  }

  function renderDrawerState() {
    // Highlight layout buttons
    document.querySelectorAll('[data-action="layout"]').forEach(btn => {
      const isMv = btn.dataset.layout === 'multiview';
      const match = isMv
        ? (state.layout === 'multiview' && Number(btn.dataset.mv) === state.multiViewCount)
        : (state.layout === btn.dataset.layout);
      btn.classList.toggle('active', match);
    });

    // Highlight sport buttons
    document.querySelectorAll('[data-action="sport"]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sport === state.sport);
    });

    // Slot buttons
    for (let i = 0; i < 4; i++) {
      const btn = $(`tvSlotBtn${i}`);
      const slot = state.videoSlots[i];
      const audioMark = (!state.muted && i === state.activeAudioSlot) ? ' 🔊' : '';
      btn.textContent = slot ? `Slot ${i + 1}: ${slot.name.slice(0, 18)}${audioMark}` : `Slot ${i + 1}: Empty`;
      btn.classList.toggle('active', i === state.selectedDrawerSlot);
    }

    $('tvCtrlModeBtn').textContent = `Mode: ${state.mode === 'demo' ? 'SIM' : 'LIVE'}`;
    $('tvCtrlDelayBtn').textContent = `Delay +5s (${state.syncDelaySec}s)`;
    $('tvCtrlCycleBtn').textContent = `Auto-Cycle: ${state.autoCycle.enabled ? 'ON (' + state.autoCycle.intervalSec + 's)' : 'OFF'}`;
    $('tvCtrlMuteBtn').textContent = `Audio: ${state.muted ? 'MUTED' : 'ON'}`;
    if ($('tvCtrlTzBtn') && window.FieldCastTime) {
      $('tvCtrlTzBtn').textContent = `🕒 TZ: ${window.FieldCastTime.getSummaryLabel()}`;
    }

    renderDrawerGames();
    renderDrawerChannels();
  }

  function renderDrawerGames() {
    const row = $('tvDrawerGamesRow');
    $('tvDrawerGamesCount').textContent = `(${state.games.length})`;
    if (!state.games.length) {
      row.innerHTML = '<span class="tv-muted-note">No games available right now.</span>';
      return;
    }
    row.innerHTML = state.games.slice(0, 30).map(g => {
      const active = String(g.id) === String(state.gameId);
      const fav = isFavoriteGame(g) ? '★ ' : '';
      return `
        <button class="tv-btn tv-game-btn ${active ? 'active' : ''}" data-action="pickGame" data-game-id="${g.id}">
          <span class="tv-game-btn-top">${fav}${teamAbbr(g.away)} ${g.away?.score ?? 0} – ${g.home?.score ?? 0} ${teamAbbr(g.home)}</span>
          <span class="tv-game-btn-sub">${gameStatusShort(g)}</span>
        </button>
      `;
    }).join('');
  }

  function renderDrawerChannels() {
    const row = $('tvDrawerChannelsRow');
    if (!state.channels.length) {
      row.innerHTML = '<span class="tv-muted-note">No Plex, Jellyfin, HDHomeRun, or M3U channels configured on server yet.</span>';
      return;
    }
    row.innerHTML = state.channels.slice(0, 40).map((ch, idx) => `
      <button class="tv-btn" data-action="assignChannel" data-ch-idx="${idx}">
        ${ch.number ? ch.number + ' · ' : ''}${ch.name} <small style="opacity:.65">(${ch.source})</small>
      </button>
    `).join('');
  }

  function handleDrawerClick(btn) {
    const action = btn.dataset.action;
    if (action === 'layout') {
      state.layout = btn.dataset.layout;
      if (btn.dataset.mv) state.multiViewCount = Number(btn.dataset.mv) === 4 ? 4 : 2;
      applyLayoutClasses();
      updateHudBadges();
      renderCurrentView();
      syncAllVideoSlots();
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'sport') {
      state.sport = btn.dataset.sport;
      state.gameId = null;
      state.summaryBuffer = [];
      updateHudBadges();
      refreshScoreboard(true);
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'pickGame') {
      selectGame(btn.dataset.gameId, state.layout === 'wall' ? 'stage' : null);
      toggleDrawer(false);
    } else if (action === 'selectSlot') {
      state.selectedDrawerSlot = Number(btn.dataset.slot) || 0;
      renderDrawerState();
    } else if (action === 'assignChannel') {
      const ch = state.channels[Number(btn.dataset.chIdx)];
      if (!ch) return;
      const idx = state.selectedDrawerSlot;
      state.videoSlots[idx] = {
        source: ch.source,
        channelId: ch.channelId,
        streamUrl: ch.streamUrl,
        name: ch.name,
        number: ch.number,
        mediaType: ch.mediaType,
        mode: 'video'
      };
      if (state.layout === 'stage' || state.layout === 'wall') {
        state.layout = idx === 0 ? 'split' : 'multiview';
        if (idx >= 2) state.multiViewCount = 4;
        applyLayoutClasses();
      }
      state.activeAudioSlot = idx;
      state.muted = false;
      updateHudBadges();
      syncAllVideoSlots();
      scheduleReportState();
      renderDrawerState();
      showToast(`Tuned Slot ${idx + 1} → ${ch.name}`);
    } else if (action === 'focusSlotAudio') {
      state.activeAudioSlot = state.selectedDrawerSlot;
      state.muted = false;
      updateSlotAudioAndLabels();
      scheduleReportState();
      renderDrawerState();
      showToast(`🔊 Audio Focus → Slot ${state.activeAudioSlot + 1}`);
    } else if (action === 'clearActiveSlot') {
      const idx = state.selectedDrawerSlot;
      state.videoSlots[idx] = null;
      stopSlotPlayer(idx, true);
      updateSlotAudioAndLabels();
      scheduleReportState();
      renderDrawerState();
      showToast(`Cleared Slot ${idx + 1}`);
    } else if (action === 'toggleMode') {
      state.mode = state.mode === 'live' ? 'demo' : 'live';
      state.summaryBuffer = [];
      updateHudBadges();
      refreshScoreboard(true);
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'delayStep') {
      const delta = Number(btn.dataset.delta) || 0;
      state.syncDelaySec = Math.max(0, Math.min(45, state.syncDelaySec + delta));
      updateHudBadges();
      renderBufferedGame();
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'toggleCycle') {
      state.autoCycle.enabled = !state.autoCycle.enabled;
      restartAutoCycleTimer();
      updateHudBadges();
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'toggleMute') {
      state.muted = !state.muted;
      updateSlotAudioAndLabels();
      scheduleReportState();
      renderDrawerState();
    } else if (action === 'cycleTimezone') {
      if (window.FieldCastTime) {
        window.FieldCastTime.cyclePreference();
        state.games.forEach(g => window.FieldCastTime.localizeGame(g));
        renderCurrentView();
        if (state.activeGameSummary) renderBufferedGame();
        renderDrawerState();
        showToast(`🕒 Timezone: ${window.FieldCastTime.getSummaryLabel()}`);
      }
    } else if (action === 'openSetup') {
      if (window.FieldCastTv && typeof window.FieldCastTv.openSetup === 'function') {
        window.FieldCastTv.openSetup();
      } else {
        const nextName = window.prompt('Display Name for this TV:', state.displayName);
        if (nextName && nextName.trim()) {
          state.displayName = nextName.trim();
          try { localStorage.setItem('fieldcast_tv_display_name', state.displayName); } catch {}
          updateHudBadges();
          scheduleReportState();
        }
      }
    }
  }

  // ========================
  // D-PAD SPATIAL NAVIGATION
  // ========================
  function moveDrawerFocus(direction) {
    const rows = [
      [$('tvCloseDrawerBtn')],
      ...[...document.querySelectorAll('#tvDrawer [data-nav-row]')].map(r => [...r.querySelectorAll('button.tv-btn')])
    ].filter(r => r.length > 0);

    const active = document.activeElement;
    let rIdx = 0;
    let cIdx = 0;
    let found = false;
    for (let r = 0; r < rows.length; r++) {
      const c = rows[r].indexOf(active);
      if (c !== -1) {
        rIdx = r;
        cIdx = c;
        found = true;
        break;
      }
    }
    if (!found) {
      rows[0][0]?.focus();
      return;
    }

    if (direction === 'left') cIdx = Math.max(0, cIdx - 1);
    else if (direction === 'right') cIdx = Math.min(rows[rIdx].length - 1, cIdx + 1);
    else if (direction === 'up') {
      rIdx = Math.max(0, rIdx - 1);
      cIdx = Math.min(cIdx, rows[rIdx].length - 1);
    } else if (direction === 'down') {
      rIdx = Math.min(rows.length - 1, rIdx + 1);
      cIdx = Math.min(cIdx, rows[rIdx].length - 1);
    }

    const target = rows[rIdx]?.[cIdx];
    if (target) {
      target.focus();
      target.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }

  function handleNavKey(key) {
    wakeHud();
    const k = String(key || '').toLowerCase();

    if (k === 'menu' || k === 'm') {
      toggleDrawer();
      return true;
    }

    if (state.drawerOpen) {
      if (k === 'back' || k === 'escape' || k === 'backspace') {
        toggleDrawer(false);
        return true;
      }
      if (k === 'left' || k === 'arrowleft') { moveDrawerFocus('left'); return true; }
      if (k === 'right' || k === 'arrowright') { moveDrawerFocus('right'); return true; }
      if (k === 'up' || k === 'arrowup') { moveDrawerFocus('up'); return true; }
      if (k === 'down' || k === 'arrowdown') { moveDrawerFocus('down'); return true; }
      if (k === 'enter' || k === 'ok' || k === 'select' || k === ' ') {
        if (document.activeElement && document.activeElement.classList.contains('tv-btn')) {
          document.activeElement.click();
          return true;
        }
      }
      return false;
    }

    // Main viewport navigation (drawer closed)
    if (k === 'enter' || k === 'ok' || k === 'select') {
      if (state.layout === 'multiview') {
        const slot = state.videoSlots[state.focusedMvSlot];
        if (!slot) {
          state.selectedDrawerSlot = state.focusedMvSlot;
          toggleDrawer(true);
        } else if (state.activeAudioSlot !== state.focusedMvSlot || state.muted) {
          state.activeAudioSlot = state.focusedMvSlot;
          state.muted = false;
          updateSlotAudioAndLabels();
          scheduleReportState();
          showToast(`🔊 Audio Focus → Slot ${state.focusedMvSlot + 1} (${slot.name})`, 2000);
        } else {
          state.selectedDrawerSlot = state.focusedMvSlot;
          toggleDrawer(true);
        }
        return true;
      }
      if (state.layout === 'wall') {
        const g = state.games[state.focusedWallIdx];
        if (g) selectGame(g.id, 'stage');
        else toggleDrawer(true);
        return true;
      }
      toggleDrawer(true);
      return true;
    }

    if (k === 'back' || k === 'escape' || k === 'backspace') {
      toggleDrawer(true);
      return true;
    }

    if (k === 'mute' || k === 'playpause') {
      state.muted = !state.muted;
      updateSlotAudioAndLabels();
      scheduleReportState();
      showToast(state.muted ? '🔇 Muted' : '🔊 Unmuted', 1600);
      return true;
    }

    if (state.layout === 'multiview') {
      const maxSlot = state.multiViewCount === 4 ? 3 : 1;
      if (k === 'left' || k === 'arrowleft') state.focusedMvSlot = Math.max(0, state.focusedMvSlot - 1);
      else if (k === 'right' || k === 'arrowright') state.focusedMvSlot = Math.min(maxSlot, state.focusedMvSlot + 1);
      else if (k === 'up' || k === 'arrowup') state.focusedMvSlot = Math.max(0, state.focusedMvSlot - 2);
      else if (k === 'down' || k === 'arrowdown') state.focusedMvSlot = Math.min(maxSlot, state.focusedMvSlot + 2);
      else return false;
      updateSlotAudioAndLabels();
      return true;
    }

    if (state.layout === 'wall') {
      const total = Math.min(12, state.games.length);
      if (!total) return false;
      if (k === 'left' || k === 'arrowleft') state.focusedWallIdx = Math.max(0, state.focusedWallIdx - 1);
      else if (k === 'right' || k === 'arrowright') state.focusedWallIdx = Math.min(total - 1, state.focusedWallIdx + 1);
      else if (k === 'up' || k === 'arrowup') state.focusedWallIdx = Math.max(0, state.focusedWallIdx - 3);
      else if (k === 'down' || k === 'arrowdown') state.focusedWallIdx = Math.min(total - 1, state.focusedWallIdx + 3);
      else return false;
      renderWall();
      return true;
    }

    // Stage / Split view shortcuts
    if (k === 'left' || k === 'arrowleft' || k === 'channeldown') {
      stepGame(-1);
      return true;
    }
    if (k === 'right' || k === 'arrowright' || k === 'channelup') {
      stepGame(1);
      return true;
    }
    if (k === 'up' || k === 'arrowup' || k === 'down' || k === 'arrowdown' || k === 'info') {
      toggleDrawer(true);
      return true;
    }
    return false;
  }

  // Expose for Android TV native KeyEvent bridge
  window.FieldCastTvKey = function (keyName) {
    return handleNavKey(keyName);
  };

  document.addEventListener('keydown', ev => {
    const map = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
      Enter: 'enter',
      ' ': 'enter',
      Escape: 'back',
      Backspace: 'back',
      m: 'menu',
      M: 'menu',
      ContextMenu: 'menu',
      ChannelUp: 'channelup',
      ChannelDown: 'channeldown',
      MediaPlayPause: 'playpause',
      AudioVolumeMute: 'mute'
    };
    const mapped = map[ev.key];
    if (mapped && handleNavKey(mapped)) {
      ev.preventDefault();
    }
  });

  // Wire click events for mouse/pointer/remote-click
  $('tvCloseDrawerBtn').addEventListener('click', () => toggleDrawer(false));
  $('tvDrawer').addEventListener('click', ev => {
    const btn = ev.target.closest('button[data-action]');
    if (btn) handleDrawerClick(btn);
  });
  $('tvDrawerBackdrop').addEventListener('click', ev => {
    if (ev.target === $('tvDrawerBackdrop')) toggleDrawer(false);
  });
  $('tvHintChip').addEventListener('click', () => toggleDrawer(true));

  for (let i = 0; i < 4; i++) {
    $(`tvMvTile${i}`).addEventListener('click', () => {
      state.focusedMvSlot = i;
      handleNavKey('enter');
    });
  }

  // ========================
  // BOOTSTRAP
  // ========================
  async function init() {
    applyLayoutClasses();
    updateHudBadges();
    wakeHud();
    connectSse();
    await Promise.all([loadPreferences(), loadTunerChannels()]);
    await refreshScoreboard(true);
    scheduleReportState();

    // Poll sports every 8s, channels every 60s
    pollTimer = setInterval(() => {
      refreshScoreboard(false);
    }, 8000);
    setInterval(() => {
      if (state.syncDelaySec > 0) renderBufferedGame();
    }, 1000);
    setInterval(loadTunerChannels, 60000);
  }

  init();
})();
