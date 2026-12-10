/**
 * FieldCast Main Application Controller
 * - Multi-sport live scoreboard & active game summary (NFL Football + NCAA Men's Basketball)
 * - Spoiler-Free Time-Shift Ring Buffer for Graphics Delay (+0s..+45s)
 * - Three switchable views: Broadcast Gamecast (1), Multi-Game Wall (2), TV Mode (3)
 * - Interactive Drive / Shot Chart & Play-by-Play highlighting
 * - Version mark syncing Web UI, Server, and Android Chromebook APK versions
 */

(function () {
  const WEB_UI_VERSION = '1.3.0';

  const SPORT_CONFIG = {
    nfl: {
      id: 'nfl',
      label: 'NFL',
      displayName: 'NFL Football',
      sportType: 'football',
      wallTitle: 'Multi-Game RedZone Wall',
      wallTabLabel: 'RedZone Wall',
      alertBadge: 'RED ZONE',
      alertShort: 'RZ',
      liveToast: 'Switched to Live ESPN NFL Feed',
      demoToast: 'Switched to Live Sunday NFL Simulation (ticks every 9s)'
    },
    ncaab: {
      id: 'ncaab',
      label: 'NCAAB',
      displayName: 'NCAA Basketball',
      sportType: 'basketball',
      wallTitle: 'Multi-Game NCAA Wall',
      wallTabLabel: 'Multi-Game Wall',
      alertBadge: 'CRUNCH TIME',
      alertShort: 'CRUNCH',
      liveToast: 'Switched to Live ESPN NCAA Basketball Feed',
      demoToast: 'Switched to Live Top-25 College Basketball Simulation'
    }
  };

  function getSavedSport() {
    try {
      const saved = localStorage.getItem('fieldcast_sport');
      if (saved && SPORT_CONFIG[saved]) return saved;
    } catch {}
    return 'nfl';
  }

  const state = {
    sport: getSavedSport(),
    feedMode: 'live', // 'live' | 'demo'
    layoutMode: 'gamecast', // 'gamecast' | 'redzone' | 'tv'
    selectedGameId: null,
    selectedDriveId: '__current__',
    highlightedPlayId: null,
    rzOnlyLive: false,

    // Time-shift ring buffers for spoiler-free graphics delay
    scoreboardHistory: [], // [{ ts, data }]
    summaryHistory: new Map(), // gameId -> [{ ts, data }]

    // Currently rendered snapshots
    scoreboard: null,
    summary: null,
    lastScores: { away: null, home: null },
    lastBannerPlayId: null
  };

  let pollTimer = null;
  let tvIdleTimer = null;
  let toastTimer = null;

  function getSportMeta() {
    return SPORT_CONFIG[state.sport] || SPORT_CONFIG.nfl;
  }

  function isBasketball(obj) {
    if (obj?.sportType === 'basketball' || obj?.sport === 'ncaab' || obj?.sport === 'nba') return true;
    return getSportMeta().sportType === 'basketball';
  }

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

  function formatTeamWithRank(team) {
    const rankHtml = team?.rank && team.rank <= 25
      ? `<span class="team-rank">#${team.rank}</span>`
      : '';
    return `${rankHtml}${esc(team?.abbreviation || '---')}`;
  }

  function formatPeriodShort(period, basketball) {
    const p = Number(period || 1);
    if (basketball) {
      if (p === 1) return '1H';
      if (p === 2) return '2H';
      return p === 3 ? 'OT' : `${p - 2}OT`;
    }
    return p <= 4 ? `Q${p}` : (p === 5 ? 'OT' : `${p - 4}OT`);
  }

  // ======================== VERSION MARK ========================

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
        parts.push(`Android APK v${androidVer || '1.0.0'}${androidBuild ? ` (#${androidBuild})` : ''}`);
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

  // ======================== TIME-SHIFT BUFFER ========================

  function pushHistory(list, data) {
    const now = Date.now();
    list.push({ ts: now, data });
    // Keep last 70 seconds of snapshots (comfortably exceeds max +45s delay)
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
      if (list[i].ts <= targetTs) {
        chosen = list[i].data;
      } else {
        break;
      }
    }
    return chosen;
  }

  // ======================== DATA POLLING ========================

  async function pollData() {
    const activeSport = state.sport;
    const modeQs = state.feedMode === 'demo' ? '?mode=demo' : '';
    try {
      const sbRes = await fetch(`/api/sports/${activeSport}/scoreboard${modeQs}`);
      if (!sbRes.ok) throw new Error(`HTTP ${sbRes.status}`);
      const sbData = await sbRes.json();

      // Guard against stale response if user switched sports mid-fetch
      if (state.sport !== activeSport) return;

      pushHistory(state.scoreboardHistory, sbData);

      // Pick default game if none selected or not found in current feed mode
      const games = sbData.games || [];
      if (!state.selectedGameId || !games.some(g => g.id === state.selectedGameId)) {
        const firstLive = games.find(g => g.status?.state === 'in');
        state.selectedGameId = firstLive ? firstLive.id : (games[0]?.id || null);
        state.selectedDriveId = '__current__';
        state.highlightedPlayId = null;
        state.lastScores = { away: null, home: null };
      }

      // Fetch detailed summary for the selected game
      if (state.selectedGameId) {
        const sumRes = await fetch(`/api/sports/${activeSport}/games/${encodeURIComponent(state.selectedGameId)}${modeQs}`);
        if (sumRes.ok && state.sport === activeSport) {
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
      state.scoreboard = sb;
      renderHeaderWeek(sb);
      renderTicker(sb);
      if (state.layoutMode === 'redzone') {
        renderRedZoneWall(sb);
      }
    }

    if (state.selectedGameId) {
      const hist = state.summaryHistory.get(state.selectedGameId);
      const sum = pickDelayedSnapshot(hist, delaySec);
      if (sum) {
        state.summary = sum;
        renderGamecast(sum);
      }
    }
  }

  // ======================== RENDERING: HEADER & TICKER ========================

  function syncSportUiLabels() {
    const meta = getSportMeta();
    document.querySelectorAll('.sport-btn[data-sport]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sport === state.sport);
    });
    const wallTab = document.getElementById('modeWallLabel');
    if (wallTab) wallTab.textContent = meta.wallTabLabel;
    const wallHeading = document.getElementById('wallHeading');
    if (wallHeading) wallHeading.textContent = meta.wallTitle;
    const alertTag = document.getElementById('sbRedzone');
    if (alertTag) alertTag.textContent = meta.alertBadge;
  }

  function renderHeaderWeek(sb) {
    const meta = getSportMeta();
    const weekEl = document.getElementById('weekLabel');
    if (weekEl) {
      weekEl.textContent = sb.week ? `${meta.label} · ${sb.week}` : `${meta.label} LIVE`;
    }
    const dot = document.getElementById('liveDot');
    if (dot) {
      dot.classList.toggle('sim', sb.mode === 'demo');
    }
  }

  function renderTicker(sb) {
    const wrap = document.getElementById('tickerGames');
    const games = sb.games || [];
    const meta = getSportMeta();
    const bball = isBasketball(sb);

    if (!games.length) {
      wrap.innerHTML = `<div class="ticker-loading">No ${esc(meta.displayName)} games scheduled right now. Switch to SIM mode in the top-right to test live action!</div>`;
      return;
    }

    wrap.innerHTML = games.map(g => {
      const isSelected = g.id === state.selectedGameId;
      const isLive = g.status?.state === 'in';
      const isAlert = Boolean(isLive && (bball ? g.situation?.isCrunchTime : g.situation?.isRedZone));
      const net = (g.broadcasts || [])[0] || '';
      const awayPoss = isLive && g.situation?.possessionSide === 'away';
      const homePoss = isLive && g.situation?.possessionSide === 'home';

      return `
        <button class="ticker-card ${isSelected ? 'selected' : ''} ${isAlert ? 'is-redzone' : ''}" data-gid="${esc(g.id)}">
          <div class="ticker-head">
            <span class="${isLive ? 'ticker-state-live' : ''}">${esc(g.status?.shortDetail || '')}</span>
            ${isAlert ? `<span class="ticker-rz">${esc(meta.alertShort)}</span>` : `<span class="ticker-net">${esc(net)}</span>`}
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
              <span>${formatTeamWithRank(g.away)}</span>
              ${awayPoss ? '<span class="ticker-poss"></span>' : ''}
            </span>
            <span>${g.away.score}</span>
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
              <span>${formatTeamWithRank(g.home)}</span>
              ${homePoss ? '<span class="ticker-poss"></span>' : ''}
            </span>
            <span>${g.home.score}</span>
          </div>
        </button>
      `;
    }).join('');

    wrap.querySelectorAll('.ticker-card').forEach(btn => {
      btn.addEventListener('click', () => selectGame(btn.dataset.gid));
    });
  }

  async function selectGame(gameId, switchToGamecast = false) {
    if (switchToGamecast && state.layoutMode === 'redzone') {
      setLayoutMode('gamecast');
    }
    state.selectedGameId = gameId;
    state.selectedDriveId = '__current__';
    state.highlightedPlayId = null;
    state.lastScores = { away: null, home: null };
    state.lastBannerPlayId = null;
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

    const bball = isBasketball(g);
    const meta = getSportMeta();
    const away = g.away;
    const home = g.home;
    const sit = g.situation;
    const isLive = g.status?.state === 'in';

    // Scorebug Away
    document.getElementById('sbAwayStripe').style.background = away.color;
    const awayLogo = document.getElementById('sbAwayLogo');
    awayLogo.src = away.logo || '';
    awayLogo.alt = away.displayName;
    document.getElementById('sbAwayAbbr').innerHTML = formatTeamWithRank(away);
    document.getElementById('sbAwayRecord').textContent = away.record || '';
    document.getElementById('sbAwayPoss').classList.toggle('hidden', !(isLive && sit?.possessionSide === 'away'));
    renderTimeoutPips('sbAwayTimeouts', sit?.awayTimeouts ?? away.timeouts, !bball);

    // Scorebug Home
    document.getElementById('sbHomeStripe').style.background = home.color;
    const homeLogo = document.getElementById('sbHomeLogo');
    homeLogo.src = home.logo || '';
    homeLogo.alt = home.displayName;
    document.getElementById('sbHomeAbbr').innerHTML = formatTeamWithRank(home);
    document.getElementById('sbHomeRecord').textContent = home.record || '';
    document.getElementById('sbHomePoss').classList.toggle('hidden', !(isLive && sit?.possessionSide === 'home'));
    renderTimeoutPips('sbHomeTimeouts', sit?.homeTimeouts ?? home.timeouts, !bball);

    // Score change flash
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
      if (bball) {
        periodEl.textContent = g.status.isHalftime
          ? 'HALF'
          : (g.status.periodLabel || formatPeriodShort(g.status.period, true));
      } else {
        const qLabels = ['', '1ST', '2ND', '3RD', '4TH', 'OT'];
        periodEl.textContent = g.status.isHalftime ? 'HALF' : (qLabels[g.status.period] || `Q${g.status.period}`);
      }
      clockEl.textContent = g.status.isHalftime ? '' : (g.status.clock || '0:00');
    } else {
      periodEl.textContent = g.status.state === 'post' ? 'FINAL' : 'PRE';
      clockEl.textContent = g.status.shortDetail || '';
    }

    const alertEl = document.getElementById('sbRedzone');
    alertEl.textContent = meta.alertBadge;
    const isAlert = bball ? Boolean(isLive && sit?.isCrunchTime) : Boolean(isLive && sit?.isRedZone);
    alertEl.classList.toggle('hidden', !isAlert);

    const downDistEl = document.getElementById('sbDownDist');
    if (isLive && sit?.downDistanceText) {
      downDistEl.textContent = sit.downDistanceText;
    } else if (isLive && g.status.isHalftime) {
      downDistEl.textContent = 'HALFTIME';
    } else if (g.status.state === 'post') {
      downDistEl.textContent = g.status.detail || 'FINAL';
    } else {
      downDistEl.textContent = g.odds?.details ? `${g.status.shortDetail} · ${g.odds.details}` : (g.status.detail || 'Scheduled');
    }

    // Broadcast Network + Quick Local Tune button
    const broadcasts = g.broadcasts || [];
    const bcChip = document.getElementById('sbBroadcast');
    const quickTuneBtn = document.getElementById('quickTuneBtn');
    if (broadcasts.length) {
      bcChip.textContent = broadcasts.join(' / ');
      bcChip.classList.remove('hidden');
      window.MediaController.updateGameBroadcasts(broadcasts);

      const matched = window.MediaController.findBestMatchForBroadcasts(broadcasts);
      quickTuneBtn.classList.remove('hidden');
      quickTuneBtn.textContent = matched
        ? (matched.isGoogleTv
            ? `${matched.captureLabel || 'TV'} · ${matched.name}`
            : (matched.isExternal ? `Watch on ${matched.name} ↗` : `Tune ${matched.name}`))
        : `Tune ${broadcasts[0]}`;
      quickTuneBtn.title = matched?.isGoogleTv
        ? `Launch ${matched.name} on Google TV Streamer & tune ${matched.captureLabel || 'Capture Channel'}`
        : (matched?.isExternal
            ? `Open ${matched.name} for ${broadcasts.join(' / ')}`
            : `Tune matching local channel for ${broadcasts.join(' / ')}`);
      quickTuneBtn.onclick = () => window.MediaController.tuneMatchingChannel(broadcasts);
    } else {
      bcChip.classList.add('hidden');
      quickTuneBtn.classList.add('hidden');
    }

    const venueEl = document.getElementById('sbVenue');
    const rawWeather = String(g.weather?.displayValue || '').trim();
    const cleanWeather = rawWeather && /[a-zA-Z]/.test(rawWeather) ? rawWeather : '';
    const tempPart = g.weather?.temperature !== null && g.weather?.temperature !== undefined
      ? `${g.weather.temperature}°F`
      : '';
    const weatherCombined = [tempPart, cleanWeather].filter(Boolean).join(' · ');
    const cityState = !weatherCombined && g.venue?.city
      ? [g.venue.city, g.venue.state].filter(Boolean).join(', ')
      : '';
    const venueExtra = weatherCombined || cityState;
    venueEl.textContent = g.venue?.name
      ? `${g.venue.name}${venueExtra ? ' · ' + venueExtra : ''}`
      : venueExtra;

    const heroContainer = document.getElementById('heroFieldContainer');
    const banner = document.getElementById('fieldEventBanner');

    if (bball) {
      // Build basketball period/filter entries for Play-by-Play & Shot Chart
      const allPlays = summary.plays || [];
      const periodsPresent = [...new Set(allPlays.map(p => Number(p.period || 1)))].sort((a, b) => b - a);
      const filterEntries = [
        { key: '__current__', label: `All Plays (${allPlays.length})`, plays: allPlays },
        { key: '__scoring__', label: 'Scoring Plays Only', plays: allPlays.filter(p => p.scoringPlay) }
      ];
      for (const per of periodsPresent) {
        const pLabel = per === 1 ? '1st Half' : per === 2 ? '2nd Half' : (per === 3 ? 'Overtime' : `${per - 2}OT`);
        const pPlays = allPlays.filter(p => Number(p.period || 1) === per);
        filterEntries.push({ key: `period-${per}`, label: `${pLabel} (${pPlays.length})`, plays: pPlays });
      }

      const selectedEntry = filterEntries.find(e => e.key === state.selectedDriveId) || filterEntries[0];
      const visibleShots = (selectedEntry?.plays || []).filter(p => p.shootingPlay && p.coordinate);

      window.CourtRenderer.renderHeroCourt(
        heroContainer,
        g,
        visibleShots,
        state.highlightedPlayId
      );

      const latestPlay = allPlays[allPlays.length - 1];
      if (isLive && latestPlay && (latestPlay.playKind === 'three_pt' || latestPlay.playKind === 'dunk')) {
        document.getElementById('bannerKicker').textContent = latestPlay.playKind === 'three_pt' ? '3-POINTER!' : 'SLAM DUNK!';
        document.getElementById('bannerDetail').textContent = latestPlay.text.slice(0, 96);
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }

      const lastText = sit?.lastPlayText || latestPlay?.text || (g.status.state === 'pre' ? `Tip-off: ${g.status.detail}` : 'Game complete.');
      document.getElementById('lastPlayText').textContent = lastText;
      renderLinescoreMini(away, home, true);
      renderBasketballPlayByPlay(filterEntries, selectedEntry);
    } else {
      // Football (NFL)
      const allDrives = [];
      if (summary.drives?.current) allDrives.push({ key: '__current__', label: `Current: ${summary.drives.current.teamAbbr} (${summary.drives.current.description})`, drive: summary.drives.current });
      (summary.drives?.previous || []).forEach((d, idx) => {
        allDrives.push({
          key: d.id || `prev-${idx}`,
          label: `${d.teamAbbr || 'Drive'} · ${d.result || d.description}`,
          drive: d
        });
      });

      const selectedEntry = allDrives.find(d => d.key === state.selectedDriveId) || allDrives[0] || null;
      const activeDrive = selectedEntry?.drive || null;

      window.FieldRenderer.renderHeroField(
        heroContainer,
        g,
        activeDrive,
        state.highlightedPlayId
      );

      const latestPlay = summary.drives?.current?.plays?.slice(-1)[0];
      if (latestPlay && (latestPlay.playKind === 'touchdown' || latestPlay.playKind === 'turnover' || latestPlay.playKind === 'field_goal')) {
        const kicker = latestPlay.playKind === 'touchdown' ? 'TOUCHDOWN'
          : latestPlay.playKind === 'field_goal' ? 'FIELD GOAL'
          : 'TURNOVER';
        document.getElementById('bannerKicker').textContent = kicker;
        document.getElementById('bannerDetail').textContent = latestPlay.text.slice(0, 96);
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }

      const lastText = sit?.lastPlayText || latestPlay?.text || (g.status.state === 'pre' ? `Kickoff: ${g.status.detail}` : 'Game complete.');
      document.getElementById('lastPlayText').textContent = lastText;
      renderLinescoreMini(away, home, false);
      renderPlayByPlay(allDrives, selectedEntry);
    }

    // Render Win Probability, Scoring Summary, Stats, Leaders
    renderWinProbAndScoring(summary, bball);
    renderTeamStats(summary.teamStats, away, home);
    renderLeaders(summary.leaders, away, home);
  }

  function renderLinescoreMini(away, home, bball) {
    const el = document.getElementById('linescoreMini');
    const minCols = bball ? 2 : 4;
    const count = Math.max(minCols, away.linescores?.length || minCols, home.linescores?.length || minCols);
    const headers = Array.from({ length: count }, (_, i) => {
      if (bball) {
        if (i === 0) return '1H';
        if (i === 1) return '2H';
        return i === 2 ? 'OT' : `${i - 1}OT`;
      }
      return i < 4 ? `Q${i + 1}` : `OT${i - 3 || ''}`;
    });
    const rowCells = (ls) => Array.from({ length: count }, (_, i) => `<td>${ls?.[i] ?? 0}</td>`).join('');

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

  function renderBasketballPlayByPlay(filterEntries, selectedEntry) {
    const select = document.getElementById('driveSelect');
    const summaryStrip = document.getElementById('driveSummaryStrip');
    const listEl = document.getElementById('pbpList');

    select.innerHTML = filterEntries.map(e =>
      `<option value="${esc(e.key)}" ${e.key === selectedEntry?.key ? 'selected' : ''}>${esc(e.label)}</option>`
    ).join('');

    const plays = [...(selectedEntry?.plays || [])].reverse();
    if (!plays.length) {
      summaryStrip.textContent = 'Play-by-play & shot chart will appear once the game tips off.';
      listEl.innerHTML = `<div style="padding:16px;color:var(--text-muted);font-size:12px;">No plays recorded yet.</div>`;
      return;
    }

    const shotCount = plays.filter(p => p.shootingPlay && p.coordinate).length;
    summaryStrip.textContent = `${plays.length} plays · ${shotCount} plotted shots (click any shot to highlight on court)`;

    listEl.innerHTML = plays.slice(0, 120).map(p => {
      const isHighlighted = p.id === state.highlightedPlayId;
      const ptsBadge = p.scoringPlay
        ? `+${p.scoreValue || 2} PTS`
        : (p.playKind === 'turnover' ? 'TOV' : p.playKind === 'foul' ? 'FOUL' : p.playKind === 'miss' ? 'MISS' : (p.typeText || '').slice(0, 14));
      const yClass = p.scoringPlay ? 'pos' : (p.playKind === 'turnover' || p.playKind === 'foul' ? 'neg' : '');
      const cls = [
        'pbp-item',
        isHighlighted ? 'highlighted' : '',
        p.scoringPlay ? 'is-score' : '',
        p.playKind === 'turnover' ? 'is-turnover' : ''
      ].filter(Boolean).join(' ');

      return `
        <div class="${cls}" data-play-id="${esc(p.id)}">
          <div class="pbp-meta">
            <span>${formatPeriodShort(p.period, true)} · ${esc(p.clock)}${p.teamAbbr ? ' · ' + esc(p.teamAbbr) : ''} · ${p.awayScore}-${p.homeScore}</span>
            <span class="pbp-yards ${yClass}">${esc(ptsBadge)}</span>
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

  function renderPlayByPlay(allDrives, selectedEntry) {
    const select = document.getElementById('driveSelect');
    const summaryStrip = document.getElementById('driveSummaryStrip');
    const listEl = document.getElementById('pbpList');

    if (!allDrives.length) {
      select.innerHTML = '<option>No drives yet</option>';
      summaryStrip.textContent = 'Drives will appear once kickoff begins.';
      listEl.innerHTML = '';
      return;
    }

    select.innerHTML = allDrives.map(d =>
      `<option value="${esc(d.key)}" ${d.key === selectedEntry?.key ? 'selected' : ''}>${esc(d.label)}</option>`
    ).join('');

    const drive = selectedEntry?.drive;
    summaryStrip.textContent = drive
      ? `${drive.teamAbbr || ''} · ${drive.description || ''}${drive.result ? ' · Result: ' + drive.result : ''}`
      : '';

    const plays = [...(drive?.plays || [])].reverse();
    if (!plays.length) {
      listEl.innerHTML = `<div style="padding:16px;color:var(--text-muted);font-size:12px;">No plays recorded in this drive yet.</div>`;
      return;
    }

    listEl.innerHTML = plays.map(p => {
      const isHighlighted = p.id === state.highlightedPlayId;
      const yClass = p.statYardage > 0 ? 'pos' : (p.statYardage < 0 ? 'neg' : '');
      const yText = p.statYardage !== 0 ? `${p.statYardage > 0 ? '+' : ''}${p.statYardage} YD` : (p.typeText || '');
      const cls = [
        'pbp-item',
        isHighlighted ? 'highlighted' : '',
        p.scoringPlay ? 'is-score' : '',
        p.playKind === 'turnover' ? 'is-turnover' : ''
      ].filter(Boolean).join(' ');

      return `
        <div class="${cls}" data-play-id="${esc(p.id)}">
          <div class="pbp-meta">
            <span>Q${p.period} · ${esc(p.clock)} ${p.downDistanceText ? '· ' + esc(p.downDistanceText) : ''}</span>
            <span class="pbp-yards ${yClass}">${esc(yText)}</span>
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

  function renderWinProbAndScoring(summary, bball) {
    const wp = summary.winProbability || [];
    const away = summary.game.away;
    const home = summary.game.home;

    const latestWp = wp[wp.length - 1];
    const homePct = latestWp ? Math.round(latestWp.homeWinPct * 100) : 50;
    const awayPct = 100 - homePct;

    const awayLbl = document.getElementById('wpAwayLabel');
    const homeLbl = document.getElementById('wpHomeLabel');
    awayLbl.textContent = `${away.abbreviation} ${awayPct}%`;
    awayLbl.style.color = away.color === '#000000' ? '#e2e8f0' : '#f8fafc';
    homeLbl.textContent = `${home.abbreviation} ${homePct}%`;
    homeLbl.style.color = '#f8fafc';

    window.FieldRenderer.renderWinProbChart(document.getElementById('winprobChart'), wp, away, home);

    const sList = document.getElementById('scoringList');
    const plays = [...(summary.scoringPlays || [])].reverse();
    if (!plays.length) {
      sList.innerHTML = `<div style="font-size:12px;color:var(--text-muted);padding:12px 0;">No scoring plays yet.</div>`;
      return;
    }

    sList.innerHTML = plays.map(sp => `
      <div class="scoring-item" style="border-left-color:${esc(sp.teamColor || '#f5c518')}">
        <div>
          <div class="scoring-meta">${formatPeriodShort(sp.period, bball)} ${esc(sp.clock)} · ${esc(sp.teamAbbr)} · ${away.abbreviation} ${sp.awayScore} - ${home.abbreviation} ${sp.homeScore}</div>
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

  // ======================== VIEW 2: MULTI-GAME WALL ========================

  function renderRedZoneWall(sb) {
    const grid = document.getElementById('redzoneGrid');
    const countEl = document.getElementById('redzoneCount');
    const bball = isBasketball(sb);
    const meta = getSportMeta();
    let games = sb.games || [];

    const liveCount = games.filter(g => g.status?.state === 'in').length;
    const alertCount = games.filter(g => g.status?.state === 'in' && (bball ? g.situation?.isCrunchTime : g.situation?.isRedZone)).length;
    countEl.textContent = `${liveCount} Live Game${liveCount === 1 ? '' : 's'}${alertCount ? ` · ${alertCount} in ${bball ? 'Crunch Time' : 'Red Zone'}` : ''}`;

    if (state.rzOnlyLive) {
      games = games.filter(g => g.status?.state !== 'post');
    }

    if (!games.length) {
      grid.innerHTML = `<div style="color:var(--text-secondary);padding:20px;">No games match this filter. Uncheck "Active &amp; Upcoming Only" or switch to SIM mode.</div>`;
      return;
    }

    grid.innerHTML = games.slice(0, 40).map(g => {
      const isLive = g.status?.state === 'in';
      const isAlert = Boolean(isLive && (bball ? g.situation?.isCrunchTime : g.situation?.isRedZone));
      const net = (g.broadcasts || [])[0] || '';
      const miniHtml = bball
        ? window.CourtRenderer.renderMiniCourtHtml(g)
        : window.FieldRenderer.renderMiniFieldHtml(g);

      const wallMatch = net ? window.MediaController.findBestMatchForBroadcasts(g.broadcasts || []) : null;
      const wallBtnLabel = wallMatch?.isGoogleTv
        ? `${wallMatch.captureLabel || 'TV'} · ${wallMatch.name}`
        : (wallMatch?.isExternal ? `${wallMatch.name} ↗` : `Tune ${net}`);
      const wallBtnTitle = wallMatch?.isGoogleTv
        ? `Launch ${wallMatch.name} on Google TV Streamer & tune ${wallMatch.captureLabel || 'Capture Ch'}`
        : (wallMatch?.isExternal ? `Open ${wallMatch.name}` : `Tune local ${net} channel`);

      return `
        <article class="rz-card ${isAlert ? 'is-redzone' : ''}" data-rz-gid="${esc(g.id)}">
          <div class="rz-card-head">
            <div class="rz-teams">
              <span class="rz-team-chip">
                ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
                ${formatTeamWithRank(g.away)} ${g.away.score}
              </span>
              <span style="color:var(--text-muted);font-size:14px;">@</span>
              <span class="rz-team-chip">
                ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
                ${formatTeamWithRank(g.home)} ${g.home.score}
              </span>
            </div>
            <div class="rz-clock-wrap">
              <span>${isAlert ? `<span class="ticker-rz">${esc(meta.alertBadge)}</span> ` : ''}${esc(g.status?.shortDetail || '')}</span>
              <span class="rz-down">${esc(g.situation?.shortDownDistanceText || net)}</span>
            </div>
          </div>

          <div class="rz-minifield">
            ${miniHtml}
          </div>

          <div class="rz-card-foot">
            <div class="rz-last-play" title="${esc(g.situation?.lastPlayText || '')}">
              ${esc(g.situation?.lastPlayText || (net ? `Broadcast: ${net}` : g.status?.detail || ''))}
            </div>
            <div class="rz-actions">
              ${net ? `<button class="ch-btn" data-rz-tune="${esc(g.id)}" title="${esc(wallBtnTitle)}">${esc(wallBtnLabel)}</button>` : ''}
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
          const m = window.MediaController.findBestMatchForBroadcasts(game.broadcasts || []);
          if (m && !m.isExternal) {
            window.MediaController.setPipMode(true);
          }
          window.MediaController.tuneMatchingChannel(game.broadcasts || []);
        }
      });
    });
  }

  // ======================== SPORT, LAYOUT & FEED CONTROLS ========================

  function setSport(sportId) {
    if (!SPORT_CONFIG[sportId] || state.sport === sportId) return;
    state.sport = sportId;
    try { localStorage.setItem('fieldcast_sport', sportId); } catch {}
    state.selectedGameId = null;
    state.selectedDriveId = '__current__';
    state.highlightedPlayId = null;
    state.scoreboardHistory = [];
    state.summaryHistory.clear();
    state.scoreboard = null;
    state.summary = null;
    state.lastScores = { away: null, home: null };
    state.lastBannerPlayId = null;

    syncSportUiLabels();
    document.getElementById('tickerGames').innerHTML = `<div class="ticker-loading">Loading ${esc(getSportMeta().displayName)} scoreboard...</div>`;
    showToast(`Switched to ${getSportMeta().displayName}`);
    pollData();
  }

  function setLayoutMode(mode) {
    state.layoutMode = mode;
    document.body.classList.remove('layout-gamecast', 'layout-redzone', 'layout-tv', 'tv-idle');
    document.body.classList.add(`layout-${mode}`);

    document.querySelectorAll('.mode-tab').forEach(b => b.classList.toggle('active', b.dataset.layout === mode));
    document.getElementById('gamecastView').classList.toggle('hidden', mode === 'redzone');
    document.getElementById('redzoneView').classList.toggle('hidden', mode !== 'redzone');

    if (mode === 'redzone' && state.scoreboard) {
      renderRedZoneWall(state.scoreboard);
    }
    if (mode === 'tv') {
      resetTvIdleTimer();
    } else {
      clearTimeout(tvIdleTimer);
    }
  }

  function resetTvIdleTimer() {
    if (state.layoutMode !== 'tv') return;
    document.body.classList.remove('tv-idle');
    clearTimeout(tvIdleTimer);
    tvIdleTimer = setTimeout(() => {
      if (state.layoutMode === 'tv') {
        document.body.classList.add('tv-idle');
      }
    }, 4500);
  }

  function setFeedMode(mode) {
    if (state.feedMode === mode) return;
    state.feedMode = mode;
    state.selectedGameId = null;
    state.scoreboardHistory = [];
    state.summaryHistory.clear();
    document.getElementById('feedLiveBtn').classList.toggle('active', mode === 'live');
    document.getElementById('feedDemoBtn').classList.toggle('active', mode === 'demo');
    const meta = getSportMeta();
    showToast(mode === 'demo' ? meta.demoToast : meta.liveToast);
    pollData();
  }

  function bindGlobalEvents() {
    // Sport switcher
    document.querySelectorAll('.sport-btn[data-sport]').forEach(btn => {
      btn.addEventListener('click', () => setSport(btn.dataset.sport));
    });

    // Layout mode tabs
    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.addEventListener('click', () => setLayoutMode(btn.dataset.layout));
    });

    // Live vs Sim toggle
    document.getElementById('feedLiveBtn').addEventListener('click', () => setFeedMode('live'));
    document.getElementById('feedDemoBtn').addEventListener('click', () => setFeedMode('demo'));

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

    // Multi-Game Wall filter
    document.getElementById('rzOnlyLiveToggle').addEventListener('change', (e) => {
      state.rzOnlyLive = e.target.checked;
      if (state.scoreboard) renderRedZoneWall(state.scoreboard);
    });

    // Fullscreen button
    document.getElementById('fullscreenBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    // TV Mode mouse wake & keyboard shortcuts
    window.addEventListener('mousemove', resetTvIdleTimer);
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === '1') setLayoutMode('gamecast');
      else if (e.key === '2') setLayoutMode('redzone');
      else if (e.key === '3') setLayoutMode('tv');
      else if (e.key === 'f' || e.key === 'F') document.getElementById('fullscreenBtn').click();
      else if (e.key === 'm' || e.key === 'M') window.MediaController.toggleMute();
      else if (e.key === '[') window.MediaController.setSyncOffset(window.MediaController.getSyncOffset() - 1);
      else if (e.key === ']') window.MediaController.setSyncOffset(window.MediaController.getSyncOffset() + 1);
    });
  }

  // ======================== BOOT ========================

  function boot() {
    syncSportUiLabels();
    initVersionMark();
    window.MediaController.init({
      onSyncChange: () => applyDelayedRender(),
      onChannelsUpdated: () => applyDelayedRender(),
      showToast
    });
    bindGlobalEvents();
    pollData();
    pollTimer = setInterval(pollData, 5000);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
