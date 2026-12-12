/**
 * FieldCast Broadcast SVG Football Field & Telemetry Renderer (NFL + NCAA Football)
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

  function safeId(raw) {
    return String(raw || 'g').replace(/[^a-zA-Z0-9_-]/g, '');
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
        return 'rgba(226, 232, 240, 0.58)';
      default:
        return 'rgba(255, 255, 255, 0.78)';
    }
  }

  function fitEndzoneFontSize(text) {
    const len = String(text || '').length;
    if (len <= 6) return 44;
    if (len <= 9) return 38;
    if (len <= 13) return 31;
    return 25;
  }

  /**
   * Renders the full broadcast SVG NFL / NCAA Football field into `container`.
   */
  function renderHeroField(container, game, drive, highlightedPlayId = null) {
    if (!container || !game) return;

    const uid = safeId(game.id);
    const home = game.home || {};
    const away = game.away || {};
    const sit = game.situation || null;

    const isCollegeFb = game.sport === 'ncaaf';
    const isLive = game.status?.state === 'in';
    const homeColor = home.color || '#1d4ed8';
    const homeAlt = home.alternateColor || '#f8fafc';
    const awayColor = away.color || '#b91c1c';
    const awayAlt = away.alternateColor || '#f8fafc';
    const homeName = ((isCollegeFb ? (home.location || home.shortDisplayName || home.name) : (home.name || home.abbreviation)) || 'HOME').toUpperCase();
    const awayName = ((isCollegeFb ? (away.location || away.shortDisplayName || away.name) : (away.name || away.abbreviation)) || 'AWAY').toUpperCase();
    const homeFont = fitEndzoneFontSize(homeName);
    const awayFont = fitEndzoneFontSize(awayName);

    // 1. Alternating 5-yard mowed turf bands (100 yards = 20 bands of 50px)
    let turfBands = '';
    for (let i = 0; i < 20; i++) {
      const fill = i % 2 === 0 ? '#185e33' : '#13502b';
      turfBands += `<rect x="${100 + i * 50}" y="0" width="50" height="533" fill="${fill}" />`;
    }

    // 2. Red Zone luminous warning overlay when offense is inside opponent's 20
    let redzoneOverlay = '';
    if (sit?.isRedZone && sit.possessionSide) {
      const rzX = sit.possessionSide === 'home' ? 900 : 100;
      const line20X = sit.possessionSide === 'home' ? 900 : 300;
      redzoneOverlay = `
        <rect x="${rzX}" y="0" width="200" height="533" fill="url(#rzGrad-${uid})" />
        <rect x="${rzX}" y="0" width="200" height="533" fill="url(#rzStripe-${uid})" />
        <line x1="${line20X}" y1="0" x2="${line20X}" y2="533" stroke="#ef4444" stroke-width="3.2" stroke-dasharray="10 6" opacity="0.82" />
        <g transform="translate(${rzX + 100}, 28)">
          <rect x="-58" y="-14" width="116" height="24" rx="4" fill="rgba(185, 28, 28, 0.88)" stroke="rgba(254,202,202,0.75)" stroke-width="1.2" />
          <text x="0" y="3" text-anchor="middle" fill="#fef2f2"
                font-family="Barlow Condensed, sans-serif" font-size="15" font-weight="800" letter-spacing="2.6">
            RED ZONE
          </text>
        </g>
      `;
    }

    // 3. Yard lines (every 5 yards) & hash marks (wider NCAA hashes vs narrower NFL hashes)
    let linesSvg = '';
    for (let yd = 0; yd <= 100; yd += 5) {
      const x = yardToX(yd);
      const isGoal = yd === 0 || yd === 100;
      const isMid = yd === 50;
      const strokeW = isGoal ? 4.5 : isMid ? 3.2 : 1.7;
      const opacity = isGoal ? 0.96 : isMid ? 0.86 : 0.44;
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
        <line x1="${x}" y1="8" x2="${x}" y2="18" stroke="rgba(255,255,255,0.36)" stroke-width="1.2" />
        <line x1="${x}" y1="515" x2="${x}" y2="525" stroke="rgba(255,255,255,0.36)" stroke-width="1.2" />
        <line x1="${x}" y1="${hashTopY1}" x2="${x}" y2="${hashTopY2}" stroke="rgba(255,255,255,0.36)" stroke-width="1.2" />
        <line x1="${x}" y1="${hashBotY1}" x2="${x}" y2="${hashBotY2}" stroke="rgba(255,255,255,0.36)" stroke-width="1.2" />
      `;
    }

    // 4. Yard numbers (10, 20, 30, 40, 50, 40, 30, 20, 10) with crisp broadcast shadow
    let numbersSvg = '';
    for (let yd = 10; yd <= 90; yd += 10) {
      const label = yd <= 50 ? yd : 100 - yd;
      const x = yardToX(yd);
      numbersSvg += `
        <text x="${x}" y="82" text-anchor="middle" fill="rgba(255,255,255,0.50)"
              font-family="Barlow Condensed, sans-serif" font-size="38" font-weight="800" letter-spacing="2">
          ${label}
        </text>
        <text x="${x}" y="478" text-anchor="middle" fill="rgba(255,255,255,0.50)"
              font-family="Barlow Condensed, sans-serif" font-size="38" font-weight="800" letter-spacing="2">
          ${label}
        </text>
      `;
      if (yd < 50) {
        numbersSvg += `<polygon points="${x - 32},68 ${x - 24},63 ${x - 24},73" fill="rgba(255,255,255,0.42)" />`;
        numbersSvg += `<polygon points="${x - 32},464 ${x - 24},459 ${x - 24},469" fill="rgba(255,255,255,0.42)" />`;
      } else if (yd > 50) {
        numbersSvg += `<polygon points="${x + 32},68 ${x + 24},63 ${x + 24},73" fill="rgba(255,255,255,0.42)" />`;
        numbersSvg += `<polygon points="${x + 32},464 ${x + 24},459 ${x + 24},469" fill="rgba(255,255,255,0.42)" />`;
      }
    }

    // 4b. Painted 25-Yard Line Conference / League Field Stencils (authentic broadcast touch)
    const leftConfMark = (isCollegeFb ? (home.conference || 'NCAA') : 'NFL').toUpperCase();
    const rightConfMark = (isCollegeFb ? (away.conference || home.conference || 'NCAA') : 'NFL').toUpperCase();
    const fieldMarksSvg = `
      <g opacity="0.22" font-family="Barlow Condensed, sans-serif" font-weight="800" letter-spacing="3">
        <rect x="308" y="246" width="84" height="40" rx="6" fill="none" stroke="#ffffff" stroke-width="2" />
        <text x="350" y="273" text-anchor="middle" fill="#ffffff" font-size="22">${esc(leftConfMark.slice(0, 8))}</text>
        <rect x="808" y="246" width="84" height="40" rx="6" fill="none" stroke="#ffffff" stroke-width="2" />
        <text x="850" y="273" text-anchor="middle" fill="#ffffff" font-size="22">${esc(rightConfMark.slice(0, 8))}</text>
      </g>
    `;

    // 5. Drive Play Trail (every play in the selected/current drive)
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
      const opacity = isFocused ? 0.98 : 0.34;
      const strokeW = isFocused ? 4.4 : 2.3;

      const offsetStep = ((idx % 5) - 2) * 26;
      const y = isFocused ? baseLaneY : baseLaneY + offsetStep;

      if (Math.abs(x2 - x1) < 3) {
        driveSvg += `
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 7 : 4}" fill="none"
                  stroke="${color}" stroke-width="${isFocused ? 2.6 : 1.5}" opacity="${opacity}" />
        `;
      } else if (p.playKind === 'pass' || p.playKind === 'touchdown' || p.playKind === 'field_goal') {
        const midX = (x1 + x2) / 2;
        const arcLift = Math.min(88, Math.max(28, Math.abs(x2 - x1) * 0.25));
        const ctrlY = y - arcLift;
        const dash = p.playKind === 'pass' ? 'stroke-dasharray="9 5"' : '';
        driveSvg += `
          ${isFocused ? `<path d="M ${x1} ${y + 3} Q ${midX} ${ctrlY + 5} ${x2} ${y + 3}" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="${strokeW + 2}" stroke-linecap="round" />` : ''}
          <path d="M ${x1} ${y} Q ${midX} ${ctrlY} ${x2} ${y}"
                fill="none" stroke="${color}" stroke-width="${strokeW}" ${dash}
                stroke-linecap="round" opacity="${opacity}" ${isFocused ? `filter="url(#fcGlow-${uid})"` : ''} />
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 5 : 3}" fill="${color}" stroke="#0b1220" stroke-width="1.2" opacity="${opacity}" />
          <circle cx="${x2}" cy="${y}" r="${isFocused ? 6.5 : 3.5}" fill="${color}" stroke="#ffffff" stroke-width="${isFocused ? 1.8 : 0.8}" opacity="${opacity}" />
        `;
      } else {
        driveSvg += `
          ${isFocused ? `<line x1="${x1}" y1="${y + 3}" x2="${x2}" y2="${y + 3}" stroke="rgba(0,0,0,0.45)" stroke-width="${strokeW + 2}" stroke-linecap="round" />` : ''}
          <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"
                stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" opacity="${opacity}" ${isFocused ? `filter="url(#fcGlow-${uid})"` : ''} />
          <circle cx="${x1}" cy="${y}" r="${isFocused ? 5 : 3}" fill="${color}" stroke="#0b1220" stroke-width="1.2" opacity="${opacity}" />
          <circle cx="${x2}" cy="${y}" r="${isFocused ? 6.5 : 3.5}" fill="${color}" stroke="#ffffff" stroke-width="${isFocused ? 1.8 : 0.8}" opacity="${opacity}" />
        `;
      }

      if (isFocused && p.statYardage !== 0) {
        const midX = (x1 + x2) / 2;
        const labelY = p.playKind === 'pass' ? y - Math.min(72, Math.max(26, Math.abs(x2 - x1) * 0.17)) - 10 : y - 18;
        const sign = p.statYardage > 0 ? '+' : '';
        const prefix = p.playKind === 'touchdown' ? 'TD ' : '';
        const txt = `${prefix}${sign}${p.statYardage} YD`;
        const boxW = Math.max(68, txt.length * 8.2 + 16);
        driveSvg += `
          <g transform="translate(${midX}, ${Math.max(44, labelY)})">
            <rect x="${-boxW / 2}" y="-13" width="${boxW}" height="24" rx="5" fill="rgba(9,13,18,0.92)" stroke="${color}" stroke-width="1.5" />
            <text x="0" y="3" text-anchor="middle" fill="${color}"
                  font-family="JetBrains Mono, monospace" font-size="12" font-weight="700">
              ${txt}
            </text>
          </g>
        `;
      }
    });

    // 6. Line of Scrimmage (LOS), First Down Line, and 3D Broadcast Football Marker
    let markersSvg = '';
    const hasBallSpot = sit && sit.yardLine !== null && sit.yardLine !== undefined && isLive;
    const ballYard = hasBallSpot
      ? sit.yardLine
      : (shownPlays.length ? shownPlays[shownPlays.length - 1].endYardLine : null);

    if (ballYard !== null && ballYard !== undefined) {
      const losX = yardToX(ballYard);
      const possSide = sit?.possessionSide || (shownPlays.length ? shownPlays[shownPlays.length - 1].possessionSide : null);
      const dir = possSide === 'home' ? 1 : -1;
      const possColor = possSide === 'home' ? homeColor : awayColor;
      const possAbbr = possSide === 'home' ? home.abbreviation : away.abbreviation;
      const possLogo = possSide === 'home' ? home.logo : away.logo;

      // Glowing Broadcast Line of Scrimmage (Cyan-Blue)
      markersSvg += `
        <line x1="${losX}" y1="0" x2="${losX}" y2="533" stroke="#38bdf8" stroke-width="6" opacity="0.24" />
        <line x1="${losX}" y1="0" x2="${losX}" y2="533" stroke="#38bdf8" stroke-width="3.2" opacity="0.96" />
        <rect x="${losX - 18}" y="507" width="36" height="18" rx="3" fill="#0ea5e9" />
        <text x="${losX}" y="520" text-anchor="middle" fill="#082f49"
              font-family="Barlow Condensed, sans-serif" font-size="12" font-weight="800">LOS</text>
      `;

      // Glowing Broadcast First Down Line (Gold)
      if (sit?.down > 0 && sit?.distance > 0 && possSide) {
        const fdYard = possSide === 'home' ? ballYard + sit.distance : ballYard - sit.distance;
        if (fdYard > 0 && fdYard < 100) {
          const fdX = yardToX(fdYard);
          markersSvg += `
            <line x1="${fdX}" y1="0" x2="${fdX}" y2="533" stroke="#f5c518" stroke-width="7" opacity="0.24" />
            <line x1="${fdX}" y1="0" x2="${fdX}" y2="533" stroke="#f5c518" stroke-width="3.8" opacity="0.98" />
            <rect x="${fdX - 22}" y="8" width="44" height="22" rx="4" fill="#f5c518" stroke="#090d12" stroke-width="1.2" />
            <text x="${fdX}" y="23" text-anchor="middle" fill="#090d12"
                  font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800">1ST</text>
          `;
        }
      }

      // 3D Shaded Leather Football + Glowing Team Ring + Direction Arrow
      const chevronX = losX + dir * 28;
      const chevronPts = dir === 1
        ? `${chevronX - 7},256 ${chevronX + 8},266 ${chevronX - 7},276`
        : `${chevronX + 7},256 ${chevronX - 8},266 ${chevronX + 7},276`;

      markersSvg += `
        <g>
          ${possSide ? `<circle cx="${losX}" cy="266" r="22" fill="${esc(possColor)}" fill-opacity="0.28" stroke="${esc(possColor)}" stroke-width="2" />` : ''}
          ${possSide ? `<polygon points="${chevronPts}" fill="#f5c518" stroke="#090d12" stroke-width="1.2" />` : ''}
          <!-- Turf Shadow -->
          <ellipse cx="${losX + 2}" cy="272" rx="15" ry="7.5" fill="rgba(0,0,0,0.45)" />
          <!-- Shaded Leather Pigskin -->
          <ellipse cx="${losX}" cy="266" rx="15" ry="9" fill="url(#ballGrad-${uid})" stroke="#ffffff" stroke-width="1.8" />
          ${isCollegeFb ? `
            <path d="M ${losX - 9} 259 Q ${losX - 11} 266 ${losX - 9} 273" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.88" />
            <path d="M ${losX + 9} 259 Q ${losX + 11} 266 ${losX + 9} 273" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.88" />
          ` : ''}
          <!-- White Laces -->
          <line x1="${losX - 5.5}" y1="265.5" x2="${losX + 5.5}" y2="265.5" stroke="#ffffff" stroke-width="1.6" />
          <line x1="${losX - 3.5}" y1="263" x2="${losX - 3.5}" y2="268" stroke="#ffffff" stroke-width="1.2" />
          <line x1="${losX}" y1="263" x2="${losX}" y2="268" stroke="#ffffff" stroke-width="1.2" />
          <line x1="${losX + 3.5}" y1="263" x2="${losX + 3.5}" y2="268" stroke="#ffffff" stroke-width="1.2" />
        </g>
      `;

      // Floating Broadcast Situation Pill with Team Logo
      const pillText = sit?.shortDownDistanceText
        ? `${possAbbr ? possAbbr + ' · ' : ''}${sit.shortDownDistanceText}${sit.possessionText ? ' · ' + sit.possessionText : ''}`
        : (sit?.possessionText || '');

      if (pillText) {
        const hasLogo = Boolean(possLogo);
        const pillW = Math.max(134, pillText.length * 8.4 + (hasLogo ? 46 : 24));
        const pillX = Math.max(108 + pillW / 2, Math.min(1092 - pillW / 2, losX));
        markersSvg += `
          <g transform="translate(${pillX}, 308)">
            <rect x="${-pillW / 2}" y="0" width="${pillW}" height="32" rx="6"
                  fill="rgba(9,13,18,0.94)" stroke="${esc(possColor)}" stroke-width="2" />
            <rect x="${-pillW / 2 + 1}" y="1" width="5" height="30" rx="2" fill="${esc(possColor)}" />
            ${hasLogo ? `<image href="${esc(possLogo)}" x="${-pillW / 2 + 11}" y="5" width="22" height="22" preserveAspectRatio="xMidYMid meet" />` : ''}
            <text x="${hasLogo ? 12 : 0}" y="21" text-anchor="middle" fill="#f8fafc"
                  font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="700" letter-spacing="0.8">
              ${esc(pillText)}
            </text>
          </g>
        `;
      }
    }

    // 7. Hero Midfield Painted Logo & Crest Shield
    const midfieldBadge = home.logo
      ? `
        <g>
          <circle cx="600" cy="266" r="78" fill="${esc(homeColor)}" fill-opacity="0.22" stroke="rgba(255,255,255,0.45)" stroke-width="2.6" />
          <circle cx="600" cy="266" r="71" fill="none" stroke="${esc(homeAlt)}" stroke-opacity="0.38" stroke-width="2" />
          <image href="${esc(home.logo)}" x="534" y="200" width="132" height="132" opacity="0.62"
                 preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />
        </g>
      `
      : `
        <g>
          <circle cx="600" cy="266" r="64" fill="${esc(homeColor)}" fill-opacity="0.22" stroke="rgba(255,255,255,0.45)" stroke-width="2.5" />
          <text x="600" y="277" text-anchor="middle" fill="rgba(255,255,255,0.55)"
                font-family="Barlow Condensed, sans-serif" font-size="34" font-weight="800" letter-spacing="3">
            ${esc(home.abbreviation || '50')}
          </text>
        </g>
      `;

    // 8. Endzone Dual Team Logos (flanking the bold team wordmarks)
    const homeEndzoneLogos = home.logo
      ? `
        <g opacity="0.92">
          <circle cx="50" cy="56" r="30" fill="rgba(9,13,18,0.28)" />
          <image href="${esc(home.logo)}" x="23" y="29" width="54" height="54" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />
          <circle cx="50" cy="477" r="30" fill="rgba(9,13,18,0.28)" />
          <image href="${esc(home.logo)}" x="23" y="450" width="54" height="54" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />
        </g>
      `
      : '';

    const awayEndzoneLogos = away.logo
      ? `
        <g opacity="0.92">
          <circle cx="1150" cy="56" r="30" fill="rgba(9,13,18,0.28)" />
          <image href="${esc(away.logo)}" x="1123" y="29" width="54" height="54" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />
          <circle cx="1150" cy="477" r="30" fill="rgba(9,13,18,0.28)" />
          <image href="${esc(away.logo)}" x="1123" y="450" width="54" height="54" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />
        </g>
      `
      : '';

    // 9. Stylized Bowl / CFP / Primetime Banner at top-center of field
    const topHeadline = (isCollegeFb && game.week && !/^Week\s+\d+/i.test(game.week))
      ? game.week
      : '';
    const topBannerSvg = topHeadline && !sit?.isRedZone
      ? (() => {
          const clean = topHeadline.slice(0, 44);
          const bw = Math.max(190, clean.length * 8.2 + 34);
          return `
            <g transform="translate(600, 24)">
              <rect x="${-bw / 2}" y="-13" width="${bw}" height="26" rx="13"
                    fill="rgba(9,13,18,0.82)" stroke="rgba(245,197,24,0.55)" stroke-width="1.4" />
              <text x="0" y="5" text-anchor="middle" fill="#fde68a"
                    font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800" letter-spacing="1.6">
                ★ ${esc(clean.toUpperCase())} ★
              </text>
            </g>
          `;
        })()
      : '';

    // 10. Broadcast Pregame / Final Matchup Crest Card (when no live ball spot & no drive trail)
    let matchupOverlay = '';
    if (!isLive && !shownPlays.length) {
      const isFinal = game.status?.state === 'post';
      const statusBadge = isFinal
        ? `FINAL · ${away.abbreviation} ${away.score} — ${home.abbreviation} ${home.score}`
        : (game.status?.detail || game.status?.shortDetail || 'UPCOMING MATCHUP');
      const venueLine = game.venue?.name
        ? `${game.venue.name}${game.venue.city ? ` · ${game.venue.city}, ${game.venue.state || ''}` : ''}`
        : (game.odds?.details || '');
      const awayTitle = `${away.rank ? `#${away.rank} ` : ''}${away.shortDisplayName || away.abbreviation}`;
      const homeTitle = `${home.rank ? `#${home.rank} ` : ''}${home.shortDisplayName || home.abbreviation}`;

      matchupOverlay = `
        <g transform="translate(600, 266)">
          <rect x="-252" y="-92" width="504" height="184" rx="16"
                fill="rgba(9,13,18,0.86)" stroke="rgba(255,255,255,0.22)" stroke-width="1.6" />
          <!-- Team color top accent bars -->
          <path d="M -252 -76 A 16 16 0 0 1 -236 -92 L 0 -92 L 0 -86 L -252 -86 Z" fill="${esc(awayColor)}" />
          <path d="M 0 -92 L 236 -92 A 16 16 0 0 1 252 -76 L 252 -86 L 0 -86 Z" fill="${esc(homeColor)}" />

          <!-- Status Pill -->
          <rect x="-126" y="-76" width="252" height="24" rx="12" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.16)" stroke-width="1" />
          <text x="0" y="-60" text-anchor="middle" fill="${isFinal ? '#f5c518' : '#38bdf8'}"
                font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800" letter-spacing="1.4">
            ${esc(statusBadge.toUpperCase())}
          </text>

          <!-- Away Medallion -->
          <circle cx="-132" cy="-2" r="42" fill="${esc(awayColor)}" fill-opacity="0.26" stroke="${esc(awayColor)}" stroke-width="2.5" />
          ${away.logo
            ? `<image href="${esc(away.logo)}" x="-166" y="-36" width="68" height="68" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />`
            : `<text x="-132" y="7" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="24" font-weight="800">${esc(away.abbreviation)}</text>`}
          <text x="-132" y="56" text-anchor="middle" fill="#f8fafc"
                font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="800" letter-spacing="0.6">
            ${esc(awayTitle.toUpperCase())}
          </text>
          <text x="-132" y="72" text-anchor="middle" fill="#94a3b8"
                font-family="JetBrains Mono, monospace" font-size="10.5">
            ${esc([away.record, away.conference].filter(Boolean).join(' · '))}
          </text>

          <!-- Center VS / Score Divider -->
          <circle cx="0" cy="-4" r="24" fill="rgba(15,23,42,0.92)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5" />
          <text x="0" y="3" text-anchor="middle" fill="#f5c518"
                font-family="Barlow Condensed, sans-serif" font-size="20" font-weight="800" letter-spacing="1.5">
            ${isFinal ? `${away.score}-${home.score}` : 'VS'}
          </text>

          <!-- Home Medallion -->
          <circle cx="132" cy="-2" r="42" fill="${esc(homeColor)}" fill-opacity="0.26" stroke="${esc(homeColor)}" stroke-width="2.5" />
          ${home.logo
            ? `<image href="${esc(home.logo)}" x="98" y="-36" width="68" height="68" preserveAspectRatio="xMidYMid meet" filter="url(#logoShadow-${uid})" />`
            : `<text x="132" y="7" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="24" font-weight="800">${esc(home.abbreviation)}</text>`}
          <text x="132" y="56" text-anchor="middle" fill="#f8fafc"
                font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="800" letter-spacing="0.6">
            ${esc(homeTitle.toUpperCase())}
          </text>
          <text x="132" y="72" text-anchor="middle" fill="#94a3b8"
                font-family="JetBrains Mono, monospace" font-size="10.5">
            ${esc([home.record, home.conference].filter(Boolean).join(' · '))}
          </text>

          ${venueLine ? `
            <text x="0" y="86" text-anchor="middle" fill="rgba(203,213,225,0.75)"
                  font-family="Inter, sans-serif" font-size="10.5" font-weight="500">
              ${esc(venueLine.slice(0, 62))}
            </text>
          ` : ''}
        </g>
      `;
    }

    const svg = `
      <svg viewBox="0 0 1200 533" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} live field">
        <defs>
          <linearGradient id="turfVignette-${uid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#000" stop-opacity="0.30" />
            <stop offset="16%" stop-color="#000" stop-opacity="0" />
            <stop offset="84%" stop-color="#000" stop-opacity="0" />
            <stop offset="100%" stop-color="#000" stop-opacity="0.34" />
          </linearGradient>
          <radialGradient id="stadiumFlood-${uid}" cx="50%" cy="48%" r="62%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.11" />
            <stop offset="65%" stop-color="#ffffff" stop-opacity="0.02" />
            <stop offset="100%" stop-color="#000000" stop-opacity="0.22" />
          </radialGradient>
          <linearGradient id="homeEzGrad-${uid}" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${esc(homeColor)}" stop-opacity="1" />
            <stop offset="100%" stop-color="${esc(homeColor)}" stop-opacity="0.78" />
          </linearGradient>
          <linearGradient id="awayEzGrad-${uid}" x1="1" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${esc(awayColor)}" stop-opacity="1" />
            <stop offset="100%" stop-color="${esc(awayColor)}" stop-opacity="0.78" />
          </linearGradient>
          <linearGradient id="rzGrad-${uid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ef4444" stop-opacity="0.24" />
            <stop offset="50%" stop-color="#ef4444" stop-opacity="0.12" />
            <stop offset="100%" stop-color="#ef4444" stop-opacity="0.24" />
          </linearGradient>
          <pattern id="rzStripe-${uid}" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <line x1="0" y1="0" x2="0" y2="22" stroke="rgba(239,68,68,0.14)" stroke-width="5" />
          </pattern>
          <pattern id="endzoneDiag-${uid}" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="16" stroke="rgba(255,255,255,0.09)" stroke-width="5" />
          </pattern>
          <pattern id="turfGrain-${uid}" width="40" height="40" patternUnits="userSpaceOnUse">
            <rect x="0" y="0" width="40" height="20" fill="rgba(255,255,255,0.018)" />
          </pattern>
          <radialGradient id="ballGrad-${uid}" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stop-color="#c26b2d" />
            <stop offset="55%" stop-color="#8b4513" />
            <stop offset="100%" stop-color="#4e2307" />
          </radialGradient>
          <filter id="logoShadow-${uid}" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.55" />
          </filter>
          <filter id="fcGlow-${uid}" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <!-- Mowed Stadium Turf + Cross-Cut Texture -->
        ${turfBands}
        <rect x="100" y="0" width="1000" height="533" fill="url(#turfGrain-${uid})" />

        <!-- Home Endzone (LEFT: 0..100) -->
        <rect x="0" y="0" width="100" height="533" fill="url(#homeEzGrad-${uid})" />
        <rect x="0" y="0" width="100" height="533" fill="url(#endzoneDiag-${uid})" />
        <rect x="6" y="6" width="88" height="521" fill="none" stroke="${esc(homeAlt)}" stroke-opacity="0.4" stroke-width="2" />
        ${homeEndzoneLogos}
        <text x="50" y="266" text-anchor="middle" dominant-baseline="central"
              transform="rotate(-90 50 266)" fill="rgba(255,255,255,0.94)"
              font-family="Barlow Condensed, sans-serif" font-size="${homeFont}" font-weight="800" letter-spacing="6"
              filter="url(#logoShadow-${uid})">
          ${esc(homeName)}
        </text>

        <!-- Away Endzone (RIGHT: 1100..1200) -->
        <rect x="1100" y="0" width="100" height="533" fill="url(#awayEzGrad-${uid})" />
        <rect x="1100" y="0" width="100" height="533" fill="url(#endzoneDiag-${uid})" />
        <rect x="1106" y="6" width="88" height="521" fill="none" stroke="${esc(awayAlt)}" stroke-opacity="0.4" stroke-width="2" />
        ${awayEndzoneLogos}
        <text x="1150" y="266" text-anchor="middle" dominant-baseline="central"
              transform="rotate(90 1150 266)" fill="rgba(255,255,255,0.94)"
              font-family="Barlow Condensed, sans-serif" font-size="${awayFont}" font-weight="800" letter-spacing="6"
              filter="url(#logoShadow-${uid})">
          ${esc(awayName)}
        </text>

        ${redzoneOverlay}
        ${fieldMarksSvg}
        ${linesSvg}
        ${hashesSvg}
        ${midfieldBadge}
        ${numbersSvg}

        <!-- Overhead Stadium Floodlight & Lighting Vignette -->
        <rect x="0" y="0" width="1200" height="533" fill="url(#stadiumFlood-${uid})" pointer-events="none" />
        <rect x="0" y="0" width="1200" height="533" fill="url(#turfVignette-${uid})" pointer-events="none" />

        <!-- Team-Branded Sideline Bench Accent Strips -->
        <rect x="260" y="0" width="240" height="5" fill="${esc(homeColor)}" opacity="0.88" />
        <rect x="700" y="0" width="240" height="5" fill="${esc(awayColor)}" opacity="0.88" />

        <!-- Outer Sidelines, Goalposts & Corner Pylons -->
        <rect x="2" y="2" width="1196" height="529" fill="none" stroke="rgba(255,255,255,0.88)" stroke-width="4" />
        <!-- Overhead Broadcast Yellow Goalposts -->
        <g stroke="#facc15" stroke-width="4" stroke-linecap="round">
          <line x1="6" y1="224" x2="6" y2="308" />
          <line x1="2" y1="266" x2="10" y2="266" />
          <line x1="1194" y1="224" x2="1194" y2="308" />
          <line x1="1190" y1="266" x2="1198" y2="266" />
        </g>
        <!-- Orange Goal Line Pylons -->
        <rect x="96" y="2" width="8" height="13" rx="1" fill="#f97316" />
        <rect x="96" y="518" width="8" height="13" rx="1" fill="#f97316" />
        <rect x="1096" y="2" width="8" height="13" rx="1" fill="#f97316" />
        <rect x="1096" y="518" width="8" height="13" rx="1" fill="#f97316" />

        ${topBannerSvg}

        <!-- Live Drive Plays & Ball Position (or Broadcast Pregame/Final Crest) -->
        ${driveSvg}
        ${markersSvg}
        ${matchupOverlay}
      </svg>
    `;

    container.innerHTML = svg;
  }

  /**
   * Renders a compact graphical mini-field SVG string for the Multi-Game RedZone Wall.
   */
  function renderMiniFieldHtml(game) {
    const uid = safeId(game.id);
    const home = game.home || {};
    const away = game.away || {};
    const sit = game.situation || null;

    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';

    let bands = '';
    for (let i = 0; i < 10; i++) {
      bands += `<rect x="${50 + i * 50}" y="0" width="50" height="140" fill="${i % 2 === 0 ? '#185e33' : '#13502b'}" />`;
    }

    let yLines = '';
    for (let yd = 0; yd <= 100; yd += 10) {
      const x = 50 + yd * 5;
      yLines += `<line x1="${x}" y1="0" x2="${x}" y2="140" stroke="rgba(255,255,255,${yd === 0 || yd === 100 ? 0.92 : 0.34})" stroke-width="${yd === 50 ? 2 : 1.2}" />`;
    }

    let rzShade = '';
    if (sit?.isRedZone && sit.possessionSide) {
      const rx = sit.possessionSide === 'home' ? 450 : 50;
      rzShade = `<rect x="${rx}" y="0" width="100" height="140" fill="rgba(239,68,68,0.26)" />`;
    }

    const midLogo = home.logo
      ? `<circle cx="300" cy="70" r="28" fill="${esc(homeColor)}" fill-opacity="0.2" stroke="rgba(255,255,255,0.28)" stroke-width="1.2" /><image href="${esc(home.logo)}" x="278" y="48" width="44" height="44" opacity="0.52" preserveAspectRatio="xMidYMid meet" />`
      : '';

    let ballSvg = '';
    if (sit && sit.yardLine !== null && sit.yardLine !== undefined && game.status?.state === 'in') {
      const losX = 50 + Math.max(0, Math.min(100, sit.yardLine)) * 5;
      const dir = sit.possessionSide === 'home' ? 1 : -1;

      ballSvg += `<line x1="${losX}" y1="0" x2="${losX}" y2="140" stroke="#38bdf8" stroke-width="2.6" />`;

      if (sit.down > 0 && sit.distance > 0 && sit.possessionSide) {
        const fdYard = sit.possessionSide === 'home' ? sit.yardLine + sit.distance : sit.yardLine - sit.distance;
        if (fdYard > 0 && fdYard < 100) {
          const fdX = 50 + fdYard * 5;
          ballSvg += `<line x1="${fdX}" y1="0" x2="${fdX}" y2="140" stroke="#f5c518" stroke-width="3" />`;
        }
      }

      const cx = losX + dir * 16;
      const tri = dir === 1
        ? `${cx - 4},64 ${cx + 5},70 ${cx - 4},76`
        : `${cx + 4},64 ${cx - 5},70 ${cx + 4},76`;

      ballSvg += `
        ${sit.possessionSide ? `<polygon points="${tri}" fill="#f5c518" />` : ''}
        <ellipse cx="${losX}" cy="70" rx="9.5" ry="5.8" fill="#8b4513" stroke="#fff" stroke-width="1.6" />
        <line x1="${losX - 3.5}" y1="70" x2="${losX + 3.5}" y2="70" stroke="#fff" stroke-width="1.2" />
      `;
    } else {
      const statusLabel = game.status?.state === 'post' ? 'FINAL' : (game.status?.shortDetail || 'PREGAME');
      ballSvg = `
        <rect x="215" y="52" width="170" height="36" rx="6" fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.18)" stroke-width="1" />
        <text x="300" y="75" text-anchor="middle" fill="#f1f5f9"
              font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="700" letter-spacing="1.4">
          ${esc(statusLabel)}
        </text>
      `;
    }

    return `
      <svg viewBox="0 0 600 140" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="mfDiag-${uid}" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(255,255,255,0.1)" stroke-width="3" />
          </pattern>
        </defs>
        ${bands}
        <rect x="0" y="0" width="50" height="140" fill="${esc(homeColor)}" />
        <rect x="0" y="0" width="50" height="140" fill="url(#mfDiag-${uid})" />
        <rect x="550" y="0" width="50" height="140" fill="${esc(awayColor)}" />
        <rect x="550" y="0" width="50" height="140" fill="url(#mfDiag-${uid})" />
        ${home.logo
          ? `<image href="${esc(home.logo)}" x="9" y="54" width="32" height="32" preserveAspectRatio="xMidYMid meet" />`
          : `<text x="25" y="70" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 25 70)" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800" letter-spacing="3">${esc(home.abbreviation)}</text>`}
        ${away.logo
          ? `<image href="${esc(away.logo)}" x="559" y="54" width="32" height="32" preserveAspectRatio="xMidYMid meet" />`
          : `<text x="575" y="70" text-anchor="middle" dominant-baseline="central" transform="rotate(90 575 70)" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800" letter-spacing="3">${esc(away.abbreviation)}</text>`}
        ${rzShade}
        ${yLines}
        ${midLogo}
        <rect x="1" y="1" width="598" height="138" fill="none" stroke="rgba(255,255,255,0.68)" stroke-width="2" />
        ${ballSvg}
      </svg>
    `;
  }

  /**
   * Renders an inline SVG Win Probability chart with dual-team area shading & logos.
   */
  function renderWinProbChart(container, winProb, away, home) {
    if (!container) return;
    if (!Array.isArray(winProb) || winProb.length < 2) {
      container.innerHTML = `<div style="padding:32px 12px;text-align:center;color:#64748b;font-size:12px;">Win probability becomes available once plays are logged.</div>`;
      return;
    }

    const uid = safeId(`${home?.id || 'h'}_${away?.id || 'a'}`);
    const w = 420;
    const h = 108;
    const padL = 28;
    const padR = 8;
    const padY = 8;
    const innerW = w - padL - padR;
    const innerH = h - padY * 2;
    const midY = h / 2;

    const pts = winProb.map((wp, i) => {
      const x = padL + (i / (winProb.length - 1)) * innerW;
      const pct = Math.max(0.01, Math.min(0.99, Number(wp.homeWinPct ?? 0.5)));
      const y = padY + (1 - pct) * innerH;
      return [x, y];
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${pts[pts.length - 1][0].toFixed(1)} ${midY.toFixed(1)} L ${pts[0][0].toFixed(1)} ${midY.toFixed(1)} Z`;
    const last = pts[pts.length - 1];
    const lastHomePct = winProb[winProb.length - 1].homeWinPct ?? 0.5;
    const homeCol = home?.color || '#38bdf8';
    const awayCol = away?.color || '#ef4444';
    const activeColor = lastHomePct >= 0.5 ? homeCol : awayCol;

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="108" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <clipPath id="wpTop-${uid}"><rect x="${padL}" y="0" width="${innerW}" height="${midY}" /></clipPath>
          <clipPath id="wpBot-${uid}"><rect x="${padL}" y="${midY}" width="${innerW}" height="${h - midY}" /></clipPath>
        </defs>
        ${home?.logo ? `<image href="${esc(home.logo)}" x="2" y="8" width="20" height="20" opacity="0.82" preserveAspectRatio="xMidYMid meet" />` : ''}
        ${away?.logo ? `<image href="${esc(away.logo)}" x="2" y="${h - 28}" width="20" height="20" opacity="0.82" preserveAspectRatio="xMidYMid meet" />` : ''}
        <line x1="${padL}" y1="${midY}" x2="${w - padR}" y2="${midY}"
              stroke="rgba(255,255,255,0.22)" stroke-dasharray="4 4" stroke-width="1" />
        <path d="${areaPath}" fill="${esc(homeCol)}" fill-opacity="0.22" clip-path="url(#wpTop-${uid})" />
        <path d="${areaPath}" fill="${esc(awayCol)}" fill-opacity="0.22" clip-path="url(#wpBot-${uid})" />
        <path d="${linePath}" fill="none" stroke="${esc(activeColor)}" stroke-width="2.5" stroke-linejoin="round" />
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="7" fill="${esc(activeColor)}" fill-opacity="0.28" />
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4" fill="#f8fafc" stroke="${esc(activeColor)}" stroke-width="2" />
      </svg>
    `;
  }

  return {
    renderHeroField,
    renderMiniFieldHtml,
    renderWinProbChart
  };
})();
