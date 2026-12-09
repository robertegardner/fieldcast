/**
 * FieldCast SVG NCAA Basketball Court & Live Shot Chart Renderer
 * Authentic 94ft x 50ft NCAA court in viewBox 0 0 1200 560 (11px/ft):
 *   - Left half-court:  Away team shots (matches scorebug left side)
 *   - Right half-court: Home team shots (matches scorebug right side)
 *   - Made shots: filled circles (gold halo for 3PT), Missed shots: crisp X markers
 *   - Latest or clicked play: glowing pulse ring + dashed trajectory arc to the rim
 */

window.CourtRenderer = (function () {
  const COURT_X1 = 83;
  const COURT_X2 = 1117;
  const COURT_Y1 = 5;
  const COURT_Y2 = 555;
  const CENTER_X = 600;
  const CENTER_Y = 280;
  const PX_PER_FT = 11;

  const LEFT_RIM_X = COURT_X1 + 5.25 * PX_PER_FT;   // 140.75
  const RIGHT_RIM_X = COURT_X2 - 5.25 * PX_PER_FT;  // 1059.25

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mapShotToSvg(shot) {
    if (!shot?.coordinate) return null;
    let ex = Number(shot.coordinate.x);
    let ey = Number(shot.coordinate.y);
    if (!Number.isFinite(ex) || !Number.isFinite(ey)) return null;

    // Place free throws at the free-throw line rather than under the rim
    if (shot.playKind === 'free_throw' || (shot.scoreValue === 1 && ey <= 1)) {
      ex = 25;
      ey = 13.75;
    }

    if (shot.teamSide === 'home') {
      return {
        x: Math.max(CENTER_X + 8, Math.min(COURT_X2 - 10, RIGHT_RIM_X - ey * PX_PER_FT)),
        y: Math.max(COURT_Y1 + 12, Math.min(COURT_Y2 - 12, COURT_Y1 + (50 - ex) * PX_PER_FT)),
        rimX: RIGHT_RIM_X,
        rimY: CENTER_Y
      };
    }

    return {
      x: Math.max(COURT_X1 + 10, Math.min(CENTER_X - 8, LEFT_RIM_X + ey * PX_PER_FT)),
      y: Math.max(COURT_Y1 + 12, Math.min(COURT_Y2 - 12, COURT_Y1 + ex * PX_PER_FT)),
      rimX: LEFT_RIM_X,
      rimY: CENTER_Y
    };
  }

  /**
   * Renders the full broadcast SVG NCAA basketball court + live shot chart into `container`.
   */
  function renderHeroCourt(container, game, shots = [], highlightedPlayId = null) {
    if (!container || !game) return;

    const away = game.away || {};
    const home = game.home || {};
    const sit = game.situation || null;

    const awayColor = away.color || '#b91c1c';
    const homeColor = home.color || '#1d4ed8';
    const awayAbbr = (away.abbreviation || 'AWAY').toUpperCase();
    const homeAbbr = (home.abbreviation || 'HOME').toUpperCase();
    const awayName = (away.shortDisplayName || away.name || awayAbbr).toUpperCase();
    const homeName = (home.shortDisplayName || home.name || homeAbbr).toUpperCase();

    // 1. Subtle horizontal maple hardwood plank bands
    let planksSvg = '';
    const plankCount = 22;
    const plankH = (COURT_Y2 - COURT_Y1) / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const shade = i % 3 === 0 ? '#c99b5e' : (i % 3 === 1 ? '#c09052' : '#ce9f63');
      planksSvg += `<rect x="${COURT_X1}" y="${(COURT_Y1 + i * plankH).toFixed(1)}" width="${COURT_X2 - COURT_X1}" height="${(plankH + 0.5).toFixed(1)}" fill="${shade}" />`;
    }

    // 2. Shot chart markers (limit to last 80 shots for clarity)
    const validShots = (shots || []).filter(s => s && s.coordinate).slice(-80);
    const latestShot = validShots.length ? validShots[validShots.length - 1] : null;
    const focusedId = highlightedPlayId || latestShot?.id || null;

    let shotsSvg = '';
    let focusedOverlaySvg = '';

    for (const s of validShots) {
      const pos = mapShotToSvg(s);
      if (!pos) continue;

      const isFocused = focusedId && s.id === focusedId;
      const isHome = s.teamSide === 'home';
      const fillCol = isHome ? homeColor : awayColor;
      const isThree = s.scoreValue === 3 || s.playKind === 'three_pt';
      const isMake = Boolean(s.scoringPlay);
      const opacity = isFocused ? 1 : (isMake ? 0.85 : 0.45);

      if (isMake) {
        const r = isFocused ? 9.5 : (isThree ? 7 : 6);
        const strokeCol = isThree ? '#f5c518' : '#ffffff';
        const strokeW = isFocused ? 3 : (isThree ? 2.2 : 1.6);
        shotsSvg += `
          <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r}"
                  fill="${esc(fillCol)}" stroke="${strokeCol}" stroke-width="${strokeW}" opacity="${opacity}">
            <title>${esc(`${s.clock} · ${s.text}`)}</title>
          </circle>
        `;
      } else {
        const sz = isFocused ? 6.5 : 4.5;
        shotsSvg += `
          <g stroke="${isFocused ? '#ef4444' : '#1e293b'}" stroke-width="${isFocused ? 3 : 2}" stroke-linecap="round" opacity="${opacity}">
            <line x1="${(pos.x - sz).toFixed(1)}" y1="${(pos.y - sz).toFixed(1)}" x2="${(pos.x + sz).toFixed(1)}" y2="${(pos.y + sz).toFixed(1)}" />
            <line x1="${(pos.x + sz).toFixed(1)}" y1="${(pos.y - sz).toFixed(1)}" x2="${(pos.x - sz).toFixed(1)}" y2="${(pos.y + sz).toFixed(1)}" />
            <title>${esc(`${s.clock} · ${s.text}`)}</title>
          </g>
        `;
      }

      if (isFocused) {
        const midX = (pos.x + pos.rimX) / 2;
        const dist = Math.hypot(pos.rimX - pos.x, pos.rimY - pos.y);
        const ctrlY = Math.min(pos.y, pos.rimY) - Math.min(90, Math.max(24, dist * 0.25));
        const arcColor = isMake ? (isThree ? '#f5c518' : '#4ade80') : '#ef4444';
        const badgeText = isMake
          ? (s.playKind === 'dunk' ? 'DUNK +2' : `+${s.scoreValue || 2}`)
          : 'MISS';
        const tagY = pos.y > 70 ? pos.y - 20 : pos.y + 24;

        focusedOverlaySvg = `
          <path d="M ${pos.x.toFixed(1)} ${pos.y.toFixed(1)} Q ${midX.toFixed(1)} ${ctrlY.toFixed(1)} ${pos.rimX.toFixed(1)} ${pos.rimY.toFixed(1)}"
                fill="none" stroke="${arcColor}" stroke-width="3.2" stroke-dasharray="7 5" opacity="0.92" />
          <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="16" fill="none" stroke="${arcColor}" stroke-width="2.5" opacity="0.75">
            <animate attributeName="r" values="12;24;12" dur="1.7s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.85;0.1;0.85" dur="1.7s" repeatCount="indefinite" />
          </circle>
          <g transform="translate(${pos.x.toFixed(1)}, ${tagY.toFixed(1)})">
            <rect x="-32" y="-11" width="64" height="22" rx="5" fill="#090d12" fill-opacity="0.92" stroke="${arcColor}" stroke-width="1.5" />
            <text x="0" y="4" text-anchor="middle" fill="${arcColor}"
                  font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">
              ${esc(badgeText)}
            </text>
          </g>
        `;
      }
    }

    // 3. Shooting summary counters per half-court
    const awayShots = validShots.filter(s => s.teamSide === 'away' && s.playKind !== 'free_throw');
    const homeShots = validShots.filter(s => s.teamSide === 'home' && s.playKind !== 'free_throw');
    const awayMakes = awayShots.filter(s => s.scoringPlay).length;
    const homeMakes = homeShots.filter(s => s.scoringPlay).length;

    const awayLabelText = `${awayAbbr} SHOTS${awayShots.length ? ` (${awayMakes}/${awayShots.length})` : ''}`;
    const homeLabelText = `${homeAbbr} SHOTS${homeShots.length ? ` (${homeMakes}/${homeShots.length})` : ''}`;

    const crunchOverlay = sit?.isCrunchTime ? `
      <rect x="${CENTER_X - 92}" y="14" width="184" height="26" rx="13" fill="rgba(239, 68, 68, 0.9)" />
      <text x="${CENTER_X}" y="31" text-anchor="middle" fill="#ffffff"
            font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800" letter-spacing="2">
        CRUNCH TIME
      </text>
    ` : '';

    // 4. Assemble full NCAA hardwood court SVG
    const svg = `
      <svg class="nfl-field-svg ncaab-court-svg" viewBox="0 0 1200 560" preserveAspectRatio="xMidYMid meet" role="img"
           aria-label="NCAA Basketball Court: ${esc(away.displayName)} at ${esc(home.displayName)}">
        <defs>
          <linearGradient id="courtVignette" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#000" stop-opacity="0.14" />
            <stop offset="50%" stop-color="#000" stop-opacity="0" />
            <stop offset="100%" stop-color="#000" stop-opacity="0.18" />
          </linearGradient>
          <clipPath id="courtFloorClip">
            <rect x="${COURT_X1}" y="${COURT_Y1}" width="${COURT_X2 - COURT_X1}" height="${COURT_Y2 - COURT_Y1}" rx="3" />
          </clipPath>
        </defs>

        <!-- Arena Surround / Team Apron -->
        <rect x="0" y="0" width="1200" height="560" fill="#0d131c" />
        <rect x="0" y="0" width="${COURT_X1}" height="560" fill="${esc(awayColor)}" opacity="0.88" />
        <rect x="${COURT_X2}" y="0" width="${1200 - COURT_X2}" height="560" fill="${esc(homeColor)}" opacity="0.88" />

        <!-- Baseline Team Names -->
        <text x="42" y="280" text-anchor="middle" fill="#ffffff" fill-opacity="0.92"
              font-family="Barlow Condensed, sans-serif" font-size="34" font-weight="800" letter-spacing="4"
              transform="rotate(-90 42 280)">
          ${esc(awayName.slice(0, 14))}
        </text>
        <text x="1158" y="280" text-anchor="middle" fill="#ffffff" fill-opacity="0.92"
              font-family="Barlow Condensed, sans-serif" font-size="34" font-weight="800" letter-spacing="4"
              transform="rotate(90 1158 280)">
          ${esc(homeName.slice(0, 14))}
        </text>

        <!-- Maple Hardwood Floor -->
        <g clip-path="url(#courtFloorClip)">
          ${planksSvg}

          <!-- Subtle sheen & vignette -->
          <rect x="${COURT_X1}" y="${COURT_Y1}" width="${COURT_X2 - COURT_X1}" height="${COURT_Y2 - COURT_Y1}" fill="url(#courtVignette)" />

          <!-- Left Paint / Key (Away) -->
          <rect x="${COURT_X1}" y="214" width="209" height="132" fill="${esc(awayColor)}" fill-opacity="0.72" stroke="#ffffff" stroke-width="2.4" />
          <!-- Right Paint / Key (Home) -->
          <rect x="908" y="214" width="209" height="132" fill="${esc(homeColor)}" fill-opacity="0.72" stroke="#ffffff" stroke-width="2.4" />

          <!-- Free-Throw Circles -->
          <circle cx="292" cy="280" r="66" fill="none" stroke="#ffffff" stroke-width="2.2" opacity="0.9" />
          <circle cx="908" cy="280" r="66" fill="none" stroke="#ffffff" stroke-width="2.2" opacity="0.9" />

          <!-- Restricted Area Arcs -->
          <path d="M 140.75 236 A 44 44 0 0 1 140.75 324" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.85" />
          <path d="M 1059.25 236 A 44 44 0 0 0 1059.25 324" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.85" />

          <!-- NCAA 3-Point Arcs (22' 1.75") -->
          <path d="M ${COURT_X1} 41.6 L 191.05 41.6 A 243.65 243.65 0 0 1 191.05 518.4 L ${COURT_X1} 518.4"
                fill="none" stroke="#ffffff" stroke-width="2.6" opacity="0.94" />
          <path d="M ${COURT_X2} 41.6 L 1008.95 41.6 A 243.65 243.65 0 0 0 1008.95 518.4 L ${COURT_X2} 518.4"
                fill="none" stroke="#ffffff" stroke-width="2.6" opacity="0.94" />

          <!-- Half-Court Line & Center Jump Circle -->
          <line x1="${CENTER_X}" y1="${COURT_Y1}" x2="${CENTER_X}" y2="${COURT_Y2}" stroke="#ffffff" stroke-width="2.8" opacity="0.92" />
          <circle cx="${CENTER_X}" cy="${CENTER_Y}" r="66" fill="${esc(homeColor)}" fill-opacity="0.22" stroke="#ffffff" stroke-width="2.6" />
          <circle cx="${CENTER_X}" cy="${CENTER_Y}" r="22" fill="none" stroke="#ffffff" stroke-width="1.6" opacity="0.55" />
          ${home.logo
            ? `<image href="${esc(home.logo)}" x="${CENTER_X - 42}" y="${CENTER_Y - 42}" width="84" height="84" opacity="0.42" preserveAspectRatio="xMidYMid meet" />`
            : `<text x="${CENTER_X}" y="${CENTER_Y + 12}" text-anchor="middle" fill="#ffffff" fill-opacity="0.45" font-family="Barlow Condensed, sans-serif" font-size="34" font-weight="800">${esc(homeAbbr)}</text>`
          }

          <!-- Backboards & Orange Rims -->
          <line x1="127" y1="247" x2="127" y2="313" stroke="#ffffff" stroke-width="4" />
          <line x1="127" y1="280" x2="132" y2="280" stroke="#f97316" stroke-width="3" />
          <circle cx="${LEFT_RIM_X}" cy="${CENTER_Y}" r="8.5" fill="none" stroke="#f97316" stroke-width="3.2" />

          <line x1="1073" y1="247" x2="1073" y2="313" stroke="#ffffff" stroke-width="4" />
          <line x1="1073" y1="280" x2="1068" y2="280" stroke="#f97316" stroke-width="3" />
          <circle cx="${RIGHT_RIM_X}" cy="${CENTER_Y}" r="8.5" fill="none" stroke="#f97316" stroke-width="3.2" />

          <!-- Outer Court Boundary -->
          <rect x="${COURT_X1}" y="${COURT_Y1}" width="${COURT_X2 - COURT_X1}" height="${COURT_Y2 - COURT_Y1}" fill="none" stroke="#ffffff" stroke-width="3" />

          <!-- Half-Court Shot Chart Headers -->
          <g>
            <rect x="96" y="14" width="164" height="22" rx="4" fill="#090d12" fill-opacity="0.72" />
            <text x="178" y="29" text-anchor="middle" fill="#f8fafc" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600">
              ${esc(awayLabelText)}
            </text>
            <rect x="940" y="14" width="164" height="22" rx="4" fill="#090d12" fill-opacity="0.72" />
            <text x="1022" y="29" text-anchor="middle" fill="#f8fafc" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600">
              ${esc(homeLabelText)}
            </text>
          </g>

          ${crunchOverlay}

          <!-- Legend Pill -->
          <g transform="translate(${CENTER_X - 115}, 526)">
            <rect x="0" y="0" width="230" height="21" rx="4" fill="#090d12" fill-opacity="0.74" />
            <circle cx="18" cy="10.5" r="4.5" fill="#4ade80" stroke="#ffffff" stroke-width="1.2" />
            <text x="28" y="14" fill="#e2e8f0" font-family="Inter, sans-serif" font-size="10" font-weight="600">Made</text>
            <circle cx="76" cy="10.5" r="4.5" fill="#38bdf8" stroke="#f5c518" stroke-width="1.8" />
            <text x="86" y="14" fill="#f5c518" font-family="Inter, sans-serif" font-size="10" font-weight="600">3PT Make</text>
            <text x="155" y="14" fill="#ef4444" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">✕</text>
            <text x="168" y="14" fill="#cbd5e1" font-family="Inter, sans-serif" font-size="10" font-weight="600">Miss</text>
          </g>

          <!-- Shot Chart Plots -->
          ${shotsSvg}
          ${focusedOverlaySvg}
        </g>
      </svg>
    `;

    container.innerHTML = svg;
  }

  /**
   * Compact graphical mini-court for the Multi-Game Wall (Mode 2).
   */
  function renderMiniCourtHtml(game) {
    const away = game.away || {};
    const home = game.home || {};
    const sit = game.situation || null;
    const isLive = game.status?.state === 'in';
    const awayScore = Number(away.score || 0);
    const homeScore = Number(home.score || 0);
    const total = awayScore + homeScore;
    const splitX = total > 0
      ? Math.max(85, Math.min(315, 40 + (awayScore / total) * 320))
      : 200;

    return `
      <svg viewBox="0 0 400 72" width="100%" height="58" preserveAspectRatio="none">
        <rect x="0" y="0" width="40" height="72" fill="${esc(away.color || '#b91c1c')}" opacity="0.92" />
        <rect x="360" y="0" width="40" height="72" fill="${esc(home.color || '#1d4ed8')}" opacity="0.92" />
        <rect x="40" y="0" width="320" height="72" fill="#b8894c" />

        <!-- Keys -->
        <rect x="40" y="20" width="60" height="32" fill="${esc(away.color || '#b91c1c')}" fill-opacity="0.6" stroke="rgba(255,255,255,0.75)" stroke-width="1" />
        <rect x="300" y="20" width="60" height="32" fill="${esc(home.color || '#1d4ed8')}" fill-opacity="0.6" stroke="rgba(255,255,255,0.75)" stroke-width="1" />

        <!-- Center court -->
        <line x1="200" y1="0" x2="200" y2="72" stroke="rgba(255,255,255,0.7)" stroke-width="1.2" />
        <circle cx="200" cy="36" r="14" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="1.2" />

        <!-- 3PT arcs -->
        <path d="M 40 8 Q 120 36 40 64" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.2" />
        <path d="M 360 8 Q 280 36 360 64" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.2" />

        <!-- Score momentum bar at bottom -->
        ${isLive && total > 0 ? `
          <rect x="40" y="64" width="${(splitX - 40).toFixed(1)}" height="6" fill="${esc(away.color || '#b91c1c')}" opacity="0.95" />
          <rect x="${splitX.toFixed(1)}" y="64" width="${(360 - splitX).toFixed(1)}" height="6" fill="${esc(home.color || '#1d4ed8')}" opacity="0.95" />
          <circle cx="${splitX.toFixed(1)}" cy="67" r="4" fill="#f5c518" stroke="#090d12" stroke-width="1" />
        ` : ''}

        <!-- Crunch time indicator -->
        ${isLive && sit?.isCrunchTime ? `
          <rect x="150" y="4" width="100" height="15" rx="7" fill="rgba(239,68,68,0.92)" />
          <text x="200" y="14.5" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="10" font-weight="800" letter-spacing="1.2">CRUNCH TIME</text>
        ` : ''}

        <!-- Team abbreviations -->
        <text x="20" y="40" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="12" font-weight="800">${esc(away.abbreviation)}</text>
        <text x="380" y="40" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="12" font-weight="800">${esc(home.abbreviation)}</text>
      </svg>
    `;
  }

  return {
    renderHeroCourt,
    renderMiniCourtHtml
  };
})();
