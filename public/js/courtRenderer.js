/**
 * FieldCast SVG Basketball Hardwood Court & Shot Chart Renderer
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

  function shotToSvg(play) {
    if (play.coordX === null || play.coordX === undefined || play.coordY === null || play.coordY === undefined) {
      return null;
    }
    const cx = Math.max(1, Math.min(49, Number(play.coordX)));
    const cy = Math.max(0, Math.min(44, Number(play.coordY)));

    if (play.teamSide === 'home') {
      // Home shoots toward RIGHT hoop (887.5, 250)
      return {
        x: Math.max(470, Math.min(922, 887.5 - cy * 10)),
        y: Math.max(16, Math.min(484, cx * 10))
      };
    }
    // Away shoots toward LEFT hoop (52.5, 250)
    return {
      x: Math.max(18, Math.min(470, 52.5 + cy * 10)),
      y: Math.max(16, Math.min(484, (50 - cx) * 10))
    };
  }

  function renderHeroCourt(container, game, periodBucket, highlightedPlayId = null) {
    if (!container || !game) return;

    const home = game.home || {};
    const away = game.away || {};
    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';
    const homeName = (home.shortDisplayName || home.abbreviation || 'HOME').toUpperCase();
    const awayName = (away.shortDisplayName || away.abbreviation || 'AWAY').toUpperCase();

    // Subtle hardwood plank strips
    let planks = '';
    for (let i = 0; i < 20; i++) {
      const fill = i % 2 === 0 ? '#c69963' : '#be905a';
      planks += `<rect x="0" y="${i * 25}" width="940" height="25" fill="${fill}" />`;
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
      const opacity = isFocused ? 1 : 0.72;

      if (p.scoringPlay) {
        const r = isFocused ? 9.5 : 6;
        shotsSvg += `
          <g opacity="${opacity}">
            ${isFocused ? `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="15" fill="none" stroke="#f5c518" stroke-width="2.6" />` : ''}
            <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r}" fill="${esc(color)}" stroke="#ffffff" stroke-width="${isFocused ? 2.4 : 1.6}" />
            ${p.scoreValue === 3 ? `<text x="${pt.x.toFixed(1)}" y="${(pt.y + 3.5).toFixed(1)}" text-anchor="middle" fill="#fff" font-family="Barlow Condensed, sans-serif" font-size="10" font-weight="800">3</text>` : ''}
          </g>
        `;
      } else {
        const sz = isFocused ? 6.5 : 4.2;
        shotsSvg += `
          <g opacity="${isFocused ? 0.95 : 0.52}" stroke="${esc(color)}" stroke-width="${isFocused ? 2.8 : 2}" stroke-linecap="round">
            ${isFocused ? `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="12" fill="none" stroke="#ef4444" stroke-width="1.8" stroke-dasharray="3 2" />` : ''}
            <line x1="${(pt.x - sz).toFixed(1)}" y1="${(pt.y - sz).toFixed(1)}" x2="${(pt.x + sz).toFixed(1)}" y2="${(pt.y + sz).toFixed(1)}" />
            <line x1="${(pt.x + sz).toFixed(1)}" y1="${(pt.y - sz).toFixed(1)}" x2="${(pt.x - sz).toFixed(1)}" y2="${(pt.y + sz).toFixed(1)}" />
          </g>
        `;
      }

      if (isFocused) {
        const label = `${p.teamSide === 'home' ? home.abbreviation : away.abbreviation} · ${p.scoringPlay ? ('+' + (p.scoreValue || 2) + ' PT') : 'MISS'} · ${p.clock}`;
        const pillW = Math.max(122, label.length * 7.8 + 20);
        const px = Math.max(pillW / 2 + 12, Math.min(928 - pillW / 2, pt.x));
        const py = pt.y > 74 ? pt.y - 36 : pt.y + 24;
        focusedCallout = `
          <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
            <rect x="${(-pillW / 2).toFixed(1)}" y="0" width="${pillW}" height="24" rx="5"
                  fill="rgba(9,13,18,0.92)" stroke="${p.scoringPlay ? '#f5c518' : esc(color)}" stroke-width="1.8" />
            <text x="0" y="16" text-anchor="middle" fill="#f8fafc"
                  font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="700" letter-spacing="0.6">
              ${esc(label)}
            </text>
          </g>
        `;
      }
    });

    const centerLogo = home.logo
      ? `<image href="${esc(home.logo)}" x="415" y="195" width="110" height="110" opacity="0.28" preserveAspectRatio="xMidYMid meet" />`
      : '';

    const legend = `
      <g transform="translate(14, 468)">
        <rect x="0" y="0" width="236" height="22" rx="4" fill="rgba(9,13,18,0.78)" />
        <circle cx="14" cy="11" r="4.5" fill="${esc(awayColor)}" stroke="#fff" stroke-width="1.2" />
        <text x="24" y="15" fill="#f1f5f9" font-family="JetBrains Mono, monospace" font-size="10">${esc(away.abbreviation)} (Left)</text>
        <circle cx="112" cy="11" r="4.5" fill="${esc(homeColor)}" stroke="#fff" stroke-width="1.2" />
        <text x="122" y="15" fill="#f1f5f9" font-family="JetBrains Mono, monospace" font-size="10">${esc(home.abbreviation)} (Right)</text>
        <text x="206" y="15" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="9">× Miss</text>
      </g>
    `;

    const svg = `
      <svg viewBox="0 0 940 500" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} basketball court">
        <defs>
          <radialGradient id="courtGloss" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.12" />
            <stop offset="100%" stop-color="#000000" stop-opacity="0.20" />
          </radialGradient>
        </defs>

        <!-- Maple Hardwood -->
        ${planks}
        <rect x="0" y="0" width="940" height="500" fill="url(#courtGloss)" />

        <!-- Painted Lanes / Keys -->
        <rect x="0" y="190" width="190" height="120" fill="${esc(awayColor)}" fill-opacity="0.72" stroke="#fff" stroke-width="2.5" />
        <rect x="750" y="190" width="190" height="120" fill="${esc(homeColor)}" fill-opacity="0.72" stroke="#fff" stroke-width="2.5" />

        <!-- Free Throw Circles -->
        <circle cx="190" cy="250" r="60" fill="none" stroke="#fff" stroke-width="2.2" />
        <circle cx="750" cy="250" r="60" fill="none" stroke="#fff" stroke-width="2.2" />

        <!-- 3-Point Arcs (Left & Right) -->
        <path d="M 0 36 L 94 36 A 222 222 0 0 1 94 464 L 0 464" fill="none" stroke="#fff" stroke-width="2.5" />
        <path d="M 940 36 L 846 36 A 222 222 0 0 0 846 464 L 940 464" fill="none" stroke="#fff" stroke-width="2.5" />

        <!-- Restricted Area Arcs -->
        <path d="M 52.5 210 A 40 40 0 0 1 52.5 290" fill="none" stroke="#fff" stroke-width="2" />
        <path d="M 887.5 210 A 40 40 0 0 0 887.5 290" fill="none" stroke="#fff" stroke-width="2" />

        <!-- Midcourt Line & Center Circle -->
        <line x1="470" y1="0" x2="470" y2="500" stroke="#fff" stroke-width="2.8" />
        <circle cx="470" cy="250" r="62" fill="${esc(homeColor)}" fill-opacity="0.14" stroke="#fff" stroke-width="2.5" />
        ${centerLogo}

        <!-- Baseline Team Wordmarks -->
        <text x="18" y="250" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 18 250)"
              fill="rgba(255,255,255,0.45)" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800" letter-spacing="4">
          ${esc(awayName)}
        </text>
        <text x="922" y="250" text-anchor="middle" dominant-baseline="central" transform="rotate(90 922 250)"
              fill="rgba(255,255,255,0.45)" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800" letter-spacing="4">
          ${esc(homeName)}
        </text>

        <!-- Backboards & Rims -->
        <line x1="40" y1="220" x2="40" y2="280" stroke="#f8fafc" stroke-width="4" />
        <circle cx="52.5" cy="250" r="8.5" fill="none" stroke="#f97316" stroke-width="3" />
        <line x1="900" y1="220" x2="900" y2="280" stroke="#f8fafc" stroke-width="4" />
        <circle cx="887.5" cy="250" r="8.5" fill="none" stroke="#f97316" stroke-width="3" />

        <!-- Outer Boundary -->
        <rect x="2" y="2" width="936" height="496" fill="none" stroke="#fff" stroke-width="4" />

        <!-- Live Shot Chart -->
        ${shotsSvg}
        ${focusedCallout}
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
        <rect x="0" y="0" width="600" height="140" fill="#b88b58" />
        <rect x="0" y="38" width="105" height="64" fill="${esc(awayColor)}" fill-opacity="0.78" stroke="#fff" stroke-width="1.5" />
        <rect x="495" y="38" width="105" height="64" fill="${esc(homeColor)}" fill-opacity="0.78" stroke="#fff" stroke-width="1.5" />
        <path d="M 0 12 L 42 12 A 64 64 0 0 1 42 128 L 0 128" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="1.5" />
        <path d="M 600 12 L 558 12 A 64 64 0 0 0 558 128 L 600 128" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="1.5" />
        <line x1="300" y1="0" x2="300" y2="140" stroke="rgba(255,255,255,0.85)" stroke-width="1.6" />
        <circle cx="300" cy="70" r="24" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.8)" stroke-width="1.5" />
        <rect x="1" y="1" width="598" height="138" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2" />
        <rect x="215" y="52" width="170" height="36" rx="5" fill="rgba(9,13,18,0.86)" />
        <text x="300" y="75" text-anchor="middle" fill="${isLive ? '#4ade80' : '#e2e8f0'}"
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
