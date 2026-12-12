/**
 * FieldCast Broadcast SVG Basketball Hardwood Court & Shot Chart Renderer
 * Matches ESPN basketball shot coordinates:
 *   x: 0..50 feet across court width (25 = basket centerline)
 *   y: 0..47 feet from baseline/rim toward half-court
 * Full court SVG viewBox: 0 0 940 500 (10px = 1ft, 94ft x 50ft regulation)
 *   Left basket  (Away shoots): (52.5, 250)
 *   Right basket (Home shoots): (887.5, 250)
 */

window.CourtRenderer = (function () {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeId(raw) {
    return String(raw || 'c').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function shotToSvg(play) {
    if (play.coordX === null || play.coordX === undefined || play.coordY === null || play.coordY === undefined) {
      return null;
    }
    const cx = Math.max(1, Math.min(49, Number(play.coordX)));
    const cy = Math.max(0, Math.min(44, Number(play.coordY)));

    if (play.teamSide === 'home') {
      return {
        x: Math.max(470, Math.min(922, 887.5 - cy * 10)),
        y: Math.max(16, Math.min(484, cx * 10))
      };
    }
    return {
      x: Math.max(18, Math.min(470, 52.5 + cy * 10)),
      y: Math.max(16, Math.min(484, (50 - cx) * 10))
    };
  }

  function renderHeroCourt(container, game, periodBucket, highlightedPlayId = null) {
    if (!container || !game) return;

    const uid = safeId(game.id);
    const home = game.home || {};
    const away = game.away || {};
    const homeColor = home.color || '#1d4ed8';
    const homeAlt = home.alternateColor || '#f8fafc';
    const awayColor = away.color || '#b91c1c';
    const homeName = (home.location || home.shortDisplayName || home.abbreviation || 'HOME').toUpperCase();
    const awayName = (away.location || away.shortDisplayName || away.abbreviation || 'AWAY').toUpperCase();
    const isLive = game.status?.state === 'in';

    // Warm maple hardwood planks with subtle staggered sheen
    let planks = '';
    for (let i = 0; i < 20; i++) {
      const fill = i % 2 === 0 ? '#cc9e66' : '#c09058';
      planks += `<rect x="0" y="${i * 25}" width="940" height="25" fill="${fill}" />`;
    }

    // Free-throw lane hash blocks along both painted keys
    let laneHashes = '';
    const leftXs = [70, 102, 134, 160];
    for (const lx of leftXs) {
      laneHashes += `<line x1="${lx}" y1="183" x2="${lx}" y2="190" stroke="#ffffff" stroke-width="2.4" />`;
      laneHashes += `<line x1="${lx}" y1="310" x2="${lx}" y2="317" stroke="#ffffff" stroke-width="2.4" />`;
      const rx = 940 - lx;
      laneHashes += `<line x1="${rx}" y1="183" x2="${rx}" y2="190" stroke="#ffffff" stroke-width="2.4" />`;
      laneHashes += `<line x1="${rx}" y1="310" x2="${rx}" y2="317" stroke="#ffffff" stroke-width="2.4" />`;
    }

    // Extract shooting plays with valid coordinates
    const allPlays = periodBucket?.plays || [];
    const shots = allPlays.filter(p => p.shootingPlay && p.coordX !== null && p.coordY !== null);
    const visibleShots = shots.slice(-65);

    let shotsSvg = '';
    let focusedCallout = '';

    visibleShots.forEach((p, idx) => {
      const pt = shotToSvg(p);
      if (!pt) return;
      const isLatest = idx === visibleShots.length - 1;
      const isFocused = highlightedPlayId ? p.id === highlightedPlayId : isLatest;
      const color = p.teamSide === 'home' ? homeColor : awayColor;
      const opacity = isFocused ? 1 : 0.74;

      if (p.scoringPlay) {
        const r = isFocused ? 9.5 : 6.2;
        shotsSvg += `
          <g opacity="${opacity}">
            ${isFocused ? `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="16" fill="#f5c518" fill-opacity="0.2" stroke="#f5c518" stroke-width="2.6" />` : ''}
            <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r}" fill="${esc(color)}" stroke="#ffffff" stroke-width="${isFocused ? 2.4 : 1.6}" />
            ${p.scoreValue === 3 ? `<text x="${pt.x.toFixed(1)}" y="${(pt.y + 3.5).toFixed(1)}" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="10" font-weight="800">3</text>` : ''}
          </g>
        `;
      } else {
        const sz = isFocused ? 6.5 : 4.2;
        shotsSvg += `
          <g opacity="${isFocused ? 0.96 : 0.54}" stroke="${esc(color)}" stroke-width="${isFocused ? 2.8 : 2}" stroke-linecap="round">
            ${isFocused ? `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="13" fill="none" stroke="#ef4444" stroke-width="1.8" stroke-dasharray="3 2" />` : ''}
            <line x1="${(pt.x - sz).toFixed(1)}" y1="${(pt.y - sz).toFixed(1)}" x2="${(pt.x + sz).toFixed(1)}" y2="${(pt.y + sz).toFixed(1)}" />
            <line x1="${(pt.x + sz).toFixed(1)}" y1="${(pt.y - sz).toFixed(1)}" x2="${(pt.x - sz).toFixed(1)}" y2="${(pt.y + sz).toFixed(1)}" />
          </g>
        `;
      }

      if (isFocused) {
        const label = `${p.teamSide === 'home' ? home.abbreviation : away.abbreviation} · ${p.scoringPlay ? ('+' + (p.scoreValue || 2) + ' PT') : 'MISS'} · ${p.clock}`;
        const pillW = Math.max(126, label.length * 7.8 + 24);
        const px = Math.max(pillW / 2 + 12, Math.min(928 - pillW / 2, pt.x));
        const py = pt.y > 74 ? pt.y - 36 : pt.y + 24;
        focusedCallout = `
          <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
            <rect x="${(-pillW / 2).toFixed(1)}" y="0" width="${pillW}" height="26" rx="6"
                  fill="rgba(9,13,18,0.94)" stroke="${p.scoringPlay ? '#f5c518' : esc(color)}" stroke-width="1.8" />
            <text x="0" y="17" text-anchor="middle" fill="#f8fafc"
                  font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="700" letter-spacing="0.6">
              ${esc(label)}
            </text>
          </g>
        `;
      }
    });

    // Bold Center Court Logo & Double Ring
    const centerLogo = home.logo
      ? `
        <circle cx="470" cy="250" r="68" fill="${esc(homeColor)}" fill-opacity="0.22" stroke="#ffffff" stroke-width="2.8" />
        <circle cx="470" cy="250" r="61" fill="none" stroke="${esc(homeAlt)}" stroke-opacity="0.55" stroke-width="1.8" />
        <image href="${esc(home.logo)}" x="406" y="186" width="128" height="128" opacity="0.66"
               preserveAspectRatio="xMidYMid meet" filter="url(#ctShadow-${uid})" />
      `
      : `<circle cx="470" cy="250" r="64" fill="${esc(homeColor)}" fill-opacity="0.2" stroke="#fff" stroke-width="2.6" />`;

    // Subtle Team Logo Watermarks on both painted lanes
    const keyLogos = `
      ${away.logo ? `<image href="${esc(away.logo)}" x="86" y="218" width="64" height="64" opacity="0.28" preserveAspectRatio="xMidYMid meet" />` : ''}
      ${home.logo ? `<image href="${esc(home.logo)}" x="790" y="218" width="64" height="64" opacity="0.28" preserveAspectRatio="xMidYMid meet" />` : ''}
    `;

    // Conference / League court marks
    const confMark = (game.sport === 'nba' ? 'NBA' : (home.conference || (game.sport === 'ncaaw' ? 'NCAAW' : 'NCAAM'))).toUpperCase();
    const courtStencils = `
      <g opacity="0.26" font-family="Barlow Condensed, sans-serif" font-weight="800" letter-spacing="4">
        <text x="308" y="34" text-anchor="middle" fill="#1e293b" font-size="18">${esc(confMark)}</text>
        <text x="632" y="34" text-anchor="middle" fill="#1e293b" font-size="18">${esc(confMark)}</text>
        <text x="308" y="482" text-anchor="middle" fill="#1e293b" font-size="18">${esc(confMark)}</text>
        <text x="632" y="482" text-anchor="middle" fill="#1e293b" font-size="18">${esc(confMark)}</text>
      </g>
    `;

    // Broadcast Pregame / Final Matchup Card when no shot chart plays exist yet
    let matchupOverlay = '';
    if (!isLive && !visibleShots.length) {
      const isFinal = game.status?.state === 'post';
      const statusBadge = isFinal
        ? `FINAL · ${away.abbreviation} ${away.score} — ${home.abbreviation} ${home.score}`
        : (game.status?.detail || game.status?.shortDetail || 'UPCOMING TIPOFF');
      const awayTitle = `${away.rank ? `#${away.rank} ` : ''}${away.shortDisplayName || away.abbreviation}`;
      const homeTitle = `${home.rank ? `#${home.rank} ` : ''}${home.shortDisplayName || home.abbreviation}`;
      const venueLine = game.venue?.name || (game.conferences || []).join(' vs ') || '';

      matchupOverlay = `
        <g transform="translate(470, 250)">
          <rect x="-220" y="-82" width="440" height="164" rx="14"
                fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.22)" stroke-width="1.6" />
          <path d="M -220 -68 A 14 14 0 0 1 -206 -82 L 0 -82 L 0 -76 L -220 -76 Z" fill="${esc(awayColor)}" />
          <path d="M 0 -82 L 206 -82 A 14 14 0 0 1 220 -68 L 220 -76 L 0 -76 Z" fill="${esc(homeColor)}" />

          <rect x="-116" y="-68" width="232" height="22" rx="11" fill="rgba(255,255,255,0.08)" />
          <text x="0" y="-53" text-anchor="middle" fill="${isFinal ? '#f5c518' : '#38bdf8'}"
                font-family="Barlow Condensed, sans-serif" font-size="13" font-weight="800" letter-spacing="1.2">
            ${esc(statusBadge.toUpperCase())}
          </text>

          <circle cx="-112" cy="-2" r="36" fill="${esc(awayColor)}" fill-opacity="0.28" stroke="${esc(awayColor)}" stroke-width="2.4" />
          ${away.logo
            ? `<image href="${esc(away.logo)}" x="-140" y="-30" width="56" height="56" preserveAspectRatio="xMidYMid meet" filter="url(#ctShadow-${uid})" />`
            : `<text x="-112" y="6" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800">${esc(away.abbreviation)}</text>`}
          <text x="-112" y="49" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">${esc(awayTitle.toUpperCase())}</text>
          <text x="-112" y="64" text-anchor="middle" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc([away.record, away.conference].filter(Boolean).join(' · '))}</text>

          <circle cx="0" cy="-2" r="21" fill="rgba(15,23,42,0.92)" stroke="rgba(255,255,255,0.22)" stroke-width="1.4" />
          <text x="0" y="5" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800">${isFinal ? `${away.score}-${home.score}` : 'VS'}</text>

          <circle cx="112" cy="-2" r="36" fill="${esc(homeColor)}" fill-opacity="0.28" stroke="${esc(homeColor)}" stroke-width="2.4" />
          ${home.logo
            ? `<image href="${esc(home.logo)}" x="84" y="-30" width="56" height="56" preserveAspectRatio="xMidYMid meet" filter="url(#ctShadow-${uid})" />`
            : `<text x="112" y="6" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="22" font-weight="800">${esc(home.abbreviation)}</text>`}
          <text x="112" y="49" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">${esc(homeTitle.toUpperCase())}</text>
          <text x="112" y="64" text-anchor="middle" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc([home.record, home.conference].filter(Boolean).join(' · '))}</text>

          ${venueLine ? `<text x="0" y="77" text-anchor="middle" fill="rgba(203,213,225,0.72)" font-family="Inter, sans-serif" font-size="10">${esc(venueLine.slice(0, 56))}</text>` : ''}
        </g>
      `;
    }

    const legend = `
      <g transform="translate(14, 466)">
        <rect x="0" y="0" width="246" height="24" rx="5" fill="rgba(9,13,18,0.82)" stroke="rgba(255,255,255,0.14)" stroke-width="1" />
        <circle cx="14" cy="12" r="4.8" fill="${esc(awayColor)}" stroke="#fff" stroke-width="1.2" />
        <text x="24" y="16" fill="#f1f5f9" font-family="JetBrains Mono, monospace" font-size="10">${esc(away.abbreviation)} (Left)</text>
        <circle cx="114" cy="12" r="4.8" fill="${esc(homeColor)}" stroke="#fff" stroke-width="1.2" />
        <text x="124" y="16" fill="#f1f5f9" font-family="JetBrains Mono, monospace" font-size="10">${esc(home.abbreviation)} (Right)</text>
        <text x="210" y="16" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="9.5">× Miss</text>
      </g>
    `;

    const svg = `
      <svg viewBox="0 0 940 500" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} basketball court">
        <defs>
          <radialGradient id="courtGloss-${uid}" cx="50%" cy="46%" r="62%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18" />
            <stop offset="65%" stop-color="#ffffff" stop-opacity="0.02" />
            <stop offset="100%" stop-color="#000000" stop-opacity="0.26" />
          </radialGradient>
          <pattern id="woodGrain-${uid}" width="90" height="25" patternUnits="userSpaceOnUse">
            <line x1="0" y1="25" x2="90" y2="25" stroke="rgba(82,48,16,0.14)" stroke-width="1" />
            <line x1="45" y1="0" x2="45" y2="25" stroke="rgba(82,48,16,0.08)" stroke-width="1" />
          </pattern>
          <linearGradient id="awayKeyGrad-${uid}" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="${esc(awayColor)}" stop-opacity="0.88" />
            <stop offset="100%" stop-color="${esc(awayColor)}" stop-opacity="0.68" />
          </linearGradient>
          <linearGradient id="homeKeyGrad-${uid}" x1="1" y1="0" x2="0" y2="0">
            <stop offset="0%" stop-color="${esc(homeColor)}" stop-opacity="0.88" />
            <stop offset="100%" stop-color="${esc(homeColor)}" stop-opacity="0.68" />
          </linearGradient>
          <filter id="ctShadow-${uid}" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.8" flood-color="#000000" flood-opacity="0.48" />
          </filter>
        </defs>

        <!-- Maple Hardwood + Plank Grain -->
        ${planks}
        <rect x="0" y="0" width="940" height="500" fill="url(#woodGrain-${uid})" />
        <rect x="0" y="0" width="940" height="500" fill="url(#courtGloss-${uid})" />

        <!-- Team-Branded Baseline Apron Trim -->
        <rect x="0" y="0" width="12" height="500" fill="${esc(awayColor)}" opacity="0.85" />
        <rect x="928" y="0" width="12" height="500" fill="${esc(homeColor)}" opacity="0.85" />

        ${courtStencils}

        <!-- Painted Lanes / Keys -->
        <rect x="0" y="190" width="190" height="120" fill="url(#awayKeyGrad-${uid})" stroke="#fff" stroke-width="2.6" />
        <rect x="750" y="190" width="190" height="120" fill="url(#homeKeyGrad-${uid})" stroke="#fff" stroke-width="2.6" />
        ${keyLogos}
        ${laneHashes}

        <!-- Free Throw Circles (solid outside, dashed inside key) -->
        <path d="M 190 190 A 60 60 0 0 1 190 310" fill="none" stroke="#fff" stroke-width="2.4" />
        <path d="M 190 190 A 60 60 0 0 0 190 310" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="2" stroke-dasharray="6 6" />
        <path d="M 750 190 A 60 60 0 0 0 750 310" fill="none" stroke="#fff" stroke-width="2.4" />
        <path d="M 750 190 A 60 60 0 0 1 750 310" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="2" stroke-dasharray="6 6" />

        <!-- 3-Point Arcs (Left & Right) -->
        <path d="M 0 36 L 94 36 A 222 222 0 0 1 94 464 L 0 464" fill="none" stroke="#fff" stroke-width="2.6" />
        <path d="M 940 36 L 846 36 A 222 222 0 0 0 846 464 L 940 464" fill="none" stroke="#fff" stroke-width="2.6" />

        <!-- Restricted Area Arcs -->
        <path d="M 52.5 210 A 40 40 0 0 1 52.5 290" fill="none" stroke="#fff" stroke-width="2" />
        <path d="M 887.5 210 A 40 40 0 0 0 887.5 290" fill="none" stroke="#fff" stroke-width="2" />

        <!-- Midcourt Line & Hero Center Circle -->
        <line x1="470" y1="0" x2="470" y2="500" stroke="#fff" stroke-width="3" />
        ${centerLogo}

        <!-- Baseline Team Wordmarks -->
        <text x="24" y="250" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 24 250)"
              fill="rgba(255,255,255,0.72)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800" letter-spacing="3.5">
          ${esc(awayName.slice(0, 14))}
        </text>
        <text x="916" y="250" text-anchor="middle" dominant-baseline="central" transform="rotate(90 916 250)"
              fill="rgba(255,255,255,0.72)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800" letter-spacing="3.5">
          ${esc(homeName.slice(0, 14))}
        </text>

        <!-- Detailed Glass Backboards, Supports & Breakaway Rims -->
        <line x1="34" y1="250" x2="42" y2="250" stroke="#94a3b8" stroke-width="4" />
        <line x1="42" y1="218" x2="42" y2="282" stroke="#f8fafc" stroke-width="4.5" stroke-linecap="round" />
        <circle cx="53" cy="250" r="8.5" fill="rgba(255,255,255,0.14)" stroke="#f97316" stroke-width="3.2" />
        <line x1="906" y1="250" x2="898" y2="250" stroke="#94a3b8" stroke-width="4" />
        <line x1="898" y1="218" x2="898" y2="282" stroke="#f8fafc" stroke-width="4.5" stroke-linecap="round" />
        <circle cx="887" cy="250" r="8.5" fill="rgba(255,255,255,0.14)" stroke="#f97316" stroke-width="3.2" />

        <!-- Outer Boundary -->
        <rect x="2" y="2" width="936" height="496" fill="none" stroke="#fff" stroke-width="4" />

        <!-- Live Shot Chart or Broadcast Matchup Crest -->
        ${shotsSvg}
        ${focusedCallout}
        ${matchupOverlay}
        ${legend}
      </svg>
    `;

    container.innerHTML = svg;
  }

  function renderMiniCourtHtml(game) {
    const home = game.home || {};
    const away = game.away || {};
    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';
    const isLive = game.status?.state === 'in';
    const centerText = isLive
      ? (game.status?.shortDetail || 'LIVE')
      : (game.status?.state === 'post' ? 'FINAL' : (game.status?.shortDetail || 'TIPOFF'));

    return `
      <svg viewBox="0 0 600 140" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="600" height="140" fill="#c2935c" />
        <rect x="0" y="38" width="105" height="64" fill="${esc(awayColor)}" fill-opacity="0.82" stroke="#fff" stroke-width="1.5" />
        <rect x="495" y="38" width="105" height="64" fill="${esc(homeColor)}" fill-opacity="0.82" stroke="#fff" stroke-width="1.5" />
        ${away.logo ? `<image href="${esc(away.logo)}" x="34" y="54" width="32" height="32" opacity="0.72" preserveAspectRatio="xMidYMid meet" />` : ''}
        ${home.logo ? `<image href="${esc(home.logo)}" x="534" y="54" width="32" height="32" opacity="0.72" preserveAspectRatio="xMidYMid meet" />` : ''}
        <path d="M 0 12 L 42 12 A 64 64 0 0 1 42 128 L 0 128" fill="none" stroke="rgba(255,255,255,0.82)" stroke-width="1.5" />
        <path d="M 600 12 L 558 12 A 64 64 0 0 0 558 128 L 600 128" fill="none" stroke="rgba(255,255,255,0.82)" stroke-width="1.5" />
        <line x1="300" y1="0" x2="300" y2="140" stroke="rgba(255,255,255,0.88)" stroke-width="1.6" />
        <circle cx="300" cy="70" r="28" fill="${esc(homeColor)}" fill-opacity="0.2" stroke="rgba(255,255,255,0.8)" stroke-width="1.5" />
        ${home.logo ? `<image href="${esc(home.logo)}" x="278" y="48" width="44" height="44" opacity="0.45" preserveAspectRatio="xMidYMid meet" />` : ''}
        <rect x="1" y="1" width="598" height="138" fill="none" stroke="rgba(255,255,255,0.78)" stroke-width="2" />
        <rect x="215" y="52" width="170" height="36" rx="6" fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.18)" stroke-width="1" />
        <text x="300" y="75" text-anchor="middle" fill="${isLive ? '#4ade80' : '#f1f5f9'}"
              font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="700" letter-spacing="1.2">
          ${esc(centerText)}
        </text>
      </svg>
    `;
  }

  return {
    renderHeroCourt,
    renderMiniCourtHtml
  };
})();
