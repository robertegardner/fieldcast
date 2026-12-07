/**
 * FieldCast Main Application Controller
 * - Polls public live NFL scoreboard & active game summary
 * - Spoiler-Free Time-Shift Ring Buffer for Graphics Delay (+0s..+45s)
 * - Three switchable views: Broadcast Gamecast (1), Multi-Game RedZone Wall (2), TV Mode (3)
 * - Interactive Drive & Play-by-Play field highlighting
 */

(function () {
  const state = {
    sport: 'nfl',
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
    // Find newest snapshot whose timestamp <= targetTs; otherwise oldest available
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
    const modeQs = state.feedMode === 'demo' ? '?mode=demo' : '';
    try {
      const sbRes = await fetch(`/api/sports/${state.sport}/scoreboard${modeQs}`);
      if (!sbRes.ok) throw new Error(`HTTP ${sbRes.status}`);
      const sbData = await sbRes.json();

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
        const sumRes = await fetch(`/api/sports/${state.sport}/games/${encodeURIComponent(state.selectedGameId)}${modeQs}`);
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

  // ======================== RENDERING: TICKER ========================

  function renderHeaderWeek(sb) {
    const weekEl = document.getElementById('weekLabel');
    if (weekEl) {
      weekEl.textContent = sb.week ? `NFL · ${sb.week}` : 'NFL LIVE';
    }
    const dot = document.getElementById('liveDot');
    if (dot) {
      dot.classList.toggle('sim', sb.mode === 'demo');
    }
  }

  function renderTicker(sb) {
    const wrap = document.getElementById('tickerGames');
    const games = sb.games || [];
    if (!games.length) {
      wrap.innerHTML = `<div class="ticker-loading">No NFL games scheduled right now. Switch to SIM mode in the top-right to test live drives!</div>`;
      return;
    }

    wrap.innerHTML = games.map(g => {
      const isSelected = g.id === state.selectedGameId;
      const isLive = g.status?.state === 'in';
      const isRz = Boolean(isLive && g.situation?.isRedZone);
      const net = (g.broadcasts || [])[0] || '';
      const awayPoss = isLive && g.situation?.possessionSide === 'away';
      const homePoss = isLive && g.situation?.possessionSide === 'home';

      return `
        <button class="ticker-card ${isSelected ? 'selected' : ''} ${isRz ? 'is-redzone' : ''}" data-gid="${esc(g.id)}">
          <div class="ticker-head">
            <span class="${isLive ? 'ticker-state-live' : ''}">${esc(g.status?.shortDetail || '')}</span>
            ${isRz ? '<span class="ticker-rz">RZ</span>' : `<span class="ticker-net">${esc(net)}</span>`}
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
              <span>${esc(g.away.abbreviation)}</span>
              ${awayPoss ? '<span class="ticker-poss"></span>' : ''}
            </span>
            <span>${g.away.score}</span>
          </div>
          <div class="ticker-row">
            <span class="ticker-team">
              ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
              <span>${esc(g.home.abbreviation)}</span>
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

  function renderTimeoutPips(containerId, remaining) {
    const el = document.getElementById(containerId);
    if (!el) return;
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

    // Scorebug Away
    document.getElementById('sbAwayStripe').style.background = away.color;
    const awayLogo = document.getElementById('sbAwayLogo');
    awayLogo.src = away.logo || '';
    awayLogo.alt = away.displayName;
    document.getElementById('sbAwayAbbr').textContent = away.abbreviation;
    document.getElementById('sbAwayRecord').textContent = away.record || '';
    document.getElementById('sbAwayPoss').classList.toggle('hidden', !(isLive && sit?.possessionSide === 'away'));
    renderTimeoutPips('sbAwayTimeouts', sit?.awayTimeouts ?? away.timeouts);

    // Scorebug Home
    document.getElementById('sbHomeStripe').style.background = home.color;
    const homeLogo = document.getElementById('sbHomeLogo');
    homeLogo.src = home.logo || '';
    homeLogo.alt = home.displayName;
    document.getElementById('sbHomeAbbr').textContent = home.abbreviation;
    document.getElementById('sbHomeRecord').textContent = home.record || '';
    document.getElementById('sbHomePoss').classList.toggle('hidden', !(isLive && sit?.possessionSide === 'home'));
    renderTimeoutPips('sbHomeTimeouts', sit?.homeTimeouts ?? home.timeouts);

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
      const qLabels = ['', '1ST', '2ND', '3RD', '4TH', 'OT'];
      periodEl.textContent = g.status.isHalftime ? 'HALF' : (qLabels[g.status.period] || `Q${g.status.period}`);
      clockEl.textContent = g.status.isHalftime ? '' : (g.status.clock || '0:00');
    } else {
      periodEl.textContent = g.status.state === 'post' ? 'FINAL' : 'PRE';
      clockEl.textContent = g.status.shortDetail || '';
    }

    document.getElementById('sbRedzone').classList.toggle('hidden', !(isLive && sit?.isRedZone));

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
      quickTuneBtn.textContent = matched ? `Tune ${matched.name}` : `Tune ${broadcasts[0]}`;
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
    venueEl.textContent = g.venue?.name
      ? `${g.venue.name}${weatherCombined ? ' · ' + weatherCombined : ''}`
      : weatherCombined;

    // Determine active drive to visualize on field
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

    // Render Hero SVG NFL Field
    window.FieldRenderer.renderHeroField(
      document.getElementById('heroFieldContainer'),
      g,
      activeDrive,
      state.highlightedPlayId
    );

    // Big-play celebration banner for touchdowns / turnovers / field goals
    const latestPlay = summary.drives?.current?.plays?.slice(-1)[0];
    const banner = document.getElementById('fieldEventBanner');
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

    // Last Play Callout & Linescore Mini Table
    const lastText = sit?.lastPlayText || latestPlay?.text || (g.status.state === 'pre' ? `Kickoff: ${g.status.detail}` : 'Game complete.');
    document.getElementById('lastPlayText').textContent = lastText;
    renderLinescoreMini(away, home);

    // Render Play-by-Play & Drive Selector
    renderPlayByPlay(allDrives, selectedEntry);

    // Render Win Probability, Scoring Summary, Stats, Leaders
    renderWinProbAndScoring(summary);
    renderTeamStats(summary.teamStats, away, home);
    renderLeaders(summary.leaders, away, home);
  }

  function renderLinescoreMini(away, home) {
    const el = document.getElementById('linescoreMini');
    const qCount = Math.max(4, away.linescores?.length || 4, home.linescores?.length || 4);
    const headers = Array.from({ length: qCount }, (_, i) => i < 4 ? `Q${i + 1}` : `OT${i - 3 || ''}`);
    const rowCells = (ls) => Array.from({ length: qCount }, (_, i) => `<td>${ls?.[i] ?? 0}</td>`).join('');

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

  function renderWinProbAndScoring(summary) {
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
          <div class="scoring-meta">Q${sp.period} ${esc(sp.clock)} · ${esc(sp.teamAbbr)} · ${away.abbreviation} ${sp.awayScore} - ${home.abbreviation} ${sp.homeScore}</div>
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

  // ======================== VIEW 2: MULTI-GAME REDZONE WALL ========================

  function renderRedZoneWall(sb) {
    const grid = document.getElementById('redzoneGrid');
    const countEl = document.getElementById('redzoneCount');
    let games = sb.games || [];

    const liveCount = games.filter(g => g.status?.state === 'in').length;
    const rzCount = games.filter(g => g.status?.state === 'in' && g.situation?.isRedZone).length;
    countEl.textContent = `${liveCount} Live Game${liveCount === 1 ? '' : 's'}${rzCount ? ` · ${rzCount} in Red Zone` : ''}`;

    if (state.rzOnlyLive) {
      games = games.filter(g => g.status?.state !== 'post');
    }

    if (!games.length) {
      grid.innerHTML = `<div style="color:var(--text-secondary);padding:20px;">No games match this filter. Uncheck "Active &amp; Upcoming Only" or switch to SIM mode.</div>`;
      return;
    }

    grid.innerHTML = games.map(g => {
      const isLive = g.status?.state === 'in';
      const isRz = Boolean(isLive && g.situation?.isRedZone);
      const net = (g.broadcasts || [])[0] || '';
      return `
        <article class="rz-card ${isRz ? 'is-redzone' : ''}" data-rz-gid="${esc(g.id)}">
          <div class="rz-card-head">
            <div class="rz-teams">
              <span class="rz-team-chip">
                ${g.away.logo ? `<img src="${esc(g.away.logo)}" alt="" />` : ''}
                ${esc(g.away.abbreviation)} ${g.away.score}
              </span>
              <span style="color:var(--text-muted);font-size:14px;">@</span>
              <span class="rz-team-chip">
                ${g.home.logo ? `<img src="${esc(g.home.logo)}" alt="" />` : ''}
                ${esc(g.home.abbreviation)} ${g.home.score}
              </span>
            </div>
            <div class="rz-clock-wrap">
              <span>${isRz ? '<span class="ticker-rz">RED ZONE</span> ' : ''}${esc(g.status?.shortDetail || '')}</span>
              <span class="rz-down">${esc(g.situation?.shortDownDistanceText || net)}</span>
            </div>
          </div>

          <div class="rz-minifield">
            ${window.FieldRenderer.renderMiniFieldHtml(g)}
          </div>

          <div class="rz-card-foot">
            <div class="rz-last-play" title="${esc(g.situation?.lastPlayText || '')}">
              ${esc(g.situation?.lastPlayText || (net ? `Broadcast: ${net}` : g.status?.detail || ''))}
            </div>
            <div class="rz-actions">
              ${net ? `<button class="ch-btn" data-rz-tune="${esc(g.id)}" title="Tune local ${esc(net)} channel">Tune ${esc(net)}</button>` : ''}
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
          window.MediaController.setPipMode(true);
          window.MediaController.tuneMatchingChannel(game.broadcasts || []);
        }
      });
    });
  }

  // ======================== LAYOUT MODES & CONTROLS ========================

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
    showToast(mode === 'demo' ? 'Switched to Live Sunday Storm Simulation (ticks every 9s)' : 'Switched to Live ESPN NFL Feed');
    pollData();
  }

  function bindGlobalEvents() {
    // Layout mode tabs
    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.addEventListener('click', () => setLayoutMode(btn.dataset.layout));
    });

    // Live vs Sim toggle
    document.getElementById('feedLiveBtn').addEventListener('click', () => setFeedMode('live'));
    document.getElementById('feedDemoBtn').addEventListener('click', () => setFeedMode('demo'));

    // Drive selector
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

    // RedZone filter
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

    // TV Mode mouse wake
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
