/**
 * FieldCast SVG NFL Field & Telemetry Renderer
 * Coordinate system matches ESPN normalized yardLine:
 *   0   = Home Goal Line (LEFT endzone occupies x: 0..100)
 *   50  = Midfield (x: 600)
 *   100 = Away Goal Line (RIGHT endzone occupies x: 1100..1200)
 * Field viewBox: 0 0 1200 533 (100px = 10 yards)
 */

window.FieldRenderer = (function () {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function yardToX(yardLine) {
    const clamped = Math.max(0, Math.min(100, Number(yardLine ?? 50)));
    return 100 + clamped * 10;
  }

  function getPlayColor(kind) {
    switch (kind) {
      case 'touchdown':
      case 'field_goal':
        return '#f5c518';
      case 'turnover':
      case 'sack':
        return '#ef4444';
      case 'pass':
        return '#38bdf8';
      case 'rush':
        return '#4ade80';
      case 'penalty':
        return '#fb923c';
      case 'incomplete':
        return 'rgba(226, 232, 240, 0.55)';
      default:
        return 'rgba(255, 255, 255, 0.72)';
    }
  }

  /**
   * Renders the full broadcast SVG NFL field into `container`.
   */
  function renderHeroField(container, game, drive, highlightedPlayId = null) {
    if (!container || !game) return;

    const home = game.home || {};
    const away = game.away || {};
    const sit = game.situation || null;

    const isCollegeFb = game.sport === 'ncaaf';
    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';
    const homeName = ((isCollegeFb ? (home.location || home.shortDisplayName || home.name) : (home.name || home.abbreviation)) || 'HOME').toUpperCase();
    const awayName = ((isCollegeFb ? (away.location || away.shortDisplayName || away.name) : (away.name || away.abbreviation)) || 'AWAY').toUpperCase();

    // 1. Alternating 5-yard mowed turf bands (100 yards = 20 bands of 50px)
    let turfBands = '';
    for (let i = 0; i < 20; i++) {
      const fill = i % 2 === 0 ? '#185930' : '#144d29';
      turfBands += `<rect x="${100 + i * 50}" y="0" width="50" height="533" fill="${fill}" />`;
    }

    // 2. Red Zone subtle turf tint when offense is inside opponent's 20
    let redzoneOverlay = '';
    if (sit?.isRedZone && sit.possessionSide) {
      const rzX = sit.possessionSide === 'home' ? 900 : 100;
      redzoneOverlay = `
        <rect x="${rzX}" y="0" width="200" height="533" fill="rgba(239, 68, 68, 0.14)" />
        <text x="${rzX + 100}" y="28" text-anchor="middle" fill="rgba(254, 202, 202, 0.85)"
              font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800" letter-spacing="3">
          RED ZONE
        </text>
      `;
    }

    // 3. Yard lines (every 5 yards) & hash marks (wider NCAA hashes vs narrower NFL hashes)
    let linesSvg = '';
    for (let yd = 0; yd <= 100; yd += 5) {
      const x = yardToX(yd);
      const isGoal = yd === 0 || yd === 100;
      const isMid = yd === 50;
      const strokeW = isGoal ? 4 : isMid ? 3 : 1.8;
      const opacity = isGoal ? 0.95 : isMid ? 0.85 : 0.45;
      linesSvg += `<line x1="${x}" y1="0" x2="${x}" y2="533" stroke="rgba(255,255,255,${opacity})" stroke-width="${strokeW}" />`;
    }

    const hashTopY1 = isCollegeFb ? 168 : 205;
    const hashTopY2 = isCollegeFb ? 178 : 215;
    const hashBotY1 = isCollegeFb ? 355 : 318;
    const hashBotY2 = isCollegeFb ? 365 : 328;

    let hashesSvg = '';
    for (let yd = 1; yd < 100; yd++) {
      if (yd % 5 === 0) continue;
      const x = yardToX(yd);
      hashesSvg += `
        <line x1="${x}" y1="8" x2="${x}" y2="18" stroke="rgba(255,255,255,0.34)" stroke-width="1.2" />
        <line x1="${x}" y1="515" x2="${x}" y2="525" stroke="rgba(255,255,255,0.34)" stroke-width="1.2" />
        <line x1="${x}" y1="${hashTopY1}" x2="${x}" y2="${hashTopY2}" stroke="rgba(255,255,255,0.34)" stroke-width="1.2" />
        <line x1="${x}" y1="${hashBotY1}" x2="${x}" y2="${hashBotY2}" stroke="rgba(255,255,255,0.34)" stroke-width="1.2" />
      `;
    }

    // 4. Yard numbers (10, 20, 30, 40, 50, 40, 30, 20, 10)
    let numbersSvg = '';
    for (let yd = 10; yd <= 90; yd += 10) {
      const label = yd <= 50 ? yd : 100 - yd;
      const x = yardToX(yd);
      numbersSvg += `
        <text x="${x}" y="82" text-anchor="middle" fill="rgba(255,255,255,0.42)"
              font-family="Barlow Condensed, sans-serif" font-size="38" font-weight="700" letter-spacing="2">
          ${label}
        </text>
        <text x="${x}" y="478" text-anchor="middle" fill="rgba(255,255,255,0.42)"
              font-family="Barlow Condensed, sans-serif" font-size="38" font-weight="700" letter-spacing="2">
          ${label}
        </text>
      `;
      // Directional arrows next to 10-40 numbers
      if (yd < 50) {
        numbersSvg += `<polygon points="${x - 32},68 ${x - 24},63 ${x - 24},73" fill="rgba(255,255,255,0.35)" />`;
        numbersSvg += `<polygon points="${x - 32},464 ${x - 24},459 ${x - 24},469" fill="rgba(255,255,255,0.35)" />`;
      } else if (yd > 50) {
        numbersSvg += `<polygon points="${x + 32},68 ${x + 24},63 ${x + 24},73" fill="rgba(255,255,255,0.35)" />`;
        numbersSvg += `<polygon points="${x + 32},464 ${x + 24},459 ${x + 24},469" fill="rgba(255,255,255,0.35)" />`;
      }
    }

    // 5. Drive Play Trail (draw every play in the selected/current drive)
    let driveSvg = '';
    const plays = (drive?.plays || []).filter(
      p => p.startYardLine !== null && p.endYardLine !== null && p.playKind !== 'timeout'
    );

    const baseLaneY = 266;
    const maxVisible = 10;
    const shownPlays = plays.slice(-maxVisible);

    shownPlays.forEach((p, idx) => {
      const x1 = yardToX(p.startYardLine);
      const x2 = yardToX(p.endYardLine);
      const isLatest = idx === shownPlays.length - 1;
      const isFocused = highlightedPlayId ? p.id === highlightedPlayId : isLatest;
      const color = getPlayColor(p.playKind);
      const opacity = isFocused ? 0.96 : 0.36;
      const strokeW = isFocused ? 4.2 : 2.3;

      // Distribute slight vertical lanes so overlapping plays remain readable
      const offsetStep = ((idx % 5) - 2) * 26;
      const y = isFocused ? baseLaneY : baseLaneY + offsetStep;

      if (Math.abs(x2 - x1) < 3) {
        // Incomplete pass or 0-yard play marker
        driveSvg += `
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 6 : 4}" fill="none"
                  stroke="${color}" stroke-width="${isFocused ? 2.5 : 1.5}" opacity="${opacity}" />
        `;
      } else if (p.playKind === 'pass' || p.playKind === 'touchdown' || p.playKind === 'field_goal') {
        const midX = (x1 + x2) / 2;
        const arcLift = Math.min(85, Math.max(26, Math.abs(x2 - x1) * 0.24));
        const ctrlY = y - arcLift;
        const dash = p.playKind === 'pass' ? 'stroke-dasharray="9 5"' : '';
        driveSvg += `
          <path d="M ${x1} ${y} Q ${midX} ${ctrlY} ${x2} ${y}"
                fill="none" stroke="${color}" stroke-width="${strokeW}" ${dash}
                stroke-linecap="round" opacity="${opacity}" />
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 4.5 : 3}" fill="${color}" opacity="${opacity}" />
          <circle cx="${x2}" cy="${y}" r="${isFocused ? 5.5 : 3.5}" fill="${color}" opacity="${opacity}" />
        `;
      } else {
        // Ground rush / sack / kick vector
        driveSvg += `
          <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"
                stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" opacity="${opacity}" />
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 4.5 : 3}" fill="${color}" opacity="${opacity}" />
          <circle cx="${x2}" cy="${y}" r="${isFocused ? 5.5 : 3.5}" fill="${color}" opacity="${opacity}" />
        `;
      }

      if (isFocused && p.statYardage !== 0) {
        const midX = (x1 + x2) / 2;
        const labelY = p.playKind === 'pass' ? y - Math.min(68, Math.max(24, Math.abs(x2 - x1) * 0.16)) - 8 : y - 14;
        const sign = p.statYardage > 0 ? '+' : '';
        driveSvg += `
          <g transform="translate(${midX}, ${Math.max(44, labelY)})">
            <rect x="-32" y="-12" width="64" height="22" rx="4" fill="rgba(9,13,18,0.88)" stroke="${color}" stroke-width="1.2" />
            <text x="0" y="3" text-anchor="middle" fill="${color}"
                  font-family="JetBrains Mono, monospace" font-size="12" font-weight="700">
              ${sign}${p.statYardage} YD
            </text>
          </g>
        `;
      }
    });

    // 6. Line of Scrimmage (LOS), First Down Line, and Live Ball Marker
    let markersSvg = '';
    const hasBallSpot = sit && sit.yardLine !== null && sit.yardLine !== undefined && game.status?.state === 'in';
    const ballYard = hasBallSpot
      ? sit.yardLine
      : (shownPlays.length ? shownPlays[shownPlays.length - 1].endYardLine : null);

    if (ballYard !== null && ballYard !== undefined) {
      const losX = yardToX(ballYard);
      const possSide = sit?.possessionSide || (shownPlays.length ? shownPlays[shownPlays.length - 1].possessionSide : null);
      const dir = possSide === 'home' ? 1 : -1;
      const possColor = possSide === 'home' ? homeColor : awayColor;
      const possAbbr = possSide === 'home' ? home.abbreviation : away.abbreviation;

      // Line of Scrimmage (broadcast blue)
      markersSvg += `
        <line x1="${losX}" y1="0" x2="${losX}" y2="533" stroke="#38bdf8" stroke-width="3.5" opacity="0.92" />
      `;

      // First Down Line (broadcast gold) when down > 0 and not goal-to-go
      if (sit?.down > 0 && sit?.distance > 0 && possSide) {
        const fdYard = possSide === 'home' ? ballYard + sit.distance : ballYard - sit.distance;
        if (fdYard > 0 && fdYard < 100) {
          const fdX = yardToX(fdYard);
          markersSvg += `
            <line x1="${fdX}" y1="0" x2="${fdX}" y2="533" stroke="#f5c518" stroke-width="4" opacity="0.95" />
            <rect x="${fdX - 20}" y="6" width="40" height="20" rx="3" fill="#f5c518" />
            <text x="${fdX}" y="20" text-anchor="middle" fill="#090d12"
                  font-family="Barlow Condensed, sans-serif" font-size="13" font-weight="800">1ST</text>
          `;
        }
      }

      // Live Football Icon + Direction Chevron
      const chevronX = losX + dir * 24;
      const chevronPts = dir === 1
        ? `${chevronX - 6},257 ${chevronX + 6},266 ${chevronX - 6},275`
        : `${chevronX + 6},257 ${chevronX - 6},266 ${chevronX + 6},275`;

      markersSvg += `
        <g>
          ${possSide ? `<polygon points="${chevronPts}" fill="#f5c518" />` : ''}
          <ellipse cx="${losX}" cy="266" rx="14" ry="8.5" fill="#8b4513" stroke="#ffffff" stroke-width="2" />
          <line x1="${losX - 5}" y1="266" x2="${losX + 5}" y2="266" stroke="#ffffff" stroke-width="1.6" />
          <line x1="${losX - 3}" y1="263.5" x2="${losX - 3}" y2="268.5" stroke="#ffffff" stroke-width="1.2" />
          <line x1="${losX}" y1="263.5" x2="${losX}" y2="268.5" stroke="#ffffff" stroke-width="1.2" />
          <line x1="${losX + 3}" y1="263.5" x2="${losX + 3}" y2="268.5" stroke="#ffffff" stroke-width="1.2" />
        </g>
      `;

      // Floating Broadcast Situation Pill above ball (clamped safely inside viewport)
      const pillText = sit?.shortDownDistanceText
        ? `${possAbbr ? possAbbr + ' · ' : ''}${sit.shortDownDistanceText}${sit.possessionText ? ' · ' + sit.possessionText : ''}`
        : (sit?.possessionText || '');

      if (pillText) {
        const pillW = Math.max(118, pillText.length * 8.4 + 22);
        const pillX = Math.max(108 + pillW / 2, Math.min(1092 - pillW / 2, losX));
        markersSvg += `
          <g transform="translate(${pillX}, 312)">
            <rect x="${-pillW / 2}" y="0" width="${pillW}" height="28" rx="5"
                  fill="rgba(9,13,18,0.92)" stroke="${possColor}" stroke-width="2" />
            <text x="0" y="19" text-anchor="middle" fill="#f8fafc"
                  font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="700" letter-spacing="0.8">
              ${esc(pillText)}
            </text>
          </g>
        `;
      }
    }

    // 7. Midfield Logo / 50 Yard Shield
    const midfieldBadge = home.logo
      ? `<image href="${esc(home.logo)}" x="556" y="222" width="88" height="88" opacity="0.22" preserveAspectRatio="xMidYMid meet" />`
      : `<circle cx="600" cy="266" r="42" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.2)" stroke-width="2" />`;

    const svg = `
      <svg viewBox="0 0 1200 533" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} live field">
        <defs>
          <linearGradient id="turfVignette" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#000" stop-opacity="0.24" />
            <stop offset="16%" stop-color="#000" stop-opacity="0" />
            <stop offset="84%" stop-color="#000" stop-opacity="0" />
            <stop offset="100%" stop-color="#000" stop-opacity="0.28" />
          </linearGradient>
          <pattern id="endzoneDiag" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="16" stroke="rgba(255,255,255,0.08)" stroke-width="6" />
          </pattern>
        </defs>

        <!-- Mowed Turf -->
        ${turfBands}

        <!-- Home Endzone (LEFT: 0..100) -->
        <rect x="0" y="0" width="100" height="533" fill="${esc(homeColor)}" />
        <rect x="0" y="0" width="100" height="533" fill="url(#endzoneDiag)" />
        <text x="50" y="266" text-anchor="middle" dominant-baseline="central"
              transform="rotate(-90 50 266)" fill="rgba(255,255,255,0.9)"
              font-family="Barlow Condensed, sans-serif" font-size="48" font-weight="800" letter-spacing="8">
          ${esc(homeName)}
        </text>

        <!-- Away Endzone (RIGHT: 1100..1200) -->
        <rect x="1100" y="0" width="100" height="533" fill="${esc(awayColor)}" />
        <rect x="1100" y="0" width="100" height="533" fill="url(#endzoneDiag)" />
        <text x="1150" y="266" text-anchor="middle" dominant-baseline="central"
              transform="rotate(90 1150 266)" fill="rgba(255,255,255,0.9)"
              font-family="Barlow Condensed, sans-serif" font-size="48" font-weight="800" letter-spacing="8">
          ${esc(awayName)}
        </text>

        ${redzoneOverlay}
        ${midfieldBadge}
        ${linesSvg}
        ${hashesSvg}
        ${numbersSvg}

        <!-- Stadium Lighting Vignette -->
        <rect x="0" y="0" width="1200" height="533" fill="url(#turfVignette)" pointer-events="none" />

        <!-- Outer Sidelines & Goal Pylons -->
        <rect x="2" y="2" width="1196" height="529" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="4" />
        <rect x="96" y="2" width="8" height="12" fill="#f97316" />
        <rect x="96" y="519" width="8" height="12" fill="#f97316" />
        <rect x="1096" y="2" width="8" height="12" fill="#f97316" />
        <rect x="1096" y="519" width="8" height="12" fill="#f97316" />

        <!-- Live Drive Plays & Ball Position -->
        ${driveSvg}
        ${markersSvg}
      </svg>
    `;

    container.innerHTML = svg;
  }

  /**
   * Renders a compact graphical mini-field SVG string for the Multi-Game RedZone Wall.
   */
  function renderMiniFieldHtml(game) {
    const home = game.home || {};
    const away = game.away || {};
    const sit = game.situation || null;

    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';

    let bands = '';
    for (let i = 0; i < 10; i++) {
      bands += `<rect x="${50 + i * 50}" y="0" width="50" height="140" fill="${i % 2 === 0 ? '#185930' : '#144d29'}" />`;
    }

    let yLines = '';
    for (let yd = 0; yd <= 100; yd += 10) {
      const x = 50 + yd * 5;
      yLines += `<line x1="${x}" y1="0" x2="${x}" y2="140" stroke="rgba(255,255,255,${yd === 0 || yd === 100 ? 0.9 : 0.35})" stroke-width="${yd === 50 ? 2 : 1.2}" />`;
    }

    let rzShade = '';
    if (sit?.isRedZone && sit.possessionSide) {
      const rx = sit.possessionSide === 'home' ? 450 : 50;
      rzShade = `<rect x="${rx}" y="0" width="100" height="140" fill="rgba(239,68,68,0.22)" />`;
    }

    let ballSvg = '';
    if (sit && sit.yardLine !== null && sit.yardLine !== undefined && game.status?.state === 'in') {
      const losX = 50 + Math.max(0, Math.min(100, sit.yardLine)) * 5;
      const dir = sit.possessionSide === 'home' ? 1 : -1;

      ballSvg += `<line x1="${losX}" y1="0" x2="${losX}" y2="140" stroke="#38bdf8" stroke-width="2.5" />`;

      if (sit.down > 0 && sit.distance > 0 && sit.possessionSide) {
        const fdYard = sit.possessionSide === 'home' ? sit.yardLine + sit.distance : sit.yardLine - sit.distance;
        if (fdYard > 0 && fdYard < 100) {
          const fdX = 50 + fdYard * 5;
          ballSvg += `<line x1="${fdX}" y1="0" x2="${fdX}" y2="140" stroke="#f5c518" stroke-width="2.8" />`;
        }
      }

      const cx = losX + dir * 16;
      const tri = dir === 1
        ? `${cx - 4},64 ${cx + 5},70 ${cx - 4},76`
        : `${cx + 4},64 ${cx - 5},70 ${cx + 4},76`;

      ballSvg += `
        ${sit.possessionSide ? `<polygon points="${tri}" fill="#f5c518" />` : ''}
        <ellipse cx="${losX}" cy="70" rx="9" ry="5.5" fill="#8b4513" stroke="#fff" stroke-width="1.5" />
      `;
    } else {
      const statusLabel = game.status?.state === 'post' ? 'FINAL' : (game.status?.shortDetail || 'PREGAME');
      ballSvg = `
        <rect x="230" y="54" width="140" height="32" rx="4" fill="rgba(9,13,18,0.82)" />
        <text x="300" y="75" text-anchor="middle" fill="#e2e8f0"
              font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="700" letter-spacing="1.5">
          ${esc(statusLabel)}
        </text>
      `;
    }

    return `
      <svg viewBox="0 0 600 140" xmlns="http://www.w3.org/2000/svg">
        ${bands}
        <rect x="0" y="0" width="50" height="140" fill="${esc(homeColor)}" />
        <rect x="550" y="0" width="50" height="140" fill="${esc(awayColor)}" />
        <text x="25" y="70" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 25 70)"
              fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800" letter-spacing="3">
          ${esc(home.abbreviation)}
        </text>
        <text x="575" y="70" text-anchor="middle" dominant-baseline="central" transform="rotate(90 575 70)"
              fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800" letter-spacing="3">
          ${esc(away.abbreviation)}
        </text>
        ${rzShade}
        ${yLines}
        <rect x="1" y="1" width="598" height="138" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="2" />
        ${ballSvg}
      </svg>
    `;
  }

  /**
   * Renders an inline SVG Win Probability chart.
   */
  function renderWinProbChart(container, winProb, away, home) {
    if (!container) return;
    if (!Array.isArray(winProb) || winProb.length < 2) {
      container.innerHTML = `<div style="padding:32px 12px;text-align:center;color:#64748b;font-size:12px;">Win probability becomes available once plays are logged.</div>`;
      return;
    }

    const w = 420;
    const h = 104;
    const padX = 6;
    const padY = 8;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    // y=0 -> 100% HOME, y=104 -> 100% AWAY (midline = 50%)
    const pts = winProb.map((wp, i) => {
      const x = padX + (i / (winProb.length - 1)) * innerW;
      const pct = Math.max(0.01, Math.min(0.99, Number(wp.homeWinPct ?? 0.5)));
      const y = padY + (1 - pct) * innerH;
      return [x, y];
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const last = pts[pts.length - 1];
    const lastHomePct = winProb[winProb.length - 1].homeWinPct ?? 0.5;
    const activeColor = lastHomePct >= 0.5 ? (home?.color || '#38bdf8') : (away?.color || '#ef4444');

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="104" xmlns="http://www.w3.org/2000/svg">
        <line x1="${padX}" y1="${h / 2}" x2="${w - padX}" y2="${h / 2}"
              stroke="rgba(255,255,255,0.16)" stroke-dasharray="4 4" stroke-width="1" />
        <path d="${linePath}" fill="none" stroke="${esc(activeColor)}" stroke-width="2.5" stroke-linejoin="round" />
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4.2" fill="#f8fafc" stroke="${esc(activeColor)}" stroke-width="2" />
      </svg>
    `;
  }

  return {
    renderHeroField,
    renderMiniFieldHtml,
    renderWinProbChart
  };
})();
