/**
 * FieldCast SVG MLB Baseball Diamond & Field Renderer
 * Hero viewBox: 0 0 960 540
 * Shows mowed outfield grass, warning track, team-colored outfield wall with distance markers,
 * clay infield dirt, chalk baselines, illuminated 1st/2nd/3rd bases, B-S-O count bug,
 * Pitcher vs Batter matchup cards, and animated play trajectories (HR, 2B, 1B, K, BB).
 */

window.DiamondRenderer = (function () {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

    // Coordinates of bases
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
          <path d="M 480 455 Q 615 110 770 46" fill="none" stroke="#f5c518" stroke-width="4.2" stroke-dasharray="10 6" stroke-linecap="round" />
          <circle cx="770" cy="46" r="8" fill="#f5c518" stroke="#fff" stroke-width="2" />
          <g transform="translate(705, 86)">
            <rect x="-52" y="-13" width="104" height="24" rx="5" fill="rgba(9,13,18,0.92)" stroke="#f5c518" stroke-width="1.8" />
            <text x="0" y="3" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed, sans-serif" font-size="15" font-weight="800" letter-spacing="1">HOME RUN</text>
          </g>
        `;
      } else if (kind === 'double' || kind === 'triple') {
        playArcSvg = `
          <path d="M 480 455 Q 370 260 288 142" fill="none" stroke="#38bdf8" stroke-width="3.6" stroke-dasharray="8 5" stroke-linecap="round" />
          <circle cx="288" cy="142" r="6.5" fill="#38bdf8" stroke="#fff" stroke-width="2" />
          <g transform="translate(288, 114)">
            <rect x="-42" y="-12" width="84" height="22" rx="4" fill="rgba(9,13,18,0.9)" stroke="#38bdf8" stroke-width="1.5" />
            <text x="0" y="3" text-anchor="middle" fill="#38bdf8" font-family="Barlow Condensed, sans-serif" font-size="14" font-weight="800">${kind === 'triple' ? 'TRIPLE' : 'DOUBLE'}</text>
          </g>
        `;
      } else if (kind === 'single') {
        playArcSvg = `
          <line x1="480" y1="455" x2="640" y2="215" stroke="#4ade80" stroke-width="3.2" stroke-linecap="round" />
          <circle cx="640" cy="215" r="5.5" fill="#4ade80" stroke="#fff" stroke-width="1.8" />
        `;
      } else if (kind === 'strikeout') {
        playArcSvg = `
          <g transform="translate(480, 412)">
            <rect x="-22" y="-16" width="44" height="26" rx="5" fill="rgba(9,13,18,0.92)" stroke="#ef4444" stroke-width="1.8" />
            <text x="0" y="3" text-anchor="middle" fill="#ef4444" font-family="Barlow Condensed, sans-serif" font-size="18" font-weight="800">K</text>
          </g>
        `;
      }
    }

    const baseSquare = (pt, occupied, label) => `
      <g transform="translate(${pt.x}, ${pt.y})">
        ${occupied ? `<rect x="-15" y="-15" width="30" height="30" transform="rotate(45)" fill="rgba(245,197,24,0.28)" />` : ''}
        <rect x="-10" y="-10" width="20" height="20" transform="rotate(45)"
              fill="${occupied ? '#f5c518' : '#f8fafc'}"
              stroke="${occupied ? '#ffffff' : 'rgba(15,23,42,0.55)'}" stroke-width="${occupied ? 2.4 : 1.5}" />
        <text x="0" y="${label === '2B' ? -22 : 28}" text-anchor="middle" fill="${occupied ? '#f5c518' : 'rgba(255,255,255,0.55)'}"
              font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${label}</text>
      </g>
    `;

    // Live Count Bug (Bottom-Left)
    const countBug = isLive ? `
      <g transform="translate(26, 396)">
        <rect x="0" y="0" width="176" height="114" rx="8" fill="rgba(9,13,18,0.90)" stroke="rgba(255,255,255,0.16)" stroke-width="1.2" />
        <text x="14" y="23" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" letter-spacing="1">${esc(game.status?.shortDetail || 'INNING').toUpperCase()}</text>

        <text x="14" y="48" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">B</text>
        <g transform="translate(40, 44)">${renderPips(balls, 4, '#22c55e')}</g>

        <text x="14" y="72" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">S</text>
        <g transform="translate(40, 68)">${renderPips(strikes, 3, '#ef4444')}</g>

        <text x="14" y="96" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">O</text>
        <g transform="translate(40, 92)">${renderPips(outs, 3, '#f5c518')}</g>
      </g>
    ` : '';

    // Pitcher vs Batter Card (Bottom-Right)
    let matchupCard = '';
    if (isLive && (sit?.pitcher || sit?.batter)) {
      matchupCard = `
        <g transform="translate(708, 396)">
          <rect x="0" y="0" width="226" height="114" rx="8" fill="rgba(9,13,18,0.90)" stroke="rgba(255,255,255,0.16)" stroke-width="1.2" />
          <text x="14" y="22" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" letter-spacing="1">ON THE MOUND</text>
          <text x="14" y="42" fill="#f8fafc" font-family="Inter, sans-serif" font-size="13" font-weight="700">${esc(sit.pitcher?.name || '—')}</text>
          <text x="14" y="57" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(sit.pitcher?.summary || '')}</text>

          <line x1="14" y1="67" x2="212" y2="67" stroke="rgba(255,255,255,0.1)" stroke-width="1" />

          <text x="14" y="83" fill="#f5c518" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" letter-spacing="1">AT BAT</text>
          <text x="14" y="101" fill="#f8fafc" font-family="Inter, sans-serif" font-size="13" font-weight="700">${esc(sit.batter?.name || '—')}</text>
          <text x="128" y="101" fill="#94a3b8" font-family="JetBrains Mono, monospace" font-size="10">${esc(sit.batter?.summary || '')}</text>
        </g>
      `;
    }

    const centerLogo = home.logo
      ? `<image href="${esc(home.logo)}" x="444" y="106" width="72" height="72" opacity="0.22" preserveAspectRatio="xMidYMid meet" />`
      : '';

    const svg = `
      <svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg" role="img"
           aria-label="${esc(away.abbreviation)} at ${esc(home.abbreviation)} baseball diamond">
        <defs>
          <clipPath id="fieldFanClip">
            <path d="M 480 492 L 72 84 A 520 520 0 0 1 888 84 Z" />
          </clipPath>
          <pattern id="mowStripes" width="48" height="48" patternUnits="userSpaceOnUse">
            <rect x="0" y="0" width="24" height="48" fill="#1b6135" />
            <rect x="24" y="0" width="24" height="48" fill="#17542d" />
          </pattern>
        </defs>

        <!-- Stadium Apron Backdrop -->
        <rect x="0" y="0" width="960" height="540" fill="#0d1812" />

        <!-- Outfield Wall Outer Rim (Home Team Color) -->
        <path d="M 480 502 L 58 76 A 536 536 0 0 1 902 76 Z" fill="${esc(homeColor)}" fill-opacity="0.85" />

        <!-- Warning Track Dirt -->
        <path d="M 480 492 L 72 84 A 520 520 0 0 1 888 84 Z" fill="#8b5a34" />

        <!-- Mowed Outfield Grass -->
        <path d="M 480 486 L 94 100 A 492 492 0 0 1 866 100 Z" fill="url(#mowStripes)" />

        <!-- Outfield Distance Markers -->
        <text x="122" y="128" fill="rgba(255,255,255,0.65)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="700">330</text>
        <text x="480" y="54" text-anchor="middle" fill="rgba(255,255,255,0.72)" font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="700">400</text>
        <text x="822" y="128" fill="rgba(255,255,255,0.65)" font-family="Barlow Condensed, sans-serif" font-size="16" font-weight="700">330</text>

        ${centerLogo}

        <!-- Clay Infield Dirt Arc -->
        <path d="M 480 478 L 312 310 A 196 196 0 0 1 648 310 Z" fill="#a87042" />
        <circle cx="480" cy="458" r="32" fill="#a87042" />

        <!-- Inner Infield Grass Diamond -->
        <polygon points="480,256 574,350 480,444 386,350" fill="#1c6537" />

        <!-- Foul Chalk Lines -->
        <line x1="480" y1="458" x2="86" y2="64" stroke="rgba(255,255,255,0.82)" stroke-width="2.6" />
        <line x1="480" y1="458" x2="874" y2="64" stroke="rgba(255,255,255,0.82)" stroke-width="2.6" />

        <!-- Basepaths -->
        <polygon points="480,228 595,343 480,458 365,343" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="2" />

        <!-- Pitcher's Mound & Rubber -->
        <circle cx="${moundPt.x}" cy="${moundPt.y}" r="22" fill="#a87042" stroke="rgba(255,255,255,0.25)" stroke-width="1.5" />
        <rect x="${moundPt.x - 9}" y="${moundPt.y - 2.5}" width="18" height="5" rx="1" fill="#ffffff" />

        <!-- Home Plate -->
        <polygon points="472,452 488,452 488,460 480,468 472,460" fill="#ffffff" />

        <!-- Illuminated 1st, 2nd, 3rd Bases -->
        ${baseSquare(firstPt, on1, '1B')}
        ${baseSquare(secondPt, on2, '2B')}
        ${baseSquare(thirdPt, on3, '3B')}

        <!-- Active Play Trajectory -->
        ${playArcSvg}

        <!-- Live Count & Matchup HUD -->
        ${countBug}
        ${matchupCard}

        <!-- Border -->
        <rect x="2" y="2" width="956" height="536" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2" />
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

    const statusTxt = isLive
      ? `${game.status?.shortDetail || 'LIVE'} · ${sit?.balls ?? 0}-${sit?.strikes ?? 0}`
      : (game.status?.state === 'post' ? 'FINAL' : (game.status?.shortDetail || 'SCHEDULED'));

    return `
      <svg viewBox="0 0 600 140" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="600" height="140" fill="#133d23" />
        <path d="M 300 132 L 155 10 A 210 210 0 0 1 445 10 Z" fill="#1a5931" stroke="${esc(homeColor)}" stroke-width="4" />
        <polygon points="300,34 352,82 300,126 248,82" fill="#9c663b" fill-opacity="0.85" />
        <polygon points="300,48 338,82 300,114 262,82" fill="#1c6336" />

        <!-- Mini Bases -->
        <rect x="344" y="75" width="14" height="14" transform="rotate(45 351 82)" fill="${on1 ? '#f5c518' : '#e2e8f0'}" />
        <rect x="293" y="28" width="14" height="14" transform="rotate(45 300 35)" fill="${on2 ? '#f5c518' : '#e2e8f0'}" />
        <rect x="242" y="75" width="14" height="14" transform="rotate(45 249 82)" fill="${on3 ? '#f5c518' : '#e2e8f0'}" />

        <!-- Status & Outs Pill -->
        <rect x="14" y="14" width="150" height="32" rx="5" fill="rgba(9,13,18,0.84)" />
        <text x="26" y="35" fill="${isLive ? '#4ade80' : '#e2e8f0'}" font-family="Barlow Condensed, sans-serif" font-size="17" font-weight="700">${esc(statusTxt)}</text>

        ${isLive ? `
          <g transform="translate(500, 30)">
            <rect x="-12" y="-14" width="96" height="28" rx="5" fill="rgba(9,13,18,0.84)" />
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
