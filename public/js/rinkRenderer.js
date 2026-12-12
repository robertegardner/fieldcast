/**
 * FieldCast Broadcast SVG Hockey Rink & Shot Chart Renderer (NHL)
 * Renders a 200x85ft regulation NHL ice sheet with rounded boards, blue lines,
 * goal creases, faceoff circles, center-ice team watermark, and real shot/goal coordinates.
 */
window.RinkRenderer = (function () {
  'use strict';

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Map NHL coordinates (x: -100..100, y: -42.5..42.5) to SVG rink (x: 40..960, y: 30..430)
  function mapX(x) {
    const clamped = Math.max(-99, Math.min(99, Number(x) || 0));
    return 40 + ((clamped + 100) / 200) * 920;
  }

  function mapY(y) {
    const clamped = Math.max(-41.5, Math.min(41.5, Number(y) || 0));
    return 30 + ((42.5 - clamped) / 85) * 400;
  }

  function renderHeroRink(container, game, activeDrive, highlightedPlayId) {
    if (!container || !game) return;
    const away = game.away || {};
    const home = game.home || {};
    const awayColor = away.color || '#38bdf8';
    const homeColor = home.color || '#f5c518';
    const shots = Array.isArray(game.shots) ? game.shots : [];
    const state = game.status?.state || 'pre';

    const shotMarkers = shots.map((s, idx) => {
      if (s.x == null || s.y == null) return '';
      const cx = mapX(s.x);
      const cy = mapY(s.y);
      const isHome = String(s.teamId) === String(home.id);
      const fill = isHome ? homeColor : awayColor;
      const isLatest = idx === shots.length - 1 || (highlightedPlayId && String(s.id) === String(highlightedPlayId));
      if (s.scoringPlay) {
        return `
          <g class="rink-shot goal">
            ${isLatest ? `<circle cx="${cx}" cy="${cy}" r="16" fill="none" stroke="#f5c518" stroke-width="2.5" opacity="0.85" />` : ''}
            <circle cx="${cx}" cy="${cy}" r="9" fill="#f5c518" stroke="#0f172a" stroke-width="2.2" />
            <circle cx="${cx}" cy="${cy}" r="4.2" fill="${fill}" />
            <title>${esc(s.text)}</title>
          </g>
        `;
      }
      return `
        <g class="rink-shot">
          ${isLatest ? `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="#38bdf8" stroke-width="2" opacity="0.85" />` : ''}
          <circle cx="${cx}" cy="${cy}" r="5.5" fill="${fill}" stroke="#0f172a" stroke-width="1.5" opacity="0.88" />
          <title>${esc(s.text)}</title>
        </g>
      `;
    }).join('');

    const matchupBanner = state !== 'in' ? `
      <g>
        <rect x="275" y="168" width="450" height="124" rx="16" fill="rgba(7,11,20,0.88)" stroke="rgba(56,189,248,0.55)" stroke-width="2" />
        <text x="500" y="205" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed,sans-serif" font-size="22" font-weight="800" letter-spacing="1.2">${esc(game.status?.detail || 'NHL')}</text>
        <text x="500" y="242" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed,sans-serif" font-size="34" font-weight="800">${esc(away.abbreviation || 'AWY')} ${away.score ?? 0}  —  ${home.score ?? 0} ${esc(home.abbreviation || 'HOM')}</text>
        <text x="500" y="272" text-anchor="middle" fill="#94a3b8" font-family="Inter,sans-serif" font-size="14" font-weight="600">${esc(game.venue || 'NHL Arena')}</text>
      </g>
    ` : '';

    container.innerHTML = `
      <svg viewBox="0 0 1000 460" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="NHL Ice Rink">
        <defs>
          <linearGradient id="iceGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#e8f4fc" />
            <stop offset="50%" stop-color="#f5fbff" />
            <stop offset="100%" stop-color="#dceef9" />
          </linearGradient>
          <clipPath id="rinkClip">
            <rect x="40" y="30" width="920" height="400" rx="96" ry="96" />
          </clipPath>
        </defs>

        <!-- Arena surround -->
        <rect x="0" y="0" width="1000" height="460" fill="#070d1a" rx="14" />

        <!-- Ice sheet -->
        <g clip-path="url(#rinkClip)">
          <rect x="40" y="30" width="920" height="400" fill="url(#iceGrad)" />

          <!-- Subtle team zone end tints -->
          <rect x="40" y="30" width="52" height="400" fill="${awayColor}" opacity="0.14" />
          <rect x="908" y="30" width="52" height="400" fill="${homeColor}" opacity="0.14" />

          <!-- Goal lines (red) -->
          <line x1="92" y1="30" x2="92" y2="430" stroke="#dc2626" stroke-width="3" opacity="0.85" />
          <line x1="908" y1="30" x2="908" y2="430" stroke="#dc2626" stroke-width="3" opacity="0.85" />

          <!-- Blue zone lines -->
          <line x1="358" y1="30" x2="358" y2="430" stroke="#2563eb" stroke-width="8" opacity="0.82" />
          <line x1="642" y1="30" x2="642" y2="430" stroke="#2563eb" stroke-width="8" opacity="0.82" />

          <!-- Center red line (dashed broadcast style) -->
          <line x1="500" y1="30" x2="500" y2="430" stroke="#dc2626" stroke-width="8" stroke-dasharray="18 10" opacity="0.85" />

          <!-- Center faceoff circle & home team watermark -->
          <circle cx="500" cy="230" r="64" fill="none" stroke="#2563eb" stroke-width="3" opacity="0.75" />
          ${home.logo ? `<image href="${esc(home.logo)}" x="454" y="184" width="92" height="92" opacity="0.22" />` : ''}
          <circle cx="500" cy="230" r="6" fill="#2563eb" />

          <!-- 4 End-zone faceoff circles -->
          <circle cx="200" cy="128" r="56" fill="none" stroke="#dc2626" stroke-width="2.4" opacity="0.75" />
          <circle cx="200" cy="128" r="5" fill="#dc2626" />
          <circle cx="200" cy="332" r="56" fill="none" stroke="#dc2626" stroke-width="2.4" opacity="0.75" />
          <circle cx="200" cy="332" r="5" fill="#dc2626" />

          <circle cx="800" cy="128" r="56" fill="none" stroke="#dc2626" stroke-width="2.4" opacity="0.75" />
          <circle cx="800" cy="128" r="5" fill="#dc2626" />
          <circle cx="800" cy="332" r="56" fill="none" stroke="#dc2626" stroke-width="2.4" opacity="0.75" />
          <circle cx="800" cy="332" r="5" fill="#dc2626" />

          <!-- 4 Neutral-zone faceoff dots -->
          <circle cx="408" cy="128" r="4.5" fill="#dc2626" />
          <circle cx="408" cy="332" r="4.5" fill="#dc2626" />
          <circle cx="592" cy="128" r="4.5" fill="#dc2626" />
          <circle cx="592" cy="332" r="4.5" fill="#dc2626" />

          <!-- Goal creases -->
          <path d="M92,198 A32,32 0 0,1 92,262 Z" fill="rgba(56,189,248,0.35)" stroke="#dc2626" stroke-width="2.5" />
          <path d="M908,198 A32,32 0 0,0 908,262 Z" fill="rgba(56,189,248,0.35)" stroke="#dc2626" stroke-width="2.5" />

          <!-- Goals / Nets -->
          <rect x="74" y="210" width="18" height="40" rx="4" fill="rgba(15,23,42,0.22)" stroke="#dc2626" stroke-width="2.5" />
          <rect x="908" y="210" width="18" height="40" rx="4" fill="rgba(15,23,42,0.22)" stroke="#dc2626" stroke-width="2.5" />

          <!-- Shots & Goals overlay -->
          ${shotMarkers}
        </g>

        <!-- Rink outer boards -->
        <rect x="40" y="30" width="920" height="400" rx="96" ry="96" fill="none" stroke="#1e293b" stroke-width="7" />
        <rect x="40" y="30" width="920" height="400" rx="96" ry="96" fill="none" stroke="#f5c518" stroke-width="2" opacity="0.6" />

        <!-- Bottom Legend -->
        <g font-family="Inter,sans-serif" font-size="12" font-weight="600" fill="#cbd5e1">
          <circle cx="62" cy="447" r="5" fill="${awayColor}" />
          <text x="72" y="451">${esc(away.abbreviation || 'AWY')} SOG: ${away.shotsOnGoal ?? 0}</text>
          <circle cx="215" cy="447" r="5" fill="${homeColor}" />
          <text x="225" y="451">${esc(home.abbreviation || 'HOM')} SOG: ${home.shotsOnGoal ?? 0}</text>
          <circle cx="385" cy="447" r="5.5" fill="#f5c518" />
          <text x="396" y="451">Goal</text>
        </g>

        ${matchupBanner}
      </svg>
    `;
  }

  function renderMiniRinkHtml(game) {
    const away = game?.away || {};
    const home = game?.home || {};
    const shots = Array.isArray(game?.shots) ? game.shots.slice(-16) : [];
    const dots = shots.map(s => {
      if (s.x == null || s.y == null) return '';
      const cx = 10 + ((Math.max(-99, Math.min(99, Number(s.x))) + 100) / 200) * 240;
      const cy = 8 + ((42.5 - Math.max(-41.5, Math.min(41.5, Number(s.y)))) / 85) * 94;
      const fill = s.scoringPlay ? '#f5c518' : (String(s.teamId) === String(home.id) ? (home.color || '#f5c518') : (away.color || '#38bdf8'));
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${s.scoringPlay ? 3.8 : 2.3}" fill="${fill}" stroke="#0f172a" stroke-width="0.8" />`;
    }).join('');

    return `
      <svg viewBox="0 0 260 110" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
        <rect x="6" y="6" width="248" height="98" rx="26" ry="26" fill="#e6f3fb" stroke="#334155" stroke-width="2.5" />
        <line x1="22" y1="6" x2="22" y2="104" stroke="#dc2626" stroke-width="1.2" opacity="0.8" />
        <line x1="238" y1="6" x2="238" y2="104" stroke="#dc2626" stroke-width="1.2" opacity="0.8" />
        <line x1="92" y1="6" x2="92" y2="104" stroke="#2563eb" stroke-width="2.5" opacity="0.8" />
        <line x1="168" y1="6" x2="168" y2="104" stroke="#2563eb" stroke-width="2.5" opacity="0.8" />
        <line x1="130" y1="6" x2="130" y2="104" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3" opacity="0.8" />
        <circle cx="130" cy="55" r="16" fill="none" stroke="#2563eb" stroke-width="1.2" opacity="0.7" />
        ${dots}
      </svg>
    `;
  }

  return {
    renderHeroRink,
    renderMiniRinkHtml
  };
})();
