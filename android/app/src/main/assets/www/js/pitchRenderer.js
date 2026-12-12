/**
 * FieldCast Broadcast SVG Soccer Pitch & Match Timeline Renderer (MLS & Premier League)
 * Renders a mowed-stripe broadcast stadium pitch with penalty boxes, center crest watermark,
 * live possession dominance bar, and a 0'-90' match event timeline (goals, yellow/red cards).
 */
window.PitchRenderer = (function () {
  'use strict';

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseMinute(minStr) {
    const m = String(minStr || '').match(/(\d+)/);
    return m ? Math.max(0, Math.min(95, parseInt(m[1], 10))) : 0;
  }

  function renderHeroPitch(container, game) {
    if (!container || !game) return;
    const away = game.away || {};
    const home = game.home || {};
    const awayColor = away.color || '#38bdf8';
    const homeColor = home.color || '#f5c518';
    const awayPoss = Math.max(10, Math.min(90, Number(away.possessionPct ?? 50)));
    const homePoss = 100 - awayPoss;
    const state = game.status?.state || 'pre';
    const events = Array.isArray(game.keyEvents) ? game.keyEvents : [];

    // Plot goals & cards on the 0'-90' match timeline bar (x: 80..920, y: 422)
    const timelineMarkers = events.slice(-14).map((ev, idx) => {
      const min = parseMinute(ev.minute);
      const x = 80 + (min / 95) * 840;
      const isHome = String(ev.teamId) === String(home.id);
      const y = isHome ? 406 : 438;
      if (ev.scoringPlay) {
        return `
          <g>
            <circle cx="${x.toFixed(1)}" cy="${y}" r="8" fill="#f8fafc" stroke="${isHome ? homeColor : awayColor}" stroke-width="2.5" />
            <text x="${x.toFixed(1)}" y="${y + 3.5}" text-anchor="middle" font-size="9" font-weight="800" fill="#0f172a">G</text>
            <title>${esc(ev.text)}</title>
          </g>
        `;
      }
      if (ev.yellowCard || ev.redCard) {
        return `
          <g>
            <rect x="${(x - 4.5).toFixed(1)}" y="${y - 6}" width="9" height="12" rx="1.5" fill="${ev.redCard ? '#ef4444' : '#facc15'}" stroke="#0f172a" stroke-width="1.2" />
            <title>${esc(ev.text)}</title>
          </g>
        `;
      }
      return '';
    }).join('');

    // Plot goal scorers inside pitch summary cards
    const awayGoals = events.filter(e => e.scoringPlay && String(e.teamId) === String(away.id)).slice(-4);
    const homeGoals = events.filter(e => e.scoringPlay && String(e.teamId) === String(home.id)).slice(-4);

    const awayScorerList = awayGoals.map((g, i) => `
      <text x="112" y="${126 + i * 24}" fill="#f8fafc" font-family="Inter,sans-serif" font-size="14" font-weight="700">⚽ ${esc(g.player || 'Goal')} (${esc(g.minute)})</text>
    `).join('');

    const homeScorerList = homeGoals.map((g, i) => `
      <text x="888" y="${126 + i * 24}" text-anchor="end" fill="#f8fafc" font-family="Inter,sans-serif" font-size="14" font-weight="700">${esc(g.player || 'Goal')} (${esc(g.minute)}) ⚽</text>
    `).join('');

    const matchupBanner = state !== 'in' ? `
      <g>
        <rect x="275" y="150" width="450" height="124" rx="16" fill="rgba(7,11,20,0.88)" stroke="rgba(56,189,248,0.55)" stroke-width="2" />
        <text x="500" y="186" text-anchor="middle" fill="#f5c518" font-family="Barlow Condensed,sans-serif" font-size="22" font-weight="800" letter-spacing="1.2">${esc(game.status?.detail || (game.sport === 'epl' ? 'PREMIER LEAGUE' : 'MLS'))}</text>
        <text x="500" y="224" text-anchor="middle" fill="#f8fafc" font-family="Barlow Condensed,sans-serif" font-size="34" font-weight="800">${esc(away.abbreviation || 'AWY')} ${away.score ?? 0}  —  ${home.score ?? 0} ${esc(home.abbreviation || 'HOM')}</text>
        <text x="500" y="254" text-anchor="middle" fill="#94a3b8" font-family="Inter,sans-serif" font-size="14" font-weight="600">${esc(game.venue || 'Stadium')}</text>
      </g>
    ` : '';

    // Mowed grass stripes
    let stripes = '';
    for (let i = 0; i < 12; i++) {
      const sx = 44 + i * (912 / 12);
      stripes += `<rect x="${sx.toFixed(1)}" y="24" width="${(912 / 12).toFixed(1)}" height="356" fill="${i % 2 === 0 ? '#166534' : '#15803d'}" />`;
    }

    container.innerHTML = `
      <svg viewBox="0 0 1000 460" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Soccer Pitch">
        <rect x="0" y="0" width="1000" height="460" fill="#070d1a" rx="14" />

        <!-- Mowed pitch turf -->
        <g>
          ${stripes}
          <!-- Outer touchlines -->
          <rect x="44" y="24" width="912" height="356" fill="none" stroke="rgba(255,255,255,0.88)" stroke-width="3" />

          <!-- Halfway line & center circle -->
          <line x1="500" y1="24" x2="500" y2="380" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <circle cx="500" cy="202" r="58" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          ${home.logo ? `<image href="${esc(home.logo)}" x="460" y="162" width="80" height="80" opacity="0.22" />` : ''}
          <circle cx="500" cy="202" r="4" fill="#ffffff" />

          <!-- Left Penalty Box & 6-yard box -->
          <rect x="44" y="96" width="132" height="212" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <rect x="44" y="148" width="46" height="108" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <circle cx="132" cy="202" r="3.5" fill="#ffffff" />
          <path d="M176,162 A50,50 0 0,1 176,242" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <!-- Left Goal -->
          <rect x="28" y="172" width="16" height="60" fill="rgba(255,255,255,0.14)" stroke="#ffffff" stroke-width="2.2" />

          <!-- Right Penalty Box & 6-yard box -->
          <rect x="824" y="96" width="132" height="212" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <rect x="910" y="148" width="46" height="108" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <circle cx="868" cy="202" r="3.5" fill="#ffffff" />
          <path d="M824,162 A50,50 0 0,0 824,242" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.5" />
          <!-- Right Goal -->
          <rect x="956" y="172" width="16" height="60" fill="rgba(255,255,255,0.14)" stroke="#ffffff" stroke-width="2.2" />

          <!-- Team side badges & formations -->
          <rect x="64" y="38" width="210" height="36" rx="8" fill="rgba(7,11,20,0.72)" stroke="${awayColor}" stroke-width="1.8" />
          <text x="78" y="61" fill="#f8fafc" font-family="Barlow Condensed,sans-serif" font-size="20" font-weight="800">${esc(away.abbreviation || 'AWY')}${away.formation ? ' · ' + esc(away.formation) : ''}</text>
          <text x="262" y="61" text-anchor="end" fill="#cbd5e1" font-family="JetBrains Mono,monospace" font-size="13" font-weight="700">${awayPoss}% POSS</text>

          <rect x="726" y="38" width="210" height="36" rx="8" fill="rgba(7,11,20,0.72)" stroke="${homeColor}" stroke-width="1.8" />
          <text x="740" y="61" fill="#cbd5e1" font-family="JetBrains Mono,monospace" font-size="13" font-weight="700">${homePoss}% POSS</text>
          <text x="922" y="61" text-anchor="end" fill="#f8fafc" font-family="Barlow Condensed,sans-serif" font-size="20" font-weight="800">${esc(home.abbreviation || 'HOM')}${home.formation ? ' · ' + esc(home.formation) : ''}</text>

          <!-- Goal Scorers -->
          ${awayScorerList}
          ${homeScorerList}

          <!-- Possession Dominance Bar along bottom of pitch -->
          <rect x="80" y="352" width="840" height="12" rx="6" fill="rgba(7,11,20,0.65)" />
          <rect x="80" y="352" width="${(840 * awayPoss / 100).toFixed(1)}" height="12" rx="6" fill="${awayColor}" />
          <rect x="${(80 + 840 * awayPoss / 100).toFixed(1)}" y="352" width="${(840 * homePoss / 100).toFixed(1)}" height="12" rx="6" fill="${homeColor}" />
        </g>

        <!-- Match Timeline Ribbon (0' - 45' - 90') -->
        <line x1="80" y1="422" x2="920" y2="422" stroke="rgba(148,163,184,0.45)" stroke-width="3" stroke-linecap="round" />
        <text x="58" y="426" text-anchor="end" fill="#94a3b8" font-family="JetBrains Mono,monospace" font-size="11">0'</text>
        <text x="500" y="448" text-anchor="middle" fill="#94a3b8" font-family="JetBrains Mono,monospace" font-size="11">HT (45')</text>
        <text x="932" y="426" fill="#94a3b8" font-family="JetBrains Mono,monospace" font-size="11">90'+</text>
        ${timelineMarkers}

        ${matchupBanner}
      </svg>
    `;
  }

  function renderMiniPitchHtml(game) {
    const awayColor = game?.away?.color || '#38bdf8';
    const homeColor = game?.home?.color || '#f5c518';
    const awayPoss = Math.max(15, Math.min(85, Number(game?.away?.possessionPct ?? 50)));
    return `
      <svg viewBox="0 0 260 110" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
        <rect x="6" y="6" width="248" height="98" rx="6" fill="#15803d" stroke="rgba(255,255,255,0.75)" stroke-width="1.8" />
        <line x1="130" y1="6" x2="130" y2="104" stroke="rgba(255,255,255,0.75)" stroke-width="1.4" />
        <circle cx="130" cy="55" r="16" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.4" />
        <rect x="6" y="28" width="34" height="54" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.4" />
        <rect x="220" y="28" width="34" height="54" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.4" />
        <rect x="24" y="88" width="${(212 * awayPoss / 100).toFixed(1)}" height="7" rx="3" fill="${awayColor}" />
        <rect x="${(24 + 212 * awayPoss / 100).toFixed(1)}" y="88" width="${(212 * (100 - awayPoss) / 100).toFixed(1)}" height="7" rx="3" fill="${homeColor}" />
      </svg>
    `;
  }

  return {
    renderHeroPitch,
    renderMiniPitchHtml
  };
})();
