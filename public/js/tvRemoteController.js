/**
 * FieldCast TV Displays Remote Controller (for Web UI & Chromebook APK)
 * Discovers connected FieldCast TV apps in real time via SSE and lets the user
 * push games, switch layouts (Stage / Wall / Split / Simulcast 2-Up & 4-Up),
 * adjust spoiler-free delay, toggle auto-cycle, and assign tuner channels to
 * individual simulcast video slots on any connected TV.
 */
window.TvDisplayController = (function () {
  'use strict';

  const state = {
    displays: [],
    selectedDisplayId: null,
    channels: [],
    sse: null,
    reconnectTimer: null
  };

  const $ = id => document.getElementById(id);

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._tvToastTimer);
    el._tvToastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function getSelectedDisplay() {
    if (!state.displays.length) return null;
    const hit = state.displays.find(d => d.id === state.selectedDisplayId);
    if (hit) return hit;
    const online = state.displays.find(d => d.online);
    const chosen = online || state.displays[0];
    state.selectedDisplayId = chosen.id;
    return chosen;
  }

  function updateHeaderBadge() {
    const onlineCount = state.displays.filter(d => d.online).length;
    const pill = $('tvDisplaysCount');
    if (pill) {
      pill.textContent = String(onlineCount);
      pill.classList.toggle('online', onlineCount > 0);
    }
    const sendBtn = $('sendToTvBtn');
    if (sendBtn) {
      const target = getSelectedDisplay();
      sendBtn.title = target
        ? `Send current game to ${target.name}${target.online ? ' (Online)' : ' (Offline)'}`
        : 'Open FieldCast TV Displays';
    }
  }

  async function loadChannels() {
    try {
      const res = await fetch('/api/media/channels');
      if (!res.ok) return;
      const data = await res.json();
      const flat = [];
      for (const srcKey of ['plex', 'jellyfin', 'hdhomerun', 'm3u', 'presets']) {
        const src = data.sources?.[srcKey];
        if (!src || !Array.isArray(src.channels)) continue;
        for (const ch of src.channels) {
          flat.push({
            source: ch.source || (srcKey === 'presets' ? 'preset' : srcKey),
            channelId: ch.id || ch.channelId || '',
            streamUrl: ch.streamUrl || '',
            name: ch.name || 'Channel',
            number: ch.number || '',
            mediaType: ch.mediaType || 'video',
            isSportsLikely: Boolean(ch.isSportsLikely)
          });
        }
      }
      flat.sort((a, b) => Number(b.isSportsLikely) - Number(a.isSportsLikely));
      state.channels = flat;
      renderModal();
    } catch {}
  }

  function connectSse() {
    if (state.sse) {
      try { state.sse.close(); } catch {}
    }
    const sse = new EventSource('/api/tv-displays/controller-events');
    state.sse = sse;

    sse.addEventListener('displays', ev => {
      try {
        const data = JSON.parse(ev.data);
        state.displays = Array.isArray(data.displays) ? data.displays : [];
        updateHeaderBadge();
        if (!$('tvDisplaysModal')?.classList.contains('hidden')) {
          renderModal();
        }
      } catch {}
    });

    sse.onerror = () => {
      try { sse.close(); } catch {}
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = setTimeout(connectSse, 4000);
    };
  }

  async function sendCommand(displayId, type, payload = {}) {
    if (!displayId) return { ok: false };
    try {
      const sender = navigator.userAgent.includes('Android') ? 'Chromebook APK' : 'Web UI';
      const res = await fetch(`/api/tv-displays/${encodeURIComponent(displayId)}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, payload, sender })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Failed to send command to TV');
      }
      return data;
    } catch (err) {
      showToast(`TV command failed: ${err.message}`);
      return { ok: false };
    }
  }

  function getActiveWebUiGame() {
    if (window.FieldCastApp && typeof window.FieldCastApp.getActiveContext === 'function') {
      return window.FieldCastApp.getActiveContext();
    }
    return null;
  }

  async function sendCurrentGameToTv(explicitDisplayId = null) {
    const target = explicitDisplayId
      ? state.displays.find(d => d.id === explicitDisplayId)
      : getSelectedDisplay();

    if (!target) {
      openModal();
      showToast('No FieldCast TV connected yet — open /tv or install the TV APK');
      return;
    }

    const ctx = getActiveWebUiGame();
    if (!ctx || !ctx.gameId) {
      openModal();
      return;
    }

    const res = await sendCommand(target.id, 'setGame', {
      sport: ctx.sport,
      gameId: ctx.gameId,
      gameLabel: ctx.gameLabel,
      mode: ctx.mode
    });
    if (res.ok) {
      showToast(`📺 Sent ${ctx.gameLabel || 'game'} → ${target.name}`);
    }
  }

  function openModal() {
    const modal = $('tvDisplaysModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    loadChannels();
    fetch('/api/tv-displays')
      .then(r => r.json())
      .then(d => {
        if (Array.isArray(d.displays)) state.displays = d.displays;
        updateHeaderBadge();
        renderModal();
      })
      .catch(() => renderModal());
  }

  function closeModal() {
    $('tvDisplaysModal')?.classList.add('hidden');
  }

  function renderModal() {
    const listEl = $('tvDisplaysList');
    const panelEl = $('tvControlPanel');
    if (!listEl || !panelEl) return;

    if (!state.displays.length) {
      listEl.innerHTML = `
        <div class="tv-empty-box">
          <p><strong>No FieldCast TV displays connected yet.</strong></p>
          <p class="modal-sub">Install <strong>FieldCast TV APK</strong> on your Google TV Streamer (or open <code>${window.location.origin}/tv</code> in any TV browser) and it will appear here automatically.</p>
        </div>
      `;
      panelEl.classList.add('hidden');
      return;
    }

    const selected = getSelectedDisplay();
    listEl.innerHTML = state.displays.map(d => {
      const active = selected && d.id === selected.id;
      const st = d.state || {};
      const statusText = d.online
        ? `Online · ${(st.sport || 'nfl').toUpperCase()} · ${st.layout === 'multiview' ? `Simulcast ${st.multiViewCount || 2}-Up` : (st.layout || 'stage')}`
        : 'Offline';
      return `
        <div class="tv-disp-card ${active ? 'active' : ''}" data-select-tv="${d.id}">
          <div class="tv-disp-card-top">
            <span class="tv-status-dot ${d.online ? 'online' : ''}"></span>
            <strong class="tv-disp-name">${escapeHtml(d.name)}</strong>
            <div class="tv-disp-actions">
              <button class="btn-ghost-xs" data-rename-tv="${d.id}" title="Rename TV">Rename</button>
              ${!d.online ? `<button class="btn-ghost-xs danger" data-delete-tv="${d.id}" title="Remove">✕</button>` : ''}
            </div>
          </div>
          <div class="tv-disp-meta">${escapeHtml(statusText)}${st.gameLabel ? ' · ' + escapeHtml(st.gameLabel) : ''}</div>
        </div>
      `;
    }).join('');

    if (!selected) {
      panelEl.classList.add('hidden');
      return;
    }

    panelEl.classList.remove('hidden');
    const st = selected.state || {};
    $('tvCtrlSelectedTitle').textContent = `Controlling: ${selected.name}`;

    // Highlight layout buttons
    panelEl.querySelectorAll('[data-tv-layout]').forEach(btn => {
      const isMv = btn.dataset.tvLayout === 'multiview';
      const match = isMv
        ? (st.layout === 'multiview' && Number(btn.dataset.tvMv) === (st.multiViewCount || 2))
        : (st.layout === btn.dataset.tvLayout);
      btn.classList.toggle('active', match);
    });

    // Highlight sport buttons
    panelEl.querySelectorAll('[data-tv-sport]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tvSport === st.sport);
    });

    // Delay slider & mode
    const delaySlider = $('tvRemoteDelaySlider');
    const delayVal = $('tvRemoteDelayVal');
    if (delaySlider) delaySlider.value = String(st.syncDelaySec || 0);
    if (delayVal) delayVal.textContent = `+${st.syncDelaySec || 0}s`;

    $('tvRemoteLiveBtn')?.classList.toggle('active', (st.mode || 'live') === 'live');
    $('tvRemoteSimBtn')?.classList.toggle('active', st.mode === 'demo');

    const cycleEnabled = Boolean(st.autoCycle?.enabled);
    const cycleBtn = $('tvRemoteCycleToggle');
    if (cycleBtn) {
      cycleBtn.textContent = cycleEnabled ? `Auto-Cycle: ON (${st.autoCycle?.intervalSec || 30}s)` : 'Auto-Cycle: OFF';
      cycleBtn.classList.toggle('active', cycleEnabled);
    }
    const cycleFavs = $('tvRemoteCycleFavs');
    if (cycleFavs) cycleFavs.checked = Boolean(st.autoCycle?.favoritesOnly);

    const muteBtn = $('tvRemoteMuteBtn');
    if (muteBtn) {
      muteBtn.textContent = st.muted ? '🔇 Unmute TV' : '🔊 Mute TV';
      muteBtn.classList.toggle('active', Boolean(st.muted));
    }

    // Simulcast Tuner Slots (0..3)
    const slotsWrap = $('tvRemoteSlotsGrid');
    if (slotsWrap) {
      const channelOptions = state.channels.map((ch, idx) =>
        `<option value="${idx}">${escapeHtml((ch.number ? ch.number + ' · ' : '') + ch.name + ' (' + ch.source + ')')}</option>`
      ).join('');

      slotsWrap.innerHTML = [0, 1, 2, 3].map(i => {
        const slot = (st.videoSlots || [])[i];
        const isAudio = !st.muted && (st.activeAudioSlot ?? 0) === i;
        return `
          <div class="tv-slot-card ${isAudio ? 'audio-active' : ''}">
            <div class="tv-slot-head">
              <span class="tv-slot-title">Slot ${i + 1}</span>
              <span class="tv-slot-current">${slot ? escapeHtml(slot.name) : 'Empty'}</span>
            </div>
            <div class="tv-slot-controls">
              <select class="tv-slot-select" id="tvSlotSelect${i}">
                <option value="">-- Select channel to tune --</option>
                ${channelOptions}
              </select>
              <button class="btn-primary-xs" data-tune-slot="${i}">Tune</button>
              <button class="btn-ghost-xs ${isAudio ? 'active' : ''}" data-audio-slot="${i}" title="Set Audio Focus">🔊</button>
              <button class="btn-ghost-xs danger" data-clear-slot="${i}" title="Clear Slot">✕</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindEvents() {
    $('openTvDisplaysBtn')?.addEventListener('click', openModal);
    $('closeTvDisplaysModalBtn')?.addEventListener('click', closeModal);
    $('sendToTvBtn')?.addEventListener('click', () => sendCurrentGameToTv());

    $('tvDisplaysModal')?.addEventListener('click', async ev => {
      if (ev.target === $('tvDisplaysModal')) {
        closeModal();
        return;
      }

      const renameBtn = ev.target.closest('[data-rename-tv]');
      if (renameBtn) {
        ev.stopPropagation();
        const id = renameBtn.dataset.renameTv;
        const cur = state.displays.find(d => d.id === id);
        const nextName = window.prompt('Display Name:', cur?.name || 'FieldCast TV');
        if (nextName && nextName.trim()) {
          await sendCommand(id, 'rename', { name: nextName.trim() });
        }
        return;
      }

      const delBtn = ev.target.closest('[data-delete-tv]');
      if (delBtn) {
        ev.stopPropagation();
        const id = delBtn.dataset.deleteTv;
        await fetch(`/api/tv-displays/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return;
      }

      const card = ev.target.closest('[data-select-tv]');
      if (card) {
        state.selectedDisplayId = card.dataset.selectTv;
        updateHeaderBadge();
        renderModal();
        return;
      }

      const selected = getSelectedDisplay();
      if (!selected) return;

      const layoutBtn = ev.target.closest('[data-tv-layout]');
      if (layoutBtn) {
        const layout = layoutBtn.dataset.tvLayout;
        const mv = layoutBtn.dataset.tvMv ? Number(layoutBtn.dataset.tvMv) : undefined;
        await sendCommand(selected.id, 'setLayout', { layout, multiViewCount: mv });
        return;
      }

      const sportBtn = ev.target.closest('[data-tv-sport]');
      if (sportBtn) {
        await sendCommand(selected.id, 'setSport', { sport: sportBtn.dataset.tvSport });
        return;
      }

      const tuneBtn = ev.target.closest('[data-tune-slot]');
      if (tuneBtn) {
        const slotIndex = Number(tuneBtn.dataset.tuneSlot);
        const sel = $(`tvSlotSelect${slotIndex}`);
        const chIdx = sel?.value;
        if (chIdx === '' || chIdx === undefined) {
          showToast('Pick a channel from the dropdown first');
          return;
        }
        const ch = state.channels[Number(chIdx)];
        if (!ch) return;
        const curLayout = selected.state?.layout || 'stage';
        let switchLayout = curLayout;
        let multiViewCount = selected.state?.multiViewCount || 2;
        if (curLayout === 'stage' || curLayout === 'wall') {
          switchLayout = slotIndex === 0 ? 'split' : 'multiview';
        }
        if (slotIndex >= 2) {
          switchLayout = 'multiview';
          multiViewCount = 4;
        }
        await sendCommand(selected.id, 'tuneSlot', {
          slotIndex,
          channel: ch,
          switchLayout,
          multiViewCount,
          makeAudioActive: true
        });
        showToast(`📺 Tuned Slot ${slotIndex + 1} (${ch.name}) on ${selected.name}`);
        return;
      }

      const audioBtn = ev.target.closest('[data-audio-slot]');
      if (audioBtn) {
        const slotIndex = Number(audioBtn.dataset.audioSlot);
        await sendCommand(selected.id, 'setAudioSlot', { slotIndex, muted: false });
        return;
      }

      const clearBtn = ev.target.closest('[data-clear-slot]');
      if (clearBtn) {
        const slotIndex = Number(clearBtn.dataset.clearSlot);
        await sendCommand(selected.id, 'clearSlot', { slotIndex });
        return;
      }
    });

    $('tvRemotePushCurrentBtn')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (selected) sendCurrentGameToTv(selected.id);
    });

    $('tvRemoteLiveBtn')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (selected) sendCommand(selected.id, 'setFeedMode', { mode: 'live' });
    });

    $('tvRemoteSimBtn')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (selected) sendCommand(selected.id, 'setFeedMode', { mode: 'demo' });
    });

    $('tvRemoteDelaySlider')?.addEventListener('change', ev => {
      const selected = getSelectedDisplay();
      if (selected) sendCommand(selected.id, 'setDelay', { syncDelaySec: Number(ev.target.value) || 0 });
    });
    $('tvRemoteDelaySlider')?.addEventListener('input', ev => {
      const val = $('tvRemoteDelayVal');
      if (val) val.textContent = `+${ev.target.value}s`;
    });

    $('tvRemoteCycleToggle')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (!selected) return;
      const cur = selected.state?.autoCycle || {};
      sendCommand(selected.id, 'setAutoCycle', {
        enabled: !cur.enabled,
        intervalSec: cur.intervalSec || 30,
        favoritesOnly: Boolean($('tvRemoteCycleFavs')?.checked)
      });
    });

    $('tvRemoteCycleFavs')?.addEventListener('change', ev => {
      const selected = getSelectedDisplay();
      if (!selected) return;
      const cur = selected.state?.autoCycle || {};
      sendCommand(selected.id, 'setAutoCycle', {
        enabled: Boolean(cur.enabled),
        intervalSec: cur.intervalSec || 30,
        favoritesOnly: Boolean(ev.target.checked)
      });
    });

    $('tvRemoteMuteBtn')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (!selected) return;
      sendCommand(selected.id, 'setMuted', { muted: !selected.state?.muted });
    });

    $('tvRemoteOpenMenuBtn')?.addEventListener('click', () => {
      const selected = getSelectedDisplay();
      if (selected) sendCommand(selected.id, 'openMenu', {});
    });
  }

  function init() {
    bindEvents();
    connectSse();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    openModal,
    closeModal,
    sendCurrentGameToTv
  };
})();
