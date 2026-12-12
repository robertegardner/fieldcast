/**
 * FieldCast Broadcast SVG MLB Baseball Diamond & Ballpark Renderer
 * Hero viewBox: 0 0 960 540
 * Shows mowed outfield grass with stadium floodlights, clay warning track,
 * team-colored padded outfield wall with yellow HR line & outfield team logos,
 * clay infield dirt, chalk baselines, illuminated bases, B-S-O count bug,
 * Pitcher vs Batter matchup cards, and glowing play trajectories.
 */

window.DiamondRenderer = (function () {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeId(raw) {
    return String(raw || 'd').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function renderPips(count, max, activeColor) {
    let out = '';
    for (let i = 0; i < max; i++) {
      const fill = i < count ? activeColor : 'rgba(255,255,255,0.18)';
      out += `<circle cx="${i * 15}" cy="0" r="4.8" fill="${fill}" />`;
    }
    return out;
  }

  function renderHeroDiamond(container, game, inningBucket, highlightedPlayId = null) {
    if (!container || !game) return;

    const uid = safeId(game.id);
    const home = game.home || {};
    const away = game.away || {};
    const sit = game.situation || null;
    const homeColor = home.color || '#1d4ed8';
    const awayColor = away.color || '#b91c1c';
    const isLive = game.status?.state === 'in';

    const on1 = Boolean(sit?.onFirst);
    const on2 = Boolean(sit?.onSecond);
    const on3 = Boolean(sit?.onThird);
    const balls = Number(sit?.balls ?? 0);
    const strikes = Number(sit?.strikes ?? 0);
    const outs = Number(sit?.outs ?? 0);

    const homePt = { x: 480, y: 458 };
    const firstPt = { x: 595, y: 343 };
    const secondPt = { x: 480, y: 228 };
    const thirdPt = { x: 365, y: 343 };
    const moundPt = { x: 480, y: 343 };

    // Determine active play to visualize trajectory
    const plays = inningBucket?.plays || [];
    const focusPlay = highlightedPlayId
      ? plays.find(p => p.id === highlightedPlayId)
      : plays[plays.length - 1];

    let playArcSvg = '';
    if (focusPlay) {
      const kind = focusPlay.playKind;
      if (kind === 'home_run') {
        playArcSvg = `
          <path d="M 480 455 Q 615 110 770 46" fill="none" stroke="#f5c518" stroke-width="4.4" stroke-dasharray="10 6" stroke-linecap="round" filter="url(#dmGlow-${uid})" />
          <circle cx="770" cy="46" r="14" fill="#f5c518" fill-opacity="0.28" />
          <circle cx="770" cy="46" r="7.5" fill="#f5c518" stroke="#fff" stroke-width="2" />
          <g transform="translate(705, 88)">
            <rect x="-56" y="-14" width="112" height="26" rx="6" fill="rgba(9,13,18,0.94)" stroke="#f5c518" stroke-width="2" />
            <text x="0" y="4" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800" letter-spacing="1.2">★ HOME RUN ★</text>
          </g>
        `;
      } else if (kind === 'double' || kind === 'triple') {
        playArcSvg = `
          <path d="M 480 455 Q 370 260 288 142" fill="none" stroke="#38bdf8" stroke-width="3.8" stroke-dasharray="8 5" stroke-linecap="round" filter="url(#dmGlow-${uid})" />
          <circle cx="288" cy="142" r="7" fill="#38bdf8" stroke="#fff" stroke-width="2" />
          <g transform="translate(288, 114)">
            <rect x="-44" y="-13" width="88" height="24" rx="5" fill="rgba(9,13,18,0.92)" stroke="#38bdf8" stroke-width="1.6" />
            <text x="0" y="3" text-anchor="middle" fill="#38bdf8" font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800">${kind === 'triple' ? 'TRIPLE' : 'DOUBLE'}</text>
          </g>
        `;
      } else if (kind === 'single') {
        playArcSvg = `
          <line x1="480" y1="455" x2="640" y2="215" stroke="#4ade80" stroke-width="3.4" stroke-linecap="round" filter="url(#dmGlow-${uid})" />
          <circle cx="640" cy="215" r="6" fill="#4ade80" stroke="#fff" stroke-width="1.8" />
        `;
      } else if (kind === 'strikeout') {
        playArcSvg = `
          <g transform="translate(480, 412)">
            <rect x="-24" y="-16" width="48" height="28" rx="6" fill="rgba(9,13,18,0.94)" stroke="#ef4444" stroke-width="2" />
            <text x="0" y="4" text-anchor="middle" fill="#ef4444" font-family="Barlow Condensed, sans-serif" font-size="19" font-weight="800">K</text>
          </g>
        `;
      }
    }

    const baseSquare = (pt, occupied, label) => `
      <g transform="translate(${pt.x}, ${pt.y})">
        ${occupied ? `<rect x="-18" y="-18" width="36" height="36" transform="rotate(45)" fill="rgba(245,197,24,0.28)" />` : ''}
        <rect x="-10.5" y="-10.5" width="21" height="21" transform="rotate(45)"
              fill="${occupied ? '#f5c518' : '#f8fafc'}"
              stroke="${occupied ? '#ffffff' : 'rgba(15,23,42,0.55)'}" stroke-width="${occupied ? 2.5 : 1.5}" />
        <text x="0" y="${label === '2B' ? -24 : 30}" text-anchor="middle" fill="${occupied ? '#f5c518' : 'rgba(255,255,255,0.62)'}"
              font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">${label}</text>
      </g>
    `;

    // Live Count Bug (Bottom-Left)
    const countBug = isLive ? `
      <g transform="translate(24, 394)">
        <rect x="0" y="0" width="182" height="118" rx="10" fill="rgba(9,13,18,0.92)" stroke="rgba(255,255,255,0.18)" stroke-width="1.4" />
        <text x="14" y="24" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" letter-spacing="1">${esc(game.status?.shortDetail || 'INNING').toUpperCase()}</text>
        <text x="14" y="50" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">B</text>
        <g transform="translate(42, 46)">${renderPips(balls, 4, '#22c55e')}</g>
        <text x="14" y="75" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">S</text>
        <g transform="translate(42, 71)">${renderPips(strikes, 3, '#ef4444')}</g>
        <text x="14" y="100" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">O</text>
        <g transform="translate(42, 96)">${renderPips(outs, 3, '#f5c518')}</g>
      </g>
    ` : '';

    // Pitcher vs Batter Card (Bottom-Right)
    let matchupCard = '';
    if (isLive && (sit?.pitcher || sit?.batter)) {
      matchupCard = `
        <g transform="translate(702, 394)">
          <rect x="0" y="0" width="234" height="118" rx="10" fill="rgba(9,13,18,0.92)" stroke="rgba(255,255,255,0.18)" stroke-width="1.4" />
          <text x="14" y="22" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" letter-spacing="1">ON THE MOUND</text>
          <text x="14" y="42" fill="#f8fafc" font-family="Inter, sans-serif" font-size="13" font-weight="700">${esc(sit.pitcher?.name || '—')}</text>
          <text x="14" y="57" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(sit.pitcher?.summary || '')}</text>
          <line x1="14" y1="68" x2="220" y2="68" stroke="rgba(255,255,255,0.12)" stroke-width="1" />
          <text x="14" y="85" fill="#f5c518" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" letter-spacing="1">AT BAT</text>
          <text x="14" y="103" fill="#f8fafc" font-family="Inter, sans-serif" font-size="13" font-weight="700">${esc(sit.batter?.name || '—')}</text>
          <text x="134" y="103" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(sit.batter?.summary || '')}</text>
        </g>
      `;
    }

    // Centerfield Hero Logo + Dugout / On-Deck Team Medallions
    const fieldLogos = `
      ${home.logo ? `
        <g>
          <circle cx="480" cy="134" r="48" fill="${esc(homeColor)}" fill-opacity="0.24" stroke="rgba(255,255,255,0.34)" stroke-width="1.8" />
          <image href="${esc(home.logo)}" x="438" y="92" width="84" height="84" opacity="0.62" preserveAspectRatio="xMidYMid meet" filter="url(#dmShadow-${uid})" />
        </g>
      ` : ''}
      ${away.logo ? `
        <g opacity="0.82">
          <circle cx="294" cy="434" r="22" fill="${esc(awayColor)}" fill-opacity="0.32" stroke="rgba(255,255,255,0.32)" stroke-width="1.4" />
          <image href="${esc(away.logo)}" x="278" y="418" width="32" height="32" preserveAspectRatio="xMidYMid meet" />
        </g>
      ` : ''}
      ${home.logo ? `
        <g opacity="0.82">
          <circle cx="666" cy="434" r="22" fill="${esc(homeColor)}" fill-opacity="0.32" stroke="rgba(255,255,255,0.32)" stroke-width="1.4" />
          <image href="${esc(home.logo)}" x="650" y="418" width="32" height="32" preserveAspectRatio="xMidYMid meet" />
        </g>
      ` : ''}
    `;

    // Broadcast Pregame / Final Matchup Card (when not live & no plays)
    let matchupOverlay = '';
    if (!isLive && !focusPlay) {
      const isFinal = game.status?.state === 'post';
      const statusBadge = isFinal
        ? `FINAL · ${away.abbreviation} ${away.score} — ${home.abbreviation} ${home.score}`
        : (game.status?.detail || game.status?.shortDetail || 'FIRST PITCH');
      const venueLine = game.venue?.name || '';
      matchupOverlay = `
        <g transform="translate(480, 274)">
          <rect x="-215" y="-78" width="430" height="156" rx="14"
                fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5" />
          <path d="M -215 -64 A 14 14 0 0 1 -201 -78 L 0 -78 L 0 -72 L -215 -72 Z" fill="${esc(awayColor)}" />
          <path d="M 0 -78 L 201 -78 A 14 14 0 0 1 215 -64 L 215 -72 L 0 -72 Z" fill="${esc(homeColor)}" />

          <rect x="-115" y="-64" width="230" height="22" rx="11" fill="rgba(255,255,255,0.08)" />
          <text x="0" y="-49" text-anchor="middle" fill="${isFinal ? '#f5c518' : '#38bdf8'}"
                font-family="Barlow Condensed, sans-serif" font-size="13" font-weight="800" letter-spacing="1.2">
            ${esc(statusBadge.toUpperCase())}
          </text>

          <circle cx="-108" cy="-2" r="35" fill="${esc(awayColor)}" fill-opacity="0.28" stroke="${esc(awayColor)}" stroke-width="2.4" />
          ${away.logo ? `<image href="${esc(away.logo)}" x="-136" y="-30" width="56" height="56" preserveAspectRatio="xMidYMid meet" filter="url(#dmShadow-${uid})" />` : ''}
          <text x="-108" y="48" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">${esc((away.shortDisplayName || away.abbreviation).toUpperCase())}</text>
          <text x="-108" y="62" text-anchor="middle" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(away.record || '')}</text>

          <circle cx="0" cy="-2" r="20" fill="rgba(15,23,42,0.92)" stroke="rgba(255,255,255,0.22)" stroke-width="1.4" />
          <text x="0" y="5" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800">${isFinal ? `${away.score}-${home.score}` : 'VS'}</text>

          <circle cx="108" cy="-2" r="35" fill="${esc(homeColor)}" fill-opacity="0.28" stroke="${esc(homeColor)}" stroke-width="2.4" />
          ${home.logo ? `<image href="${esc(home.logo)}" x="80" y="-30" width="56" height="56" preserveAspectRatio="xMidYMid meet" filter="url(#dmShadow-${uid})" />` : ''}
          <text x="108" y="48" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">${esc((home.shortDisplayName || home.abbreviation).toUpperCase())}</text>
          <text x="108" y="62" text-anchor="middle" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(home.record || '')}</text>

          ${venueLine ? `<text x="0" y="73" text-anchor="middle" fill="rgba(203,213,225,0.72)" font-family="Inter, sans-serif" font-size="10">${esc(venueLine.slice(0, 56))}</text>` : ''}
        </g>
      `;
    }

    const svg = `
      <svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} baseball diamond">
        <defs>
          <pattern id="mowStripes-${uid}" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
            <rect x="0" y="0" width="22" height="44" fill="#1b6537" />
            <rect x="22" y="0" width="22" height="44" fill="#15542d" />
          </pattern>
          <radialGradient id="clayGrad-${uid}" cx="50%" cy="55%" r="55%">
            <stop offset="0%" stop-color="#bd804d" />
            <stop offset="100%" stop-color="#8f5b31" />
          </radialGradient>
          <radialGradient id="ballparkFlood-${uid}" cx="50%" cy="42%" r="60%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.12" />
            <stop offset="70%" stop-color="#ffffff" stop-opacity="0.01" />
            <stop offset="100%" stop-color="#000000" stop-opacity="0.28" />
          </radialGradient>
          <filter id="dmShadow-${uid}" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.52" />
          </filter>
          <filter id="dmGlow-${uid}" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <!-- Night Ballpark Apron Backdrop -->
        <rect x="0" y="0" width="960" height="540" fill="#09130e" />

        <!-- Padded Outfield Wall Outer Rim (Home Team Color) + Yellow Home Run Line -->
        <path d="M 480 504 L 54 74 A 540 540 0 0 1 906 74 Z" fill="${esc(homeColor)}" fill-opacity="0.92" />
        <path d="M 62 80 A 532 532 0 0 1 898 80" fill="none" stroke="#facc15" stroke-width="3.2" opacity="0.88" />

        <!-- Warning Track Dirt -->
        <path d="M 480 492 L 72 84 A 520 520 0 0 1 888 84 Z" fill="#82512c" />

        <!-- Mowed Outfield Grass -->
        <path d="M 480 486 L 94 100 A 492 492 0 0 1 866 100 Z" fill="url(#mowStripes-${uid})" />

        <!-- Outfield Distance Markers -->
        <text x="120" y="128" fill="rgba(255,255,255,0.75)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">330</text>
        <text x="270" y="68" fill="rgba(255,255,255,0.62)" font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="700">375</text>
        <text x="480" y="52" text-anchor="middle" fill="#fde68a" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800">400</text>
        <text x="678" y="68" fill="rgba(255,255,255,0.62)" font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="700">375</text>
        <text x="822" y="128" fill="rgba(255,255,255,0.75)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="800">330</text>

        <!-- Ballpark Logos (Centerfield + On-Deck Circles) -->
        ${fieldLogos}

        <!-- Clay Infield Dirt Arc -->
        <path d="M 480 478 L 310 308 A 198 198 0 0 1 650 308 Z" fill="url(#clayGrad-${uid})" />
        <circle cx="480" cy="458" r="34" fill="url(#clayGrad-${uid})" />

        <!-- Inner Infield Grass Diamond -->
        <polygon points="480,254 576,350 480,446 384,350" fill="#1c6939" />

        <!-- Foul Chalk Lines & Batter's Boxes -->
        <line x1="480" y1="458" x2="84" y2="62" stroke="rgba(255,255,255,0.86)" stroke-width="2.6" />
        <line x1="480" y1="458" x2="876" y2="62" stroke="rgba(255,255,255,0.86)" stroke-width="2.6" />
        <rect x="454" y="446" width="12" height="22" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" />
        <rect x="494" y="446" width="12" height="22" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" />

        <!-- Basepaths -->
        <polygon points="480,228 595,343 480,458 365,343" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="2" />

        <!-- Pitcher's Mound & Rubber -->
        <circle cx="${moundPt.x}" cy="${moundPt.y}" r="23" fill="url(#clayGrad-${uid})" stroke="rgba(255,255,255,0.3)" stroke-width="1.5" />
        <rect x="${moundPt.x - 9}" y="${moundPt.y - 2.5}" width="18" height="5" rx="1" fill="#ffffff" />

        <!-- Home Plate -->
        <polygon points="472,452 488,452 488,460 480,468 472,460" fill="#ffffff" />

        <!-- Illuminated 1st, 2nd, 3rd Bases -->
        ${baseSquare(firstPt, on1, '1B')}
        ${baseSquare(secondPt, on2, '2B')}
        ${baseSquare(thirdPt, on3, '3B')}

        <!-- Stadium Floodlight Sheen -->
        <rect x="0" y="0" width="960" height="540" fill="url(#ballparkFlood-${uid})" pointer-events="none" />

        <!-- Active Play Trajectory -->
        ${playArcSvg}

        <!-- Live Count & Matchup HUD (or Broadcast Pregame/Final Crest) -->
        ${countBug}
        ${matchupCard}
        ${matchupOverlay}

        <!-- Border -->
        <rect x="2" y="2" width="956" height="536" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="2" />
      </svg>
    `;

    container.innerHTML = svg;
  }

  function renderMiniDiamondHtml(game) {
    const sit = game.situation || null;
    const isLive = game.status?.state === 'in';
    const on1 = Boolean(sit?.onFirst);
    const on2 = Boolean(sit?.onSecond);
    const on3 = Boolean(sit?.onThird);
    const outs = Number(sit?.outs ?? 0);
    const homeColor = game.home?.color || '#1d4ed8';
    const homeLogo = game.home?.logo || '';

    const statusTxt = isLive
      ? `${game.status?.shortDetail || 'LIVE'} · ${sit?.balls ?? 0}-${sit?.strikes ?? 0}`
      : (game.status?.state === 'post' ? 'FINAL' : (game.status?.shortDetail || 'SCHEDULED'));

    return `
      <svg viewBox="0 0 600 140" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="600" height="140" fill="#0d2618" />
        <path d="M 300 132 L 155 10 A 210 210 0 0 1 445 10 Z" fill="#1a5e34" stroke="${esc(homeColor)}" stroke-width="4.5" />
        ${homeLogo ? `<image href="${esc(homeLogo)}" x="278" y="14" width="44" height="44" opacity="0.34" preserveAspectRatio="xMidYMid meet" />` : ''}
        <polygon points="300,34 352,82 300,126 248,82" fill="#9c663b" fill-opacity="0.88" />
        <polygon points="300,48 338,82 300,114 262,82" fill="#1c6537" />

        <!-- Mini Bases -->
        <rect x="344" y="75" width="14" height="14" transform="rotate(45 351 82)" fill="${on1 ? '#f5c518' : '#e2e8f0'}" />
        <rect x="293" y="28" width="14" height="14" transform="rotate(45 300 35)" fill="${on2 ? '#f5c518' : '#e2e8f0'}" />
        <rect x="242" y="75" width="14" height="14" transform="rotate(45 249 82)" fill="${on3 ? '#f5c518' : '#e2e8f0'}" />

        <!-- Status & Outs Pill -->
        <rect x="14" y="14" width="156" height="32" rx="6" fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.16)" stroke-width="1" />
        <text x="26" y="35" fill="${isLive ? '#4ade80' : '#f1f5f9'}" font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="700">${esc(statusTxt)}</text>

        ${isLive ? `
          <g transform="translate(500, 30)">
            <rect x="-12" y="-14" width="96" height="28" rx="6" fill="rgba(9,13,18,0.88)" stroke="rgba(255,255,255,0.16)" stroke-width="1" />
            <text x="0" y="4" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">OUT</text>
            <circle cx="36" cy="0" r="4.5" fill="${outs >= 1 ? '#f5c518' : 'rgba(255,255,255,0.2)'}" />
            <circle cx="51" cy="0" r="4.5" fill="${outs >= 2 ? '#f5c518' : 'rgba(255,255,255,0.2)'}" />
            <circle cx="66" cy="0" r="4.5" fill="${outs >= 3 ? '#f5c518' : 'rgba(255,255,255,0.2)'}" />
          </g>
        ` : ''}

        <rect x="1" y="1" width="598" height="138" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="2" />
      </svg>
    `;
  }

  return {
    renderHeroDiamond,
    renderMiniDiamondHtml
  };
})();
