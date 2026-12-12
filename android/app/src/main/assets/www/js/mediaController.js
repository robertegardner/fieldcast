/**
 * FieldCast Local Media, Tuner & Dual-Direction Sync Engine
 * Supports:
 *   - Jellyfin Live TV (HLS Video & Audio-Only)
 *   - Plex Live TV / DVR (HLS Video & Audio-Only)
 *   - HDHomeRun Direct Tuners & M3U Playlists
 *   - Direct HLS / Icecast / Live Radio URLs
 *   - Dual-Direction Sync Offset (-30s to +45s):
 *       Positive (+1s..+45s): delays ESPN graphical data feed (no spoilers when HLS lags!)
 *       Negative (-30s..-1s): delays local audio via Web Audio API DelayNode (when OTA is ahead!)
 */

window.MediaController = (function () {
  let hlsInstance = null;
  let activeSourceTab = 'jellyfin';
  let channelsBySource = { jellyfin: [], plex: [], hdhomerun: [], m3u: [], presets: [] };
  let sourceMeta = {};
  let networkBindings = {};
  let streamingFallback = 'smart';
  let googleTvMeta = { configured: false, adbAvailable: false, host: '', captureChannel: null, deepLinks: {}, defaultDeepLinks: {}, liveChannels: [], apps: [] };
  let currentGameBroadcasts = [];
  let currentGameContext = null;
  let armedLiveAutoTune = null; // { gameId, preferredSide, shortName }
  let currentChannel = null;
  let activeSessionId = null;
  let audioOnlyMode = false;
  let isPip = false;
  let syncOffsetSec = 0;
  let onSyncChangeCb = null;
  let onChannelsUpdatedCb = () => {};
  let toastCb = () => {};

  let streamerAppsStatus = null; // Map<appId, { installed, installedPackage, playStoreId }>
  let streamerAppsChecking = false;
  let streamerHelperStatus = null; // { reachable, installed, hasWriteSecureSettings, adbWifiEnabled, adbTlsPort, version }
  let streamerHelperChecking = false;
  let streamerHelperInstalling = false;

  const BINDABLE_NETWORKS = [
    'NBC', 'CBS', 'FOX', 'ABC', 'ESPN', 'ESPN2', 'ESPNU', 'ESPN+',
    'Netflix', 'Prime Video', 'Peacock', 'Paramount+', 'Apple TV+',
    'FS1', 'NFL Network', 'MLB.TV', 'MLB Network', 'NBA TV',
    'TNT', 'TBS', 'TruTV', 'CW', 'CBSSN', 'BTN', 'SECN', 'ACCN'
  ];

  const GOOGLE_TV_APPS = [
    { id: 'yttv', name: 'YouTube TV' },
    { id: 'mlbtv', name: 'MLB.TV' },
    { id: 'espn', name: 'ESPN' },
    { id: 'netflix', name: 'Netflix' },
    { id: 'prime', name: 'Prime Video' },
    { id: 'peacock', name: 'Peacock' },
    { id: 'paramount', name: 'Paramount+' },
    { id: 'max', name: 'Max' },
    { id: 'appletv', name: 'Apple TV+' },
    { id: 'foxsports', name: 'FOX Sports' },
    { id: 'nbcsports', name: 'NBC Sports' },
    { id: 'youtube', name: 'YouTube' }
  ];

  const STREAMING_PROVIDERS = {
    yttv: {
      id: 'yttv',
      name: 'YouTube TV',
      webUrl: 'https://tv.youtube.com/live',
      androidPackage: 'com.google.android.apps.youtube.unplugged'
    },
    mlbtv: {
      id: 'mlbtv',
      name: 'MLB.TV',
      webUrl: 'https://www.mlb.com/live-stream-games',
      androidPackage: 'com.bamnetworks.mobile.android.gameday.atbat'
    },
    espn: {
      id: 'espn',
      name: 'ESPN Watch',
      webUrl: 'https://www.espn.com/watch/',
      androidPackage: 'com.espn.score_center'
    },
    netflix: {
      id: 'netflix',
      name: 'Netflix',
      webUrl: 'https://www.netflix.com/',
      androidPackage: 'com.netflix.mediaclient'
    },
    prime: {
      id: 'prime',
      name: 'Prime Video',
      webUrl: 'https://www.amazon.com/gp/video/sports',
      androidPackage: 'com.amazon.avod.thirdpartyclient'
    },
    peacock: {
      id: 'peacock',
      name: 'Peacock',
      webUrl: 'https://www.peacocktv.com/watch/sports',
      androidPackage: 'com.peacocktv.peacockandroid'
    },
    paramount: {
      id: 'paramount',
      name: 'Paramount+',
      webUrl: 'https://www.paramountplus.com/live-tv/',
      androidPackage: 'com.cbs.app'
    },
    appletv: {
      id: 'appletv',
      name: 'Apple TV+',
      webUrl: 'https://tv.apple.com/',
      androidPackage: 'com.apple.atve.androidtv.appletv'
    },
    foxsports: {
      id: 'foxsports',
      name: 'FOX Sports',
      webUrl: 'https://www.foxsports.com/live',
      androidPackage: 'com.foxsports.android'
    },
    nbcsports: {
      id: 'nbcsports',
      name: 'NBC Sports',
      webUrl: 'https://www.nbcsports.com/live',
      androidPackage: 'com.nbcsports.apps.tv'
    }
  };

  // Web Audio API Delay + Live Spectrum Visualizer
  let audioCtx = null;
  let mediaSourceNodes = new WeakMap();
  let delayNode = null;
  let analyserNode = null;
  let waveRafId = null;
  let testToneInterval = null;

  // Browser Tab Mirror (getDisplayMedia) + On-Player Mini Remote Overlay
  let mirrorStream = null;
  let mirrorAudioSourceNode = null;
  let mirrorGainNode = null;
  let mirrorMuted = false;
  let remoteOverlayOpen = false;

  const els = {};

  function init({ onSyncChange, onChannelsUpdated, showToast }) {
    onSyncChangeCb = onSyncChange || (() => {});
    onChannelsUpdatedCb = onChannelsUpdated || (() => {});
    toastCb = showToast || (() => {});

    els.mediaPanel = document.getElementById('mediaPanel');
    els.mediaDockAnchor = document.getElementById('mediaDockAnchor');
    els.mediaDragHandle = document.getElementById('mediaDragHandle');
    els.mediaViewport = document.getElementById('mediaViewport');
    els.video = document.getElementById('mediaVideo');
    els.audio = document.getElementById('mediaAudio');
    els.playerRemoteOverlay = document.getElementById('playerRemoteOverlay');
    els.audioOverlay = document.getElementById('audioVisualizerOverlay');
    els.audioChannelName = document.getElementById('audioChannelName');
    els.audioChannelSub = document.getElementById('audioChannelSub');
    els.waveCanvas = document.getElementById('audioWaveCanvas');
    els.emptyOverlay = document.getElementById('mediaEmptyOverlay');
    els.statusDot = document.getElementById('mediaStatusDot');
    els.activeBadge = document.getElementById('mediaActiveBadge');

    els.mirrorTabBtn = document.getElementById('mirrorTabBtn');
    els.toggleRemoteOverlayBtn = document.getElementById('toggleRemoteOverlayBtn');
    els.toggleAudioOnlyBtn = document.getElementById('toggleAudioOnlyBtn');
    els.togglePipBtn = document.getElementById('togglePipBtn');
    els.stopMediaBtn = document.getElementById('stopMediaBtn');
    els.channelList = document.getElementById('channelList');
    els.streamerRemotePane = document.getElementById('streamerRemotePane');
    els.directUrlPane = document.getElementById('directUrlPane');
    els.directInput = document.getElementById('directStreamInput');
    els.directAudioCheck = document.getElementById('directAudioCheckbox');
    els.presetList = document.getElementById('presetList');

    els.syncSlider = document.getElementById('syncOffsetSlider');
    els.syncReadout = document.getElementById('syncReadout');
    els.syncHintText = document.getElementById('syncHintText');
    els.headerSyncChip = document.getElementById('headerSyncChip');
    els.headerSyncText = document.getElementById('headerSyncText');

    // Settings modal elements
    els.settingsModal = document.getElementById('settingsModal');
    els.cfgJellyfinUrl = document.getElementById('cfgJellyfinUrl');
    els.cfgJellyfinKey = document.getElementById('cfgJellyfinKey');
    els.cfgJellyfinUser = document.getElementById('cfgJellyfinUser');
    els.cfgPlexUrl = document.getElementById('cfgPlexUrl');
    els.cfgPlexToken = document.getElementById('cfgPlexToken');
    els.cfgHdhrUrl = document.getElementById('cfgHdhrUrl');
    els.cfgM3uUrl = document.getElementById('cfgM3uUrl');
    els.googleTvSection = document.getElementById('googleTvSection');
    els.cfgGoogleTvMode = document.getElementById('cfgGoogleTvMode');
    els.cfgGoogleTvHostLabel = document.getElementById('cfgGoogleTvHostLabel');
    els.cfgGoogleTvHost = document.getElementById('cfgGoogleTvHost');
    els.cfgGoogleTvCaptureChannel = document.getElementById('cfgGoogleTvCaptureChannel');
    els.cfgGoogleTvKeep5555 = document.getElementById('cfgGoogleTvKeep5555');
    els.testGoogleTvBtn = document.getElementById('testGoogleTvBtn');
    els.atvRemotePairBox = document.getElementById('atvRemotePairBox');
    els.cfgAtvPairCode = document.getElementById('cfgAtvPairCode');
    els.atvPairStatus = document.getElementById('atvPairStatus');
    els.adbModeControls = document.getElementById('adbModeControls');
    els.adbHelperBadge = document.getElementById('adbHelperBadge');
    els.adbHelperStatus = document.getElementById('adbHelperStatus');
    els.installAdbHelperBtn = document.getElementById('installAdbHelperBtn');
    els.checkAdbHelperBtn = document.getElementById('checkAdbHelperBtn');
    els.wakeAdbHelperBtn = document.getElementById('wakeAdbHelperBtn');
    els.googleTvDeepLinksGrid = document.getElementById('googleTvDeepLinksGrid');
    els.cfgGoogleTvPairPort = document.getElementById('cfgGoogleTvPairPort');
    els.cfgGoogleTvPairCode = document.getElementById('cfgGoogleTvPairCode');
    els.pairGoogleTvStatus = document.getElementById('pairGoogleTvStatus');
    els.cfgStreamingFallback = document.getElementById('cfgStreamingFallback');
    els.networkBindingsSection = document.getElementById('networkBindingsSection');
    els.networkBindingsGrid = document.getElementById('networkBindingsGrid');
    els.saveFeedback = document.getElementById('saveFeedback');

    bindEvents();
    initDraggablePip();
    loadChannels();
  }

  function switchSourceTab(source) {
    activeSourceTab = source;
    document.querySelectorAll('.source-tab').forEach(b => b.classList.toggle('active', b.dataset.source === source));
    renderChannelPicker();
  }

  function bindEvents() {
    // Source tabs
    document.querySelectorAll('.source-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        switchSourceTab(btn.dataset.source);
      });
    });

    // Empty state shortcuts
    document.getElementById('emptyConfigureBtn')?.addEventListener('click', openSettingsModal);
    document.getElementById('emptyMirrorTabBtn')?.addEventListener('click', startTabMirror);
    document.getElementById('emptyDirectBtn')?.addEventListener('click', () => {
      switchSourceTab('direct');
      els.directInput?.focus();
    });

    // Direct URL play / preset / test tone
    document.getElementById('playDirectBtn')?.addEventListener('click', () => {
      const url = els.directInput.value.trim();
      if (!url) return toastCb('Paste an HLS (.m3u8) or live audio stream URL first.');
      const isAudio = els.directAudioCheck.checked;
      tuneChannel({
        id: 'direct-custom',
        source: 'direct',
        name: url.replace(/^https?:\/\//, '').slice(0, 28),
        streamUrl: url,
        mediaType: isAudio ? 'audio' : 'video'
      }, isAudio ? 'audio' : (audioOnlyMode ? 'audio' : 'video'));
    });

    document.getElementById('savePresetBtn')?.addEventListener('click', saveDirectPreset);
    document.getElementById('testToneBtn')?.addEventListener('click', toggleTestSyncTone);

    // Media header buttons
    els.mirrorTabBtn?.addEventListener('click', () => {
      if (mirrorStream) stopPlayback();
      else startTabMirror();
    });
    els.toggleRemoteOverlayBtn?.addEventListener('click', () => setPlayerRemoteOverlay(!remoteOverlayOpen));

    els.toggleAudioOnlyBtn.addEventListener('click', () => {
      setAudioOnlyMode(!audioOnlyMode);
      if (currentChannel && !currentChannel.isMirror) {
        tuneChannel(currentChannel, audioOnlyMode ? 'audio' : 'video');
      }
    });

    els.togglePipBtn.addEventListener('click', () => setPipMode(!isPip));
    els.stopMediaBtn.addEventListener('click', stopPlayback);

    // Sync slider & nudge buttons
    els.syncSlider.addEventListener('input', () => setSyncOffset(Number(els.syncSlider.value)));
    document.querySelectorAll('.nudge-btn[data-nudge]').forEach(btn => {
      btn.addEventListener('click', () => setSyncOffset(syncOffsetSec + Number(btn.dataset.nudge)));
    });
    document.getElementById('syncResetBtn')?.addEventListener('click', () => setSyncOffset(0));

    // Settings modal controls
    document.getElementById('openTunersBtn')?.addEventListener('click', openSettingsModal);
    document.getElementById('closeSettingsBtn')?.addEventListener('click', closeSettingsModal);
    document.getElementById('cancelSettingsBtn')?.addEventListener('click', closeSettingsModal);
    document.getElementById('saveSettingsBtn')?.addEventListener('click', saveSettings);
    els.settingsModal?.addEventListener('click', (e) => {
      if (e.target === els.settingsModal) closeSettingsModal();
    });

    document.querySelectorAll('.test-conn-btn').forEach(btn => {
      btn.addEventListener('click', () => testConnection(btn.dataset.test));
    });
    els.cfgGoogleTvMode?.addEventListener('change', syncGoogleTvModeUi);
    document.getElementById('atvPairStartBtn')?.addEventListener('click', startAtvPairing);
    document.getElementById('atvPairConfirmBtn')?.addEventListener('click', confirmAtvPairing);
    els.cfgAtvPairCode?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirmAtvPairing();
      }
    });
    document.getElementById('pairGoogleTvBtn')?.addEventListener('click', pairGoogleTv);
    document.getElementById('discoverGoogleTvBtn')?.addEventListener('click', discoverGoogleTv);
    document.getElementById('enableTcpip5555Btn')?.addEventListener('click', enableGoogleTvTcpip5555);
    document.getElementById('unlockDeepLinksBtn')?.addEventListener('click', unlockGoogleTvDeepLinks);
    els.installAdbHelperBtn?.addEventListener('click', () => installAdbHelper({ fromSettings: true }));
    els.checkAdbHelperBtn?.addEventListener('click', () => checkAdbHelperStatus(true, { fromSettings: true, checkAdb: true }));
    els.wakeAdbHelperBtn?.addEventListener('click', wakeAdbViaHelper);

    // RedZone pop media button
    document.getElementById('rzPopMediaBtn')?.addEventListener('click', () => {
      setPipMode(true);
    });

    // Chromebook Android APK native bridge controls
    if (window.FieldCastAndroid) {
      const section = document.getElementById('androidEngineSection');
      const remoteInput = document.getElementById('cfgRemoteServerUrl');
      const keepOnCheck = document.getElementById('cfgKeepScreenOn');
      const badge = document.getElementById('androidModeBadge');
      const importBtn = document.getElementById('importStandaloneFavsBtn');

      section?.classList.remove('hidden');
      try {
        const currentRemote = window.FieldCastAndroid.getRemoteServerUrl() || '';
        if (remoteInput) remoteInput.value = currentRemote;
        if (badge) badge.textContent = currentRemote ? 'REMOTE LAB' : 'STANDALONE';
        if (keepOnCheck) keepOnCheck.checked = Boolean(window.FieldCastAndroid.getKeepScreenOn());

        if (currentRemote && importBtn && typeof window.FieldCastAndroid.getStandaloneFavoritesJson === 'function') {
          const raw = window.FieldCastAndroid.getStandaloneFavoritesJson();
          const parsed = raw ? JSON.parse(raw) : null;
          const favObj = parsed?.favorites || {};
          const count = Object.values(favObj).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0);
          if (count > 0) {
            importBtn.textContent = `★ Push ${count} Standalone Favorite${count === 1 ? '' : 's'} → Server`;
            importBtn.classList.remove('hidden');
          }
        }
      } catch {
        // Ignore bridge init error
      }

      keepOnCheck?.addEventListener('change', () => {
        try {
          window.FieldCastAndroid.setKeepScreenOn(Boolean(keepOnCheck.checked));
          toastCb(keepOnCheck.checked ? 'Screen will stay awake during games.' : 'Normal screen sleep restored.');
        } catch {}
      });

      document.getElementById('applyRemoteServerBtn')?.addEventListener('click', () => {
        const url = (remoteInput?.value || '').trim();
        try {
          window.FieldCastAndroid.setRemoteServerUrl(url);
        } catch (err) {
          toastCb(`Failed switching server: ${err.message}`);
        }
      });

      document.getElementById('useStandaloneBtn')?.addEventListener('click', () => {
        if (remoteInput) remoteInput.value = '';
        try {
          window.FieldCastAndroid.setRemoteServerUrl('');
        } catch {}
      });

      importBtn?.addEventListener('click', async () => {
        if (window.FieldCastApp && typeof window.FieldCastApp.importStandaloneFavorites === 'function') {
          const imported = await window.FieldCastApp.importStandaloneFavorites();
          if (imported > 0) {
            toastCb(`Synced ${imported} favorite team${imported === 1 ? '' : 's'} to server!`);
          } else {
            toastCb('Server already has all of your standalone favorites.');
          }
        }
      });
    }
  }

  function ensureWebAudioGraph(mediaElement) {
    try {
      if (!audioCtx) {
        const AudioContextCls = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCls) return;
        audioCtx = new AudioContextCls();
        // Support up to 30 seconds of live local audio delay
        delayNode = audioCtx.createDelay(30.0);
        delayNode.delayTime.value = Math.max(0, -syncOffsetSec);
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 64;
        delayNode.connect(analyserNode);
        analyserNode.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      if (mediaElement && !mediaSourceNodes.has(mediaElement)) {
        const src = audioCtx.createMediaElementSource(mediaElement);
        src.connect(delayNode);
        mediaSourceNodes.set(mediaElement, src);
      }
      startWaveformLoop();
    } catch (err) {
      console.warn('[MediaController] Web Audio setup skipped:', err.message);
    }
  }

  function setSyncOffset(val) {
    const clamped = Math.max(-30, Math.min(45, Math.round(val)));
    syncOffsetSec = clamped;
    els.syncSlider.value = String(clamped);

    if (clamped === 0) {
      els.syncReadout.textContent = '0s (Real-Time)';
      els.syncHintText.textContent = '← Delay local audio (OTA ahead)  |  Delay graphics (HLS behind) →';
      els.headerSyncChip.classList.add('hidden');
    } else if (clamped > 0) {
      els.syncReadout.textContent = `Graphics +${clamped}s delayed`;
      els.syncHintText.textContent = `Holding ESPN field & scorebug ${clamped}s to match delayed Plex/Jellyfin transcode`;
      els.headerSyncChip.classList.remove('hidden');
      els.headerSyncText.textContent = `DATA -${clamped}s`;
    } else {
      const audioLag = Math.abs(clamped);
      els.syncReadout.textContent = `Audio +${audioLag}s delayed`;
      els.syncHintText.textContent = `Delaying local tuner/radio audio by ${audioLag}s via Web Audio buffer`;
      els.headerSyncChip.classList.remove('hidden');
      els.headerSyncText.textContent = `AUDIO -${audioLag}s`;
    }

    // Apply Web Audio delay when offset is negative (local OTA/radio is ahead of ESPN)
    if (delayNode && audioCtx) {
      const targetDelay = clamped < 0 ? Math.min(30, Math.abs(clamped)) : 0;
      delayNode.delayTime.setTargetAtTime(targetDelay, audioCtx.currentTime, 0.08);
    }

    onSyncChangeCb(clamped);
  }

  function getDataDelaySec() {
    return syncOffsetSec > 0 ? syncOffsetSec : 0;
  }

  function setAudioOnlyMode(enabled) {
    audioOnlyMode = Boolean(enabled);
    els.toggleAudioOnlyBtn.classList.toggle('active', audioOnlyMode);
    els.mediaViewport.classList.toggle('audio-only-mode', audioOnlyMode);
    els.audioOverlay.classList.toggle('hidden', !audioOnlyMode);
    if (audioOnlyMode) {
      els.emptyOverlay.classList.add('hidden');
      startWaveformLoop();
    } else if (!currentChannel) {
      els.emptyOverlay.classList.remove('hidden');
    }
  }

  function setPipMode(enabled) {
    isPip = Boolean(enabled);
    els.togglePipBtn.textContent = isPip ? 'Dock' : 'Pop Out';
    els.togglePipBtn.classList.toggle('active', isPip);

    if (isPip) {
      document.body.appendChild(els.mediaPanel);
      els.mediaPanel.classList.add('is-pip');
    } else {
      els.mediaPanel.classList.remove('is-pip');
      els.mediaPanel.style.left = '';
      els.mediaPanel.style.top = '';
      els.mediaPanel.style.right = '';
      els.mediaPanel.style.bottom = '';
      els.mediaPanel.style.width = '';
      els.mediaPanel.style.height = '';
      els.mediaDockAnchor.appendChild(els.mediaPanel);
    }
  }

  function initDraggablePip() {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    els.mediaDragHandle.addEventListener('mousedown', (e) => {
      if (!isPip || e.target.closest('button')) return;
      dragging = true;
      const rect = els.mediaPanel.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging || !isPip) return;
      const x = Math.max(8, Math.min(window.innerWidth - 120, e.clientX - offsetX));
      const y = Math.max(8, Math.min(window.innerHeight - 80, e.clientY - offsetY));
      els.mediaPanel.style.left = `${x}px`;
      els.mediaPanel.style.top = `${y}px`;
      els.mediaPanel.style.right = 'auto';
      els.mediaPanel.style.bottom = 'auto';
    });

    window.addEventListener('mouseup', () => {
      dragging = false;
    });
  }

  function startWaveformLoop() {
    if (waveRafId) return;
    const canvas = els.waveCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const draw = () => {
      if (!audioOnlyMode && !testToneInterval) {
        waveRafId = null;
        return;
      }
      waveRafId = requestAnimationFrame(draw);
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const bars = 32;
      let data = null;
      if (analyserNode) {
        data = new Uint8Array(analyserNode.frequencyBinCount);
        analyserNode.getByteFrequencyData(data);
      }

      const barW = (w / bars) - 3;
      const now = Date.now() / 220;
      for (let i = 0; i < bars; i++) {
        let level = 0;
        if (data && data.length) {
          level = data[i % data.length] / 255;
        }
        // Subtle idle floor if playing without CORS spectrum data
        if (level < 0.04 && currentChannel) {
          level = 0.08 + 0.06 * Math.abs(Math.sin(now + i * 0.45));
        }
        const barH = Math.max(3, level * (h - 6));
        ctx.fillStyle = level > 0.65 ? '#f5c518' : '#38bdf8';
        ctx.fillRect(i * (barW + 3), h - barH, barW, barH);
      }
    };
    waveRafId = requestAnimationFrame(draw);
  }

  function toggleTestSyncTone() {
    const btn = document.getElementById('testToneBtn');
    if (testToneInterval) {
      clearInterval(testToneInterval);
      testToneInterval = null;
      btn.textContent = 'Test Sync Tone';
      toastCb('Sync test tone stopped.');
      return;
    }

    ensureWebAudioGraph(null);
    if (!audioCtx || !delayNode) return;

    setAudioOnlyMode(true);
    els.audioChannelName.textContent = 'Sync Calibration Pulse';
    els.audioChannelSub.textContent = 'Audible tick every 2s routed through Web Audio DelayNode';
    btn.textContent = 'Stop Test Tone';

    const fireBeep = () => {
      if (!audioCtx || !delayNode) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 660;
      gain.gain.setValueAtTime(0.14, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(delayNode);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.15);
    };

    fireBeep();
    testToneInterval = setInterval(fireBeep, 2000);
    toastCb('Playing 2s sync calibration pulse through DelayNode.');
  }

  function releaseServerSession(useBeacon = false) {
    if (!activeSessionId) return;
    const payload = JSON.stringify({ sessionId: activeSessionId });
    activeSessionId = null;
    try {
      if (useBeacon && navigator.sendBeacon) {
        navigator.sendBeacon('/api/media/stop', new Blob([payload], { type: 'application/json' }));
      } else {
        fetch('/api/media/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        }).catch(() => {});
      }
    } catch {}
  }

  window.addEventListener('pagehide', () => releaseServerSession(true));

  function stopTabMirror() {
    if (mirrorAudioSourceNode) {
      try { mirrorAudioSourceNode.disconnect(); } catch {}
      mirrorAudioSourceNode = null;
    }
    if (mirrorGainNode) {
      try { mirrorGainNode.disconnect(); } catch {}
      mirrorGainNode = null;
    }
    if (mirrorStream) {
      try {
        mirrorStream.getTracks().forEach(t => t.stop());
      } catch {}
      mirrorStream = null;
    }
    mirrorMuted = false;
    if (els.video && els.video.srcObject) {
      els.video.srcObject = null;
      els.video.muted = false;
    }
    if (els.mirrorTabBtn) {
      els.mirrorTabBtn.classList.remove('is-mirror');
      els.mirrorTabBtn.textContent = 'Mirror Tab';
    }
  }

  async function startTabMirror() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      toastCb('Mirror Tab requires Chrome over HTTPS (your NPM URL) or localhost. On Android APK, use Channel 0 + Google TV Streamer.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 60, max: 60 }
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        },
        preferCurrentTab: false,
        selfBrowserSurface: 'exclude'
      });

      stopPlayback();
      mirrorStream = stream;
      mirrorMuted = false;

      const videoTrack = stream.getVideoTracks()[0];
      const audioTracks = stream.getAudioTracks();
      const rawLabel = (videoTrack?.label || '').replace(/^web-contents-media-stream:.*$/i, '').trim();
      const cleanName = rawLabel ? `Mirror · ${rawLabel.slice(0, 26)}` : 'Mirrored Browser Tab';

      setAudioOnlyMode(false);
      els.emptyOverlay.classList.add('hidden');
      els.statusDot.className = 'media-status-dot playing';
      els.activeBadge.textContent = cleanName;
      els.activeBadge.classList.remove('hidden');
      els.audioChannelName.textContent = cleanName;
      els.audioChannelSub.textContent = audioTracks.length
        ? 'Tab Mirror · Live Video + Synced Audio'
        : 'Tab Mirror · Video Only (check "Share tab audio" next time for audio sync)';

      els.video.srcObject = stream;

      if (audioTracks.length) {
        ensureWebAudioGraph(null);
        if (audioCtx && delayNode) {
          try {
            const audioOnlyStream = new MediaStream(audioTracks);
            mirrorAudioSourceNode = audioCtx.createMediaStreamSource(audioOnlyStream);
            mirrorGainNode = audioCtx.createGain();
            mirrorGainNode.gain.value = 1.0;
            mirrorAudioSourceNode.connect(mirrorGainNode);
            mirrorGainNode.connect(delayNode);
            // Mute <video> so audio plays solely through DelayNode (prevents echo)
            els.video.muted = true;
          } catch (err) {
            console.warn('[MediaController] Mirror Web Audio routing fallback:', err.message);
            els.video.muted = false;
          }
        } else {
          els.video.muted = false;
        }
      } else {
        els.video.muted = true;
      }

      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          if (mirrorStream === stream) {
            stopPlayback();
            toastCb('Stopped mirroring browser tab.');
          }
        });
      }

      await els.video.play().catch(() => {});

      currentChannel = {
        id: 'mirror-tab',
        source: 'mirror',
        name: cleanName,
        isMirror: true
      };
      if (els.mirrorTabBtn) {
        els.mirrorTabBtn.classList.add('is-mirror');
        els.mirrorTabBtn.textContent = 'Stop Mirror';
      }
      renderChannelPicker();
      toastCb(audioTracks.length
        ? 'Mirroring tab with synced audio inside FieldCast! Use +/- Sync Slider & Pop Out anytime.'
        : 'Mirroring tab video! Tip: check "Share tab audio" in Chrome picker to also sync audio.');
      return true;
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        return false;
      }
      toastCb(`Mirror Tab failed: ${err.message}`);
      return false;
    }
  }

  function stopPlayback() {
    stopTabMirror();
    releaseServerSession(false);
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    els.video.pause();
    els.video.removeAttribute('src');
    els.video.load();
    els.audio.pause();
    els.audio.removeAttribute('src');
    els.audio.load();

    currentChannel = null;
    els.statusDot.className = 'media-status-dot';
    els.activeBadge.classList.add('hidden');
    if (!audioOnlyMode) {
      els.emptyOverlay.classList.remove('hidden');
    } else {
      els.audioChannelName.textContent = 'No Stream Active';
      els.audioChannelSub.textContent = 'Select a channel, mirror a tab, or paste a live audio URL';
    }
    renderChannelPicker();
  }

  async function tuneChannel(channel, requestedMode = 'video') {
    stopPlayback();

    const mode = requestedMode === 'audio' || channel.mediaType === 'audio' ? 'audio' : 'video';
    setAudioOnlyMode(mode === 'audio');
    els.emptyOverlay.classList.add('hidden');
    els.statusDot.className = 'media-status-dot loading';
    els.activeBadge.textContent = channel.name || 'Tuning...';
    els.activeBadge.classList.remove('hidden');
    els.audioChannelName.textContent = channel.name || 'Tuning stream...';
    els.audioChannelSub.textContent = channel.source === 'hdhomerun'
      ? `Starting HDHomeRun ${mode === 'audio' ? 'audio' : 'HLS'} stream...`
      : (channel.currentProgram || `${channel.source.toUpperCase()} · ${mode.toUpperCase()}`);

    currentChannel = channel;
    renderChannelPicker();

    try {
      const res = await fetch('/api/media/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: channel.source,
          channelId: channel.id,
          streamUrl: channel.streamUrl,
          mode,
          mediaType: channel.mediaType
        })
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Tune failed (HTTP ${res.status})`);
      }

      if (data.sessionId) activeSessionId = data.sessionId;

      const targetEl = data.streamType === 'audio' ? els.audio : els.video;
      targetEl.crossOrigin = 'anonymous';
      ensureWebAudioGraph(targetEl);

      if (data.streamType === 'hls') {
        if (window.Hls && window.Hls.isSupported()) {
          let networkRetries = 0;
          let mediaRetries = 0;
          hlsInstance = new window.Hls({
            lowLatencyMode: true,
            backBufferLength: 30,
            maxBufferLength: 20,
            liveSyncDurationCount: 2
          });
          hlsInstance.loadSource(data.playbackUrl);
          hlsInstance.attachMedia(els.video);
          hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
            networkRetries = 0;
            els.video.play().catch(() => {
              // If autoplay with audio is blocked after an async transcode start, retry muted
              els.video.muted = true;
              els.video.play().catch(() => {});
              toastCb('Playback started muted (browser autoplay policy). Click unmute in the player.');
            });
            els.statusDot.className = 'media-status-dot playing';
            els.audioChannelSub.textContent = channel.currentProgram || `${channel.source.toUpperCase()} · LIVE`;
          });
          hlsInstance.on(window.Hls.Events.ERROR, (_, errData) => {
            if (errData.fatal) {
              if (errData.type === window.Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
                networkRetries++;
                setTimeout(() => hlsInstance?.startLoad(), 1000);
              } else if (errData.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
                mediaRetries++;
                hlsInstance.recoverMediaError();
              } else {
                const httpCode = errData.response?.code ? ` (HTTP ${errData.response.code})` : '';
                const msg = `HLS stream error: ${errData.details}${httpCode}`;
                els.statusDot.className = 'media-status-dot error';
                els.audioChannelSub.textContent = msg;
                toastCb(msg);
                if (hlsInstance) {
                  hlsInstance.destroy();
                  hlsInstance = null;
                }
              }
            }
          });
        } else if (els.video.canPlayType('application/vnd.apple.mpegurl')) {
          els.video.src = data.playbackUrl;
          await els.video.play();
          els.statusDot.className = 'media-status-dot playing';
        } else {
          throw new Error('HLS playback is not supported in this browser.');
        }
      } else {
        targetEl.src = data.playbackUrl;
        await targetEl.play();
        els.statusDot.className = 'media-status-dot playing';
        els.audioChannelSub.textContent = channel.currentProgram || `${channel.source.toUpperCase()} · ${mode.toUpperCase()}`;
      }

      toastCb(`Tuned ${channel.name} (${mode === 'audio' ? 'Audio Only' : 'Live Video'})`);
    } catch (err) {
      els.statusDot.className = 'media-status-dot error';
      els.audioChannelSub.textContent = `Error: ${err.message}`;
      toastCb(`Stream failed: ${err.message}`);
    }
  }

  function getAllChannels() {
    return [
      ...channelsBySource.jellyfin,
      ...channelsBySource.plex,
      ...channelsBySource.hdhomerun,
      ...channelsBySource.presets
    ];
  }

  function canonicalNetworkName(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (!s) return '';
    if (s === 'NFL NET' || s === 'NFLN' || s === 'NFL NETWORK') return 'NFL NETWORK';
    if (s === 'PRIME' || s === 'AMAZON' || s === 'AMAZON PRIME' || s === 'PRIME VIDEO') return 'PRIME VIDEO';
    if (s === 'NETFLIX') return 'NETFLIX';
    if (s === 'APPLE TV' || s === 'APPLE TV+' || s === 'APPLETV' || s === 'APPLETV+') return 'APPLE TV+';
    if (s === 'PEACOCK') return 'PEACOCK';
    if (s === 'PARAMOUNT+' || s === 'PARAMOUNT PLUS') return 'PARAMOUNT+';
    if (s === 'NBC SPORTS' || s === 'NBCSN') return 'NBC';
    if (s === 'SEC NETWORK' || s === 'SECN') return 'SECN';
    if (s === 'ACC NETWORK' || s === 'ACCN') return 'ACCN';
    if (s === 'BIG TEN NETWORK' || s === 'BTN') return 'BTN';
    if (s === 'CBS SPORTS NETWORK' || s === 'CBSSN') return 'CBSSN';
    if (s === 'ESPN2' || s === 'ESPNU' || s === 'ESPN+') return s;
    return s;
  }

  function expandBroadcastTokens(broadcasts) {
    const out = [];
    const seen = new Set();
    const push = (val) => {
      const norm = canonicalNetworkName(val);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    };
    for (const raw of (broadcasts || [])) {
      push(raw);
      for (const part of String(raw || '').split(/[\/,&]+/)) {
        push(part);
      }
    }
    return out;
  }

  function makeStreamingTarget(providerId, networkLabel = '') {
    const p = STREAMING_PROVIDERS[providerId];
    if (!p) return null;
    return {
      id: p.id,
      source: 'stream',
      name: p.name,
      webUrl: p.webUrl,
      androidPackage: p.androidPackage,
      networkLabel: networkLabel || p.name,
      isExternal: true
    };
  }

  function getGoogleTvApps() {
    return (googleTvMeta.apps && googleTvMeta.apps.length) ? googleTvMeta.apps : GOOGLE_TV_APPS;
  }

  function makeGoogleTvTarget(appId, networkLabel = '') {
    const apps = getGoogleTvApps();
    const app = apps.find(a => a.id === appId) || { id: appId, name: appId };
    const capNum = googleTvMeta.captureChannel?.number;
    return {
      id: app.id,
      appId: app.id,
      source: 'gtv',
      name: app.name,
      captureLabel: capNum !== undefined && capNum !== '' ? `Ch ${capNum}` : 'TV',
      networkLabel: networkLabel || app.name,
      isGoogleTv: true,
      isExternal: false
    };
  }

  function resolveStreamingFallback(nets) {
    const mode = streamingFallback || 'smart';
    if (mode === 'off') return null;

    const useGtv = mode === 'gtv' && googleTvMeta.configured;
    const makeTarget = (appId, net) => useGtv
      ? makeGoogleTvTarget(appId, net)
      : makeStreamingTarget(appId, net);

    for (const net of nets) {
      if (net === 'MLB.TV') return makeTarget('mlbtv', net);
      if (net === 'NETFLIX') return makeTarget('netflix', net);
      if (net === 'APPLE TV+') return makeTarget('appletv', net);
      if (net === 'PRIME VIDEO') return makeTarget('prime', net);
      if (net === 'PEACOCK') return makeTarget('peacock', net);
      if (net === 'PARAMOUNT+') return makeTarget('paramount', net);
      if (net === 'ESPN+') return makeTarget('espn', net);

      if (mode === 'yttv') {
        return makeStreamingTarget('yttv', net);
      }

      if (mode === 'network') {
        if (['ESPN', 'ESPN2', 'ESPNU', 'SECN', 'ACCN', 'ABC'].includes(net)) return makeStreamingTarget('espn', net);
        if (['FOX', 'FS1', 'FS2', 'BTN'].includes(net)) return makeStreamingTarget('foxsports', net);
        if (net === 'NBC') return makeStreamingTarget('nbcsports', net);
        if (net === 'CBS' || net === 'CBSSN') return makeStreamingTarget('paramount', net);
        return makeStreamingTarget('yttv', net);
      }

      // 'smart' and 'gtv' defaults: ESPN family -> ESPN, cable/broadcast -> YouTube TV
      if (['ESPN', 'ESPN2', 'ESPNU', 'SECN', 'ACCN'].includes(net)) {
        return makeTarget('espn', net);
      }
      if (['NBC', 'CBS', 'FOX', 'ABC', 'FS1', 'FS2', 'TNT', 'TBS', 'TRUTV', 'NFL NETWORK', 'MLB NETWORK', 'NBA TV', 'CBSSN', 'BTN', 'CW'].includes(net)) {
        return makeTarget('yttv', net);
      }
    }
    return null;
  }

  function launchStreamingTarget(target) {
    if (!target || !target.webUrl) return;
    if (window.FieldCastAndroid && typeof window.FieldCastAndroid.openStreamingApp === 'function') {
      try {
        window.FieldCastAndroid.openStreamingApp(target.androidPackage || '', target.webUrl);
        toastCb(`Launching ${target.name} — snap side-by-side and use +Graphics Delay to stay spoiler-free.`);
        return;
      } catch (err) {
        console.warn('[MediaController] Android app launch failed, falling back to browser:', err.message);
      }
    }

    const w = Math.min(1040, Math.max(680, Math.round(window.screen.availWidth * 0.55)));
    const h = Math.min(680, Math.max(460, Math.round(window.screen.availHeight * 0.65)));
    const popup = window.open(target.webUrl, 'fieldcast_streaming_companion', `width=${w},height=${h},resizable=yes,scrollbars=yes`);
    if (!popup) {
      window.open(target.webUrl, '_blank', 'noopener');
    } else {
      popup.focus?.();
    }
    toastCb(`Opened ${target.name} in companion window — use +Graphics Delay slider to sync.`);
  }

  function findConfiguredCaptureChannel() {
    const cap = googleTvMeta.captureChannel;
    if (!cap || !cap.channelId) return null;
    const all = getAllChannels();
    return all.find(ch => ch.source === cap.source && ch.id === cap.channelId)
      || all.find(ch => ch.id === cap.channelId)
      || (cap.number !== undefined && cap.number !== ''
        ? all.find(ch => ch.source === cap.source && String(ch.number) === String(cap.number))
        : null)
      || null;
  }

  function tuneCaptureChannel(requestedMode = null) {
    const ch = findConfiguredCaptureChannel();
    if (!ch) {
      openSettingsModal({ focusGoogleTv: true });
      toastCb('Select your HDMI Capture Channel (e.g. Channel 0) in Google TV Streamer settings first.');
      return false;
    }
    const alreadyPlaying = currentChannel && currentChannel.source === ch.source && currentChannel.id === ch.id;
    if (!alreadyPlaying) {
      tuneChannel(ch, requestedMode || (audioOnlyMode ? 'audio' : 'video'));
    }
    return true;
  }

  function updateRemoteOverlayButton() {
    if (!els.toggleRemoteOverlayBtn) return;
    const show = Boolean(googleTvMeta.configured);
    els.toggleRemoteOverlayBtn.classList.toggle('hidden', !show);
    els.toggleRemoteOverlayBtn.classList.toggle('active', remoteOverlayOpen);
    if (!show && remoteOverlayOpen) {
      setPlayerRemoteOverlay(false);
    }
  }

  function setPlayerRemoteOverlay(open) {
    remoteOverlayOpen = Boolean(open && googleTvMeta.configured);
    if (els.toggleRemoteOverlayBtn) {
      els.toggleRemoteOverlayBtn.classList.toggle('active', remoteOverlayOpen);
    }
    if (!els.playerRemoteOverlay) return;
    els.playerRemoteOverlay.classList.toggle('hidden', !remoteOverlayOpen);
    if (remoteOverlayOpen) {
      renderPlayerRemoteOverlay();
    }
  }

  function renderPlayerRemoteOverlay() {
    if (!els.playerRemoteOverlay || !googleTvMeta.configured) return;
    const quickApps = [
      { id: 'yttv', label: 'YTTV' },
      { id: 'espn', label: 'ESPN' },
      { id: 'mlbtv', label: 'MLB.TV' },
      { id: 'netflix', label: 'Netflix' },
      { id: 'prime', label: 'Prime' },
      { id: 'max', label: 'Max' }
    ];
    const hasMlbDirect = Boolean(currentGameContext?.sport === 'mlb' && currentGameContext?.mlbTv);
    const hasEspnDirect = Boolean(currentGameContext?.espnWatch?.tvUrl);
    const directBtnHtml = hasMlbDirect
      ? `<button class="mlbtv-feed-btn ${currentGameContext.mlbTv.isLive ? 'is-live' : ''} overlay-direct-btn" id="ovDirectGameBtn" title="Jump straight into ${escapeHtml(currentGameContext.shortName || 'MLB game')} on MLB.TV">${currentGameContext.mlbTv.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}⚡ MLB.TV Direct</button>`
      : (hasEspnDirect
        ? `<button class="mlbtv-feed-btn ${currentGameContext.espnWatch.isLive ? 'is-live' : ''} overlay-direct-btn" id="ovDirectGameBtn" title="Jump straight into ${escapeHtml(currentGameContext.shortName || 'game')} on ESPN">${currentGameContext.espnWatch.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}⚡ ${escapeHtml(currentGameContext.espnWatch.network || 'ESPN')} Direct</button>`
        : '');

    els.playerRemoteOverlay.innerHTML = `
      <div class="overlay-remote-head">
        <span>GTV REMOTE</span>
        <button class="overlay-close-btn" id="closeOverlayRemoteBtn" title="Hide remote">✕</button>
      </div>
      ${directBtnHtml}
      <div class="overlay-dpad">
        <span></span>
        <button class="remote-btn" data-ov-key="up" title="Up">▲</button>
        <span></span>
        <button class="remote-btn" data-ov-key="left" title="Left">◀</button>
        <button class="remote-btn dpad-ok" data-ov-key="ok" title="OK">OK</button>
        <button class="remote-btn" data-ov-key="right" title="Right">▶</button>
        <span></span>
        <button class="remote-btn" data-ov-key="down" title="Down">▼</button>
        <span></span>
      </div>
      <div class="overlay-nav-row">
        <button class="remote-btn" data-ov-key="back" title="Back">←</button>
        <button class="remote-btn" data-ov-key="home" title="Home">⌂</button>
        <button class="remote-btn" data-ov-key="play_pause" title="Play/Pause">⏯</button>
      </div>
      <div class="overlay-apps-row">
        ${quickApps.map(a => `<button class="remote-app-pill" data-ov-app="${a.id}" title="Launch ${a.label}">${a.label}</button>`).join('')}
      </div>
    `;
    document.getElementById('closeOverlayRemoteBtn')?.addEventListener('click', () => setPlayerRemoteOverlay(false));
    document.getElementById('ovDirectGameBtn')?.addEventListener('click', () => {
      if (hasMlbDirect) launchMlbTvFeed(currentGameContext);
      else if (hasEspnDirect) launchEspnWatchGame(currentGameContext);
    });
    els.playerRemoteOverlay.querySelectorAll('[data-ov-key]').forEach(btn => {
      btn.addEventListener('click', () => sendStreamerKey(btn.dataset.ovKey, btn));
    });
    els.playerRemoteOverlay.querySelectorAll('[data-ov-app]').forEach(btn => {
      btn.addEventListener('click', () => {
        const appId = btn.dataset.ovApp;
        if (appId === 'mlbtv' && hasMlbDirect) launchMlbTvFeed(currentGameContext);
        else if (appId === 'espn' && hasEspnDirect) launchEspnWatchGame(currentGameContext);
        else launchOnStreamer(appId, true);
      });
    });
  }

  async function launchOnStreamer(appId, autoTuneCapture = true, requestedMode = null, opts = {}) {
    if (!googleTvMeta.configured) {
      openSettingsModal({ focusGoogleTv: true });
      toastCb('Enter your Google TV Streamer IP address in Tuners & Lab first.');
      return false;
    }

    const network = String(opts.network || '').trim();
    const customUrl = String(opts.url || '').trim();
    const app = getGoogleTvApps().find(a => a.id === appId);
    const appName = app ? app.name : (appId || network || 'Google TV');

    // Immediately tune Capture Channel (e.g. Ch 0) so the user watches the app open live
    if (autoTuneCapture && googleTvMeta.captureChannel?.channelId) {
      const ch = findConfiguredCaptureChannel();
      if (ch) {
        const alreadyPlaying = currentChannel && currentChannel.source === ch.source && currentChannel.id === ch.id;
        if (!alreadyPlaying) {
          tuneChannel(ch, requestedMode || (audioOnlyMode ? 'audio' : 'video'));
        }
      }
    }

    // If popped out in floating PiP, open the mini remote overlay right on the video
    if (isPip) {
      setPlayerRemoteOverlay(true);
    }

    toastCb(customUrl
      ? 'Opening deep-link URL on Google TV Streamer...'
      : `Launching ${network ? `${network} (${appName})` : appName} on Google TV Streamer...`);
    try {
      const res = await fetch('/api/streamer/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId, network, url: customUrl })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Launch failed (HTTP ${res.status})`);
      }
      if (data.needsInstall) {
        toastCb(`${data.appName || appName} isn't installed — opened Google Play Store on your Streamer! Press OK once to install.`);
        return true;
      }
      toastCb(data.deepLinked
        ? `⚡ Direct-tuned ${network || data.appName || appName} on Google TV Streamer`
        : `Launched ${data.appName || appName} on Google TV Streamer`);
      return true;
    } catch (err) {
      toastCb(`Streamer error: ${err.message}`);
      return false;
    }
  }

  async function readJsonSafe(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      const statusLabel = res.status ? `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}` : 'Invalid response';
      if (res.status === 504) {
        throw new Error(`${statusLabel} — reverse proxy timed out while probing the Streamer. Wait a moment if it is still rebooting and retry.`);
      }
      throw new Error(`${statusLabel} — server or proxy returned a non-JSON response.`);
    }
  }

  async function sendStreamerKey(key, btnEl = null) {
    if (!googleTvMeta.configured) {
      openSettingsModal({ focusGoogleTv: true });
      return;
    }
    if (btnEl) btnEl.classList.add('sending');
    try {
      const res = await fetch('/api/streamer/key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Key '${key}' failed`);
      }
    } catch (err) {
      toastCb(`Remote error: ${err.message}`);
    } finally {
      if (btnEl) setTimeout(() => btnEl.classList.remove('sending'), 130);
    }
  }

  async function sendStreamerText() {
    const input = document.getElementById('streamerTextInput');
    const text = (input?.value || '').trim();
    if (!text) return;
    // If user pasted a URL and pressed Enter, launch it as a deep-link automatically
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      const ok = await launchOnStreamer('', true, null, { url: text });
      if (ok && input) input.value = '';
      return;
    }
    try {
      const res = await fetch('/api/streamer/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Text input failed');
      }
      if (input) input.value = '';
      toastCb(`Sent "${text}" to Google TV`);
    } catch (err) {
      toastCb(`Remote text error: ${err.message}`);
    }
  }

  function syncGoogleTvModeUi() {
    const mode = els.cfgGoogleTvMode?.value || 'atv';
    const isAtv = mode === 'atv';
    els.atvRemotePairBox?.classList.toggle('hidden', !isAtv);
    els.adbModeControls?.classList.toggle('hidden', isAtv);
    document.querySelectorAll('.adb-only-btn').forEach(b => b.classList.toggle('hidden', isAtv));
    if (els.testGoogleTvBtn) {
      els.testGoogleTvBtn.textContent = isAtv ? 'Test Remote' : 'Test ADB';
    }
    if (els.cfgGoogleTvHostLabel) {
      els.cfgGoogleTvHostLabel.textContent = isAtv
        ? 'Google TV Streamer IP Address'
        : 'Google TV Streamer IP:Port (Wireless Debugging or :5555)';
    }
    if (els.cfgGoogleTvHost) {
      els.cfgGoogleTvHost.placeholder = isAtv ? '192.168.1.75' : '192.168.1.75:38421 or 192.168.1.75';
    }
  }

  async function startAtvPairing() {
    const host = (els.cfgGoogleTvHost?.value || '').trim();
    const statusEl = els.atvPairStatus;
    if (!host) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = '✕ Enter your Google TV Streamer IP address first (e.g. 192.168.1.75).';
      }
      els.cfgGoogleTvHost?.focus();
      return;
    }
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = 'Connecting to port 6467 to display pairing code on your TV...';
    }
    try {
      const res = await fetch('/api/streamer/atv/pair/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not start TV Remote pairing');
      }
      if (statusEl) {
        statusEl.className = 'conn-status ok';
        statusEl.textContent = `✓ ${data.message || 'Check your TV (Channel 0) for the 6-character code, type it above, and click 2. Confirm Code.'}`;
      }
      if (els.cfgAtvPairCode) {
        els.cfgAtvPairCode.value = '';
        els.cfgAtvPairCode.focus();
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function confirmAtvPairing() {
    const code = (els.cfgAtvPairCode?.value || '').trim();
    const statusEl = els.atvPairStatus;
    if (!code) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = '✕ Type the 6-character code shown on your TV first.';
      }
      els.cfgAtvPairCode?.focus();
      return;
    }
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = 'Confirming pairing code with Google TV...';
    }
    try {
      const res = await fetch('/api/streamer/atv/pair/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Pairing confirmation failed');
      }
      if (els.cfgGoogleTvHost && data.hostIp) {
        els.cfgGoogleTvHost.value = data.hostIp;
      }
      if (els.cfgGoogleTvMode) {
        els.cfgGoogleTvMode.value = 'atv';
        syncGoogleTvModeUi();
      }
      if (els.cfgAtvPairCode) els.cfgAtvPairCode.value = '';
      if (statusEl) {
        statusEl.className = 'conn-status ok';
        statusEl.textContent = `✓ ${data.message || 'Paired permanently over Android TV Remote v2 (port 6466)!'}`;
      }
      const mainStatus = document.getElementById('statusGoogleTv');
      if (mainStatus) {
        mainStatus.className = 'conn-status ok';
        mainStatus.textContent = `✓ Paired permanently to ${data.serverName || 'Google TV'} (${data.target}) — survives reboots!`;
      }
      toastCb('Google TV Streamer paired permanently via Android TV Remote v2!');
      loadChannels();
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function pairGoogleTv() {
    const host = (els.cfgGoogleTvHost?.value || '').trim();
    const pairPort = (els.cfgGoogleTvPairPort?.value || '').trim();
    const code = (els.cfgGoogleTvPairCode?.value || '').trim();
    const statusEl = els.pairGoogleTvStatus;
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = 'Pairing with Google TV...';
    }
    try {
      const res = await fetch('/api/streamer/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, pairPort, code })
      });
      const data = await readJsonSafe(res);
      if (data.ok) {
        if (data.discoveredTarget && els.cfgGoogleTvHost) {
          els.cfgGoogleTvHost.value = data.discoveredTarget;
        }
        if (statusEl) {
          statusEl.className = 'conn-status ok';
          statusEl.textContent = data.discoveredTarget
            ? `✓ Paired & auto-discovered ${data.discoveredTarget}! Click Test ADB or Save.`
            : `✓ ${data.message || 'Paired!'} Now enter the Wireless debugging IP:Port (or click Discover), then Test ADB.`;
        }
      } else if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${data.error || 'Pairing failed'}`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function discoverGoogleTv() {
    const statusEl = document.getElementById('statusGoogleTv');
    const hostVal = (els.cfgGoogleTvHost?.value || '').trim();
    const hostIp = hostVal.replace(/:\d+$/, '');
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = hostIp
        ? `Checking attached ADB, mDNS, and scanning ${hostIp} (up to 15s)...`
        : 'Checking attached ADB and LAN mDNS for Wireless Debugging devices...';
    }
    try {
      const qs = hostVal ? `?host=${encodeURIComponent(hostVal)}` : '';
      const res = await fetch(`/api/streamer/discover${qs}`);
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Discovery failed');
      }
      const connects = data.connectTargets || [];
      const pairings = data.pairingTargets || [];

      if (pairings.length && els.cfgGoogleTvPairPort && !els.cfgGoogleTvPairPort.value.trim()) {
        els.cfgGoogleTvPairPort.value = String(pairings[0].port);
      }

      if (!connects.length) {
        if (statusEl) {
          statusEl.className = 'conn-status err';
          statusEl.textContent = data.diagnostic
            ? `✕ ${data.diagnostic}`
            : hostIp
              ? `✕ No active ADB port found on ${hostIp} via mDNS or TCP scan. Check that Wireless debugging is ON in Developer Options.`
              : '✕ No Wireless Debugging devices seen via mDNS. Enter your Streamer IP (e.g. 192.168.1.75) in the field below and click Discover again to run a direct TCP port scan!';
        }
        return;
      }

      // Prefer matching current IP if user already typed one
      const chosen = connects.find(d => hostIp && d.ip === hostIp) || connects[0];
      if (els.cfgGoogleTvHost) {
        els.cfgGoogleTvHost.value = chosen.target;
      }
      const viaLabel = chosen.via === 'tcp-scan'
        ? 'direct TCP port scan'
        : chosen.via === 'attached'
          ? 'active ADB session'
          : 'mDNS';
      if (statusEl) {
        statusEl.className = 'conn-status ok';
        if (connects.length === 1) {
          statusEl.textContent = `✓ Found ${chosen.target} via ${viaLabel}! Click Test ADB or Save.`;
        } else {
          statusEl.innerHTML = `✓ Found ${connects.length} targets: ` + connects.map(d =>
            `<button type="button" class="ch-btn" data-pick-gtv="${escapeHtml(d.target)}" style="margin-left:4px;">${escapeHtml(d.target)}</button>`
          ).join('');
          statusEl.querySelectorAll('[data-pick-gtv]').forEach(btn => {
            btn.addEventListener('click', () => {
              if (els.cfgGoogleTvHost) els.cfgGoogleTvHost.value = btn.dataset.pickGtv;
              toastCb(`Selected ${btn.dataset.pickGtv} — click Test ADB or Save.`);
            });
          });
        }
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function enableGoogleTvTcpip5555() {
    const host = (els.cfgGoogleTvHost?.value || '').trim();
    const statusEl = document.getElementById('statusGoogleTv');
    if (!host) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = '✕ Enter your Google TV Streamer IP (or IP:Port) first.';
      }
      return;
    }
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = 'Switching Streamer ADB to fixed port 5555...';
    }
    try {
      // Automatically turn on the auto-re-enable watchdog checkbox when user explicitly requests :5555
      if (els.cfgGoogleTvKeep5555) els.cfgGoogleTvKeep5555.checked = true;
      const res = await fetch('/api/streamer/tcpip5555', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, keepTcpip5555: true })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed enabling port 5555');
      }
      if (els.cfgGoogleTvHost && data.target) {
        els.cfgGoogleTvHost.value = data.target;
      }
      if (statusEl) {
        statusEl.className = 'conn-status ok';
        statusEl.textContent = data.alreadyOn5555
          ? `✓ Already connected on ${data.target} (auto-re-enable after reboot enabled). Click Save!`
          : `✓ Switched Streamer to ${data.target} & enabled auto-re-enable watchdog. Click Save!`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function unlockGoogleTvDeepLinks() {
    const host = (els.cfgGoogleTvHost?.value || googleTvMeta.host || '').trim();
    const statusEl = document.getElementById('unlockDeepLinksStatus');
    if (!host) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = '✕ Enter your Google TV Streamer IP address above first.';
      }
      return;
    }
    if (statusEl) {
      statusEl.className = 'conn-status';
      statusEl.textContent = 'Unlocking Android 14 app-link domains on Streamer (one-time, permanent)...';
    }
    try {
      const res = await fetch('/api/streamer/unlock-deeplinks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed unlocking Android 14 app links (ensure Wireless Debugging is temporarily enabled)');
      }
      if (statusEl) {
        statusEl.className = 'conn-status ok';
        statusEl.textContent = `✓ ${data.message || 'Unlocked!'} You can now turn Wireless Debugging back off.`;
      }
      toastCb('Unlocked Android 14 deep-links on Google TV Streamer!');
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  function updateAdbHelperSettingsUi(data, customMsg = '', statusClass = '') {
    if (els.adbHelperBadge) {
      if (data && data.reachable && data.hasWriteSecureSettings) {
        els.adbHelperBadge.textContent = `ACTIVE v${data.version || '1.9.0'}`;
        els.adbHelperBadge.className = 'adb-helper-pill ok';
      } else if (data && data.installed && !data.hasWriteSecureSettings) {
        els.adbHelperBadge.textContent = 'Needs Permission';
        els.adbHelperBadge.className = 'adb-helper-pill warn';
      } else if (data && data.installed) {
        els.adbHelperBadge.textContent = 'Installed (Starting)';
        els.adbHelperBadge.className = 'adb-helper-pill warn';
      } else if (data && data.checked) {
        els.adbHelperBadge.textContent = 'Not Installed';
        els.adbHelperBadge.className = 'adb-helper-pill';
      } else {
        els.adbHelperBadge.textContent = 'Not checked';
        els.adbHelperBadge.className = 'adb-helper-pill';
      }
    }
    if (els.adbHelperStatus && customMsg !== null) {
      els.adbHelperStatus.className = `conn-status${statusClass ? ' ' + statusClass : ''}`;
      els.adbHelperStatus.textContent = customMsg;
    }
  }

  async function checkAdbHelperStatus(showFeedback = false, opts = {}) {
    const host = (opts.fromSettings ? els.cfgGoogleTvHost?.value : '') || googleTvMeta.host || els.cfgGoogleTvHost?.value || '';
    const cleanHost = String(host).trim();
    if (!cleanHost) {
      if (showFeedback) {
        updateAdbHelperSettingsUi(null, '✕ Enter your Google TV Streamer IP address above first.', 'err');
      }
      return null;
    }
    if (streamerHelperChecking) return streamerHelperStatus;
    streamerHelperChecking = true;
    if (showFeedback) {
      updateAdbHelperSettingsUi(streamerHelperStatus, 'Checking FieldCast ADB Helper on Streamer (:8765)...', '');
    }
    try {
      const checkAdbFlag = opts.checkAdb ? '1' : '0';
      const res = await fetch(`/api/streamer/helper-status?host=${encodeURIComponent(cleanHost)}&checkAdb=${checkAdbFlag}`);
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Helper check failed');
      }
      streamerHelperStatus = { ...data, checked: true };
      if (data.reachable && data.hasWriteSecureSettings) {
        const portInfo = data.adbTlsPort > 0
          ? ` · Live ADB port :${data.adbTlsPort}`
          : (data.adbTcpPort > 0 ? ` · TCP :${data.adbTcpPort}` : '');
        const msg = `✓ Helper v${data.version || '1.9.0'} running on :${data.bridgePort} · WRITE_SECURE_SETTINGS granted · Wireless ADB ${data.adbWifiEnabled === 1 ? 'ON' : 'OFF'}${portInfo}`;
        updateAdbHelperSettingsUi(streamerHelperStatus, msg, 'ok');
        if (showFeedback) toastCb(msg);
      } else if (data.installed) {
        const msg = data.hasWriteSecureSettings
          ? 'Helper is installed with WRITE_SECURE_SETTINGS, but bridge :8765 is starting — click Install / Update to restart service.'
          : 'Helper is installed, but WRITE_SECURE_SETTINGS is not granted yet — click Install / Update ADB Helper to grant it automatically.';
        updateAdbHelperSettingsUi(streamerHelperStatus, msg, 'err');
        if (showFeedback) toastCb(msg);
      } else {
        const msg = 'ADB Helper App is not installed on your Streamer yet — click "Install / Update ADB Helper (1-Click)" to install it now.';
        updateAdbHelperSettingsUi(streamerHelperStatus, showFeedback ? msg : '', '');
        if (showFeedback) toastCb(msg);
      }
      renderStreamerRemote();
      return streamerHelperStatus;
    } catch (err) {
      if (streamerHelperStatus === null) streamerHelperStatus = { checked: true, reachable: false, installed: false };
      if (showFeedback) {
        updateAdbHelperSettingsUi(streamerHelperStatus, `✕ ${err.message}`, 'err');
        toastCb(`Helper status error: ${err.message}`);
      }
      renderStreamerRemote();
      return null;
    } finally {
      streamerHelperChecking = false;
    }
  }

  async function installAdbHelper(opts = {}) {
    if (streamerHelperInstalling) return false;
    const host = (opts.fromSettings ? els.cfgGoogleTvHost?.value : '') || googleTvMeta.host || els.cfgGoogleTvHost?.value || '';
    const cleanHost = String(host).trim();
    if (!cleanHost) {
      updateAdbHelperSettingsUi(null, '✕ Enter your Google TV Streamer IP address above first.', 'err');
      toastCb('Enter your Google TV Streamer IP address in Tuners & Lab first.');
      return false;
    }
    streamerHelperInstalling = true;
    if (els.installAdbHelperBtn) els.installAdbHelperBtn.disabled = true;
    updateAdbHelperSettingsUi(streamerHelperStatus, 'Installing FieldCast ADB Helper APK over ADB, granting WRITE_SECURE_SETTINGS & starting keep-alive service...', '');
    toastCb('Installing FieldCast ADB Helper on your Google TV Streamer (takes ~5 seconds)...');
    renderStreamerRemote();
    try {
      const res = await fetch('/api/streamer/install-helper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: cleanHost })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed installing ADB Helper App');
      }
      streamerHelperStatus = {
        checked: true,
        installed: true,
        reachable: Boolean(data.reachable),
        hasWriteSecureSettings: Boolean(data.grantedWriteSecureSettings),
        adbWifiEnabled: data.bridge?.adbWifiEnabled ?? 1,
        adbTlsPort: data.bridge?.adbTlsPort || 0,
        adbTcpPort: data.bridge?.adbTcpPort || 0,
        bridgePort: data.bridgePort || 8765,
        version: data.bridge?.version || '1.9.0'
      };
      const okMsg = `✓ ${data.message || 'FieldCast ADB Helper installed & running!'}`;
      updateAdbHelperSettingsUi(streamerHelperStatus, okMsg, 'ok');
      toastCb(okMsg);
      return true;
    } catch (err) {
      updateAdbHelperSettingsUi(streamerHelperStatus, `✕ ${err.message}`, 'err');
      toastCb(`ADB Helper install failed: ${err.message}`);
      return false;
    } finally {
      streamerHelperInstalling = false;
      if (els.installAdbHelperBtn) els.installAdbHelperBtn.disabled = false;
      renderStreamerRemote();
    }
  }

  async function wakeAdbViaHelper() {
    const host = (els.cfgGoogleTvHost?.value || googleTvMeta.host || '').trim();
    if (!host) {
      updateAdbHelperSettingsUi(null, '✕ Enter your Google TV Streamer IP address above first.', 'err');
      return;
    }
    updateAdbHelperSettingsUi(streamerHelperStatus, 'Sending reset & re-enable signal to Helper App (:8765)...', '');
    try {
      const res = await fetch('/api/streamer/helper-enable-adb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, toggle: true })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || data.message || 'Helper bridge did not respond');
      }
      streamerHelperStatus = {
        ...data,
        checked: true,
        installed: true,
        reachable: true
      };
      const portMsg = data.adbTlsPort > 0 ? ` (live port :${data.adbTlsPort})` : '';
      const msg = `✓ Wireless Debugging re-enabled via Helper App${portMsg}!`;
      updateAdbHelperSettingsUi(streamerHelperStatus, msg, 'ok');
      toastCb(msg);
      renderStreamerRemote();
    } catch (err) {
      updateAdbHelperSettingsUi(streamerHelperStatus, `✕ ${err.message}`, 'err');
      toastCb(`Wake ADB failed: ${err.message}`);
    }
  }

  function findBoundChannel(netUpper, allChannels) {
    const entry = Object.entries(networkBindings || {}).find(
      ([k]) => canonicalNetworkName(k) === netUpper
    );
    if (!entry || !entry[1]) return null;
    const binding = entry[1];
    if (binding.source === 'gtv') {
      return makeGoogleTvTarget(binding.channelId, entry[0]);
    }
    if (binding.source === 'stream') {
      return makeStreamingTarget(binding.channelId, entry[0]);
    }
    return allChannels.find(ch =>
      ch.source === binding.source && ch.id === binding.channelId
    ) || allChannels.find(ch =>
      binding.channelId && ch.id === binding.channelId
    ) || allChannels.find(ch =>
      binding.number && ch.source === binding.source && String(ch.number) === String(binding.number)
    ) || null;
  }

  async function loadChannels() {
    try {
      const res = await fetch('/api/media/channels');
      if (!res.ok) return;
      const data = await res.json();
      sourceMeta = data.sources || {};
      channelsBySource = {
        jellyfin: sourceMeta.jellyfin?.channels || [],
        plex: sourceMeta.plex?.channels || [],
        hdhomerun: [
          ...(sourceMeta.hdhomerun?.channels || []),
          ...(sourceMeta.m3u?.channels || [])
        ],
        presets: sourceMeta.presets?.channels || []
      };
      networkBindings = data.networkBindings || {};
      streamingFallback = data.streamingFallback || 'smart';
      googleTvMeta = data.googleTv || { configured: false, adbAvailable: false, host: '', captureChannel: null, deepLinks: {}, defaultDeepLinks: {}, liveChannels: [], apps: [] };
      updateRemoteOverlayButton();

      // Auto-select first configured tab with channels if default Jellyfin is empty
      if (activeSourceTab === 'jellyfin' && !sourceMeta.jellyfin?.configured) {
        if (sourceMeta.plex?.configured) activeSourceTab = 'plex';
        else if (sourceMeta.hdhomerun?.configured || sourceMeta.m3u?.configured) activeSourceTab = 'hdhomerun';
        else if (googleTvMeta.configured) activeSourceTab = 'streamer';
        else activeSourceTab = 'direct';
        document.querySelectorAll('.source-tab').forEach(b => b.classList.toggle('active', b.dataset.source === activeSourceTab));
      }

      renderChannelPicker();
      onChannelsUpdatedCb();
    } catch (err) {
      console.warn('[MediaController] Failed loading channels:', err.message);
    }
  }

  function makeMlbTvDirectTarget(game, feed = null) {
    const mlbTv = game?.mlbTv;
    if (!mlbTv) return null;
    const directUrl = feed?.url || mlbTv.liveUrl || mlbTv.gameUrl || STREAMING_PROVIDERS.mlbtv.webUrl;
    const label = feed
      ? `MLB.TV · ${feed.callSign || feed.name}`
      : (mlbTv.isLive ? 'MLB.TV Live' : 'MLB.TV');
    if (googleTvMeta.configured) {
      return {
        ...makeGoogleTvTarget('mlbtv', 'MLB.TV'),
        name: label,
        directUrl,
        isLiveFeed: Boolean(feed ? feed.isLive : mlbTv.isLive),
        isMlbTv: true
      };
    }
    return {
      ...makeStreamingTarget('mlbtv', 'MLB.TV'),
      name: label,
      webUrl: directUrl,
      directUrl,
      isLiveFeed: Boolean(feed ? feed.isLive : mlbTv.isLive),
      isMlbTv: true
    };
  }

  function makeEspnWatchDirectTarget(game) {
    const ew = game?.espnWatch;
    if (!ew || !ew.tvUrl) return null;
    const netLabel = ew.network || 'ESPN';
    const label = ew.isLive ? `${netLabel} Direct` : `${netLabel} Watch`;
    if (googleTvMeta.configured) {
      return {
        ...makeGoogleTvTarget('espn', netLabel),
        name: label,
        directUrl: ew.tvUrl,
        webUrl: ew.webUrl || STREAMING_PROVIDERS.espn.webUrl,
        isLiveFeed: Boolean(ew.isLive),
        isEspnDirect: true
      };
    }
    return {
      ...makeStreamingTarget('espn', netLabel),
      name: label,
      webUrl: ew.webUrl || STREAMING_PROVIDERS.espn.webUrl,
      directUrl: ew.webUrl || STREAMING_PROVIDERS.espn.webUrl,
      isLiveFeed: Boolean(ew.isLive),
      isEspnDirect: true
    };
  }

  function launchEspnWatchGame(game, mode = null) {
    const g = game || currentGameContext;
    const ew = g?.espnWatch;
    if (!ew) {
      if (googleTvMeta.configured) return launchOnStreamer('espn', true, mode, { network: 'ESPN' });
      launchStreamingTarget(STREAMING_PROVIDERS.espn);
      return true;
    }
    const label = `${ew.network || 'ESPN'} · ${g?.shortName || ew.title || 'Live Game'}`;
    if (googleTvMeta.configured) {
      switchSourceTab('streamer');
      toastCb(`Opening ${label} directly in ESPN on Google TV Streamer...`);
      return launchOnStreamer('espn', true, mode, { network: ew.network || 'ESPN', url: ew.tvUrl });
    }
    launchStreamingTarget({
      ...STREAMING_PROVIDERS.espn,
      name: label,
      webUrl: ew.webUrl || STREAMING_PROVIDERS.espn.webUrl
    });
    return true;
  }

  function launchMlbTvFeed(game, feedOrSide = null, mode = null) {
    const g = game || currentGameContext;
    const mlbTv = g?.mlbTv;
    let chosenFeed = null;
    if (feedOrSide && typeof feedOrSide === 'object') {
      chosenFeed = feedOrSide;
    } else if (typeof feedOrSide === 'string' && mlbTv?.feeds?.length) {
      chosenFeed = mlbTv.feeds.find(f => f.homeAway === feedOrSide && f.language === 'en')
        || mlbTv.feeds.find(f => f.homeAway === feedOrSide)
        || mlbTv.feeds.find(f => f.id === feedOrSide)
        || null;
    }
    const directUrl = chosenFeed?.url || mlbTv?.liveUrl || mlbTv?.gameUrl || STREAMING_PROVIDERS.mlbtv.webUrl;
    const feedDesc = chosenFeed ? `${chosenFeed.name} (${chosenFeed.homeAway || 'TV'})` : (g?.shortName || 'MLB.TV');

    if (googleTvMeta.configured) {
      switchSourceTab('streamer');
      toastCb(`Opening ${feedDesc} directly in MLB.TV on Google TV Streamer...`);
      return launchOnStreamer('mlbtv', true, mode, { network: 'MLB.TV', url: directUrl });
    }
    launchStreamingTarget({
      ...STREAMING_PROVIDERS.mlbtv,
      name: `MLB.TV · ${feedDesc}`,
      webUrl: directUrl
    });
    return true;
  }

  function isLiveAutoTuneArmed(gameId) {
    return Boolean(armedLiveAutoTune && String(armedLiveAutoTune.gameId) === String(gameId));
  }

  function toggleLiveAutoTune(game, preferredSide = null) {
    const g = game || currentGameContext;
    if (!g?.id) return false;
    if (isLiveAutoTuneArmed(g.id)) {
      armedLiveAutoTune = null;
      toastCb(`Cancelled auto-tune for ${g.shortName || 'game'}.`);
      renderChannelPicker();
      return false;
    }
    if (g.mlbTv?.isLive) {
      launchMlbTvFeed(g, preferredSide);
      return false;
    }
    if (g.espnWatch?.isLive) {
      launchEspnWatchGame(g);
      return false;
    }
    if (g.status?.state === 'in') {
      tuneMatchingChannel(g.broadcasts || currentGameBroadcasts, null, g);
      return false;
    }
    armedLiveAutoTune = {
      gameId: String(g.id),
      preferredSide,
      shortName: g.shortName || g.name || 'game'
    };
    toastCb(`Armed auto-tune for ${armedLiveAutoTune.shortName} — will launch automatically the moment the game goes live!`);
    renderChannelPicker();
    return true;
  }

  // Backward-compatible aliases
  const isMlbTvAutoTuneArmed = isLiveAutoTuneArmed;
  const toggleMlbTvAutoTune = toggleLiveAutoTune;

  function updateGameBroadcasts(broadcasts, game = null) {
    currentGameBroadcasts = Array.isArray(broadcasts) ? broadcasts : [];
    if (game !== undefined) {
      currentGameContext = game || null;
    }
    // Check if an armed pregame game just went live (MLB.TV MEDIA_ON, ESPN Watch LIVE, or game state === 'in')!
    if (armedLiveAutoTune && game && String(game.id) === armedLiveAutoTune.gameId) {
      const armed = armedLiveAutoTune;
      if (game.mlbTv?.isLive) {
        armedLiveAutoTune = null;
        toastCb(`⚡ ${armed.shortName} MLB.TV feed is LIVE! Launching direct game feed now...`);
        launchMlbTvFeed(game, armed.preferredSide);
      } else if (game.espnWatch?.isLive) {
        armedLiveAutoTune = null;
        toastCb(`⚡ ${armed.shortName} is LIVE on ${game.espnWatch.network || 'ESPN'}! Launching direct stream now...`);
        launchEspnWatchGame(game);
      } else if (game.status?.state === 'in') {
        armedLiveAutoTune = null;
        toastCb(`⚡ ${armed.shortName} just went LIVE! Tuning broadcast now...`);
        tuneMatchingChannel(currentGameBroadcasts, null, game);
      }
    }
    if (remoteOverlayOpen) renderPlayerRemoteOverlay();
    renderChannelPicker();
  }

  function hasDirectChannelUrlForNetwork(net) {
    const canon = canonicalNetworkName(net);
    if (!canon) return '';
    const customEntry = Object.entries(googleTvMeta.deepLinks || {}).find(
      ([k, v]) => v && canonicalNetworkName(k) === canon
    );
    if (customEntry) return customEntry[1];
    const defEntry = Object.entries(googleTvMeta.defaultDeepLinks || {}).find(
      ([k, v]) => v && canonicalNetworkName(k) === canon
    );
    return defEntry ? defEntry[1] : '';
  }

  function findBestMatchForBroadcasts(broadcasts, game = null) {
    const targetGame = game || currentGameContext;
    const nets = expandBroadcastTokens(broadcasts);
    const all = getAllChannels();

    // 1. User-saved network bindings always win (local tuner, Google TV Streamer, OR streaming app)
    for (const net of nets) {
      const bound = findBoundChannel(net, all);
      if (bound) {
        if ((bound.appId === 'mlbtv' || bound.id === 'mlbtv') && targetGame?.mlbTv) {
          return {
            ...bound,
            directUrl: targetGame.mlbTv.liveUrl || targetGame.mlbTv.gameUrl,
            webUrl: targetGame.mlbTv.liveUrl || targetGame.mlbTv.gameUrl,
            isLiveFeed: Boolean(targetGame.mlbTv.isLive),
            isMlbTv: true
          };
        }
        if ((bound.appId === 'espn' || bound.id === 'espn') && targetGame?.espnWatch?.tvUrl) {
          return {
            ...bound,
            directUrl: bound.isGoogleTv ? targetGame.espnWatch.tvUrl : targetGame.espnWatch.webUrl,
            webUrl: targetGame.espnWatch.webUrl,
            isLiveFeed: Boolean(targetGame.espnWatch.isLive),
            isEspnDirect: true
          };
        }
        if (bound.isGoogleTv && (bound.appId === 'yttv' || bound.id === 'yttv')) {
          const directChUrl = hasDirectChannelUrlForNetwork(net);
          if (directChUrl) return { ...bound, directUrl: directChUrl, isDirectChannel: true };
        }
        return bound;
      }
    }

    // 2. Auto-detected local tuner networkTag (includes US FCC affiliate callsign lookup)
    for (const net of nets) {
      const match = all.find(ch => ch.networkTag && canonicalNetworkName(ch.networkTag) === net);
      if (match) return match;
    }

    // 3. Local channel name match (avoiding news spinoffs like CNBC/MSNBC/Fox News)
    for (const net of nets) {
      const match = all.find(ch => {
        const up = String(ch.name || '').toUpperCase();
        if (/\b(CNBC|MSNBC|FOX NEWS|FOX BUSINESS|CBS NEWS|ABC NEWS)\b/.test(up)) return false;
        return up.includes(net);
      });
      if (match) return match;
    }

    // 4. For MLB games with live/scheduled MLB.TV feeds, link directly to the game feed
    if (targetGame?.sport === 'mlb' && targetGame?.mlbTv) {
      const fallback = resolveStreamingFallback(nets);
      // Use direct MLB.TV feed unless a national exclusive network (ESPN/FOX/TBS/Apple TV+/Prime) was explicitly matched
      if (!fallback || fallback.appId === 'mlbtv' || fallback.id === 'mlbtv') {
        return makeMlbTvDirectTarget(targetGame);
      }
      if ((fallback.appId === 'espn' || fallback.id === 'espn') && targetGame?.espnWatch?.tvUrl) {
        return makeEspnWatchDirectTarget(targetGame);
      }
      return fallback;
    }

    // 5. Streaming service / Google TV Streamer fallback — upgrade ESPN to direct game stream & YTTV to direct channel URL
    const fallback = nets.length ? resolveStreamingFallback(nets) : null;
    if (targetGame?.espnWatch?.tvUrl && (!fallback || fallback.appId === 'espn' || fallback.id === 'espn')) {
      return makeEspnWatchDirectTarget(targetGame);
    }
    if (fallback?.isGoogleTv && (fallback.appId === 'yttv' || fallback.id === 'yttv')) {
      const directChUrl = hasDirectChannelUrlForNetwork(fallback.networkLabel || nets[0]);
      if (directChUrl) {
        return {
          ...fallback,
          name: `${fallback.networkLabel || 'YTTV'} Direct`,
          directUrl: directChUrl,
          isDirectChannel: true
        };
      }
    }
    return fallback;
  }

  function tuneMatchingChannel(broadcasts, mode = null, game = null) {
    const match = findBestMatchForBroadcasts(broadcasts, game);
    if (match) {
      if (match.isGoogleTv || match.source === 'gtv') {
        switchSourceTab('streamer');
        launchOnStreamer(match.appId || match.id, true, mode, {
          network: match.networkLabel || '',
          url: match.directUrl || ''
        });
        return true;
      }
      if (match.isExternal || match.source === 'stream') {
        launchStreamingTarget(match);
        return true;
      }
      tuneChannel(match, mode || (audioOnlyMode ? 'audio' : 'video'));
      return true;
    }
    const primaryNet = expandBroadcastTokens(broadcasts)[0] || (broadcasts?.[0] || 'this network');
    openSettingsModal({ focusNetwork: primaryNet });
    toastCb(`No channel or streaming app mapped for ${primaryNet} — choose one below and Save.`);
    return false;
  }

  async function pinChannelToNetwork(networkName, channel) {
    const netKey = BINDABLE_NETWORKS.find(n => canonicalNetworkName(n) === canonicalNetworkName(networkName)) || networkName;
    const existing = findBoundChannel(canonicalNetworkName(netKey), getAllChannels());
    const unpin = existing && existing.id === channel.id && existing.source === channel.source;
    const bindingValue = unpin
      ? null
      : { source: channel.source, channelId: channel.id, number: channel.number || '', name: channel.name };

    try {
      const res = await fetch('/api/media/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ networkBindings: { [netKey]: bindingValue } })
      });
      if (!res.ok) throw new Error('Save failed');
      const data = await res.json();
      networkBindings = data.config?.networkBindings || {};
      renderChannelPicker();
      onChannelsUpdatedCb();
      toastCb(unpin
        ? `Cleared ${netKey} channel mapping (back to auto-detect).`
        : `Mapped ${netKey} → ${channel.number ? channel.number + ' ' : ''}${channel.name}`
      );
    } catch (err) {
      toastCb(`Failed to save ${netKey} mapping: ${err.message}`);
    }
  }

  function renderStreamerRemote() {
    if (!els.streamerRemotePane) return;

    if (!googleTvMeta.configured) {
      els.streamerRemotePane.innerHTML = `
        <div class="source-unconfigured">
          <p><strong>Google TV Streamer Remote</strong> lets you control the streamer feeding your HDMI capture channel (e.g. Channel 0) right below the video player.</p>
          <button class="btn-ghost-sm" id="inlineGtvCfgBtn">Configure Google TV Streamer</button>
        </div>
      `;
      document.getElementById('inlineGtvCfgBtn')?.addEventListener('click', () => openSettingsModal({ focusGoogleTv: true }));
      return;
    }

    const cap = googleTvMeta.captureChannel;
    const capBtnText = cap?.channelId
      ? `Watch ${cap.number !== undefined && cap.number !== '' ? `Ch ${cap.number}` : (cap.name || 'Capture')}`
      : 'Set Capture Ch';
    const apps = getGoogleTvApps();
    const isAtvMode = (googleTvMeta.mode || 'atv') === 'atv';
    const helperActive = Boolean(streamerHelperStatus && streamerHelperStatus.reachable && streamerHelperStatus.hasWriteSecureSettings);
    const statusOk = isAtvMode ? Boolean(googleTvMeta.atvPaired) : Boolean(googleTvMeta.adbAvailable);
    const modeTag = isAtvMode
      ? (googleTvMeta.atvPaired ? 'TV Remote v2' : 'unpaired')
      : (googleTvMeta.adbAvailable ? (helperActive ? 'ADB · Helper ✓' : 'ADB') : 'no adb');

    // Render direct game feed bar (MLB.TV feeds, ESPN Watch direct game stream, or universal pregame Auto-Tune)
    const activeGame = currentGameContext;
    const mlbGame = activeGame?.sport === 'mlb' && activeGame?.mlbTv ? activeGame : null;
    const espnGame = activeGame?.espnWatch?.tvUrl ? activeGame : null;
    const armed = activeGame ? isLiveAutoTuneArmed(activeGame.id) : false;
    const isPregame = activeGame?.status?.state === 'pre';
    const isAlreadyLiveDirect = Boolean(mlbGame?.mlbTv?.isLive || espnGame?.espnWatch?.isLive);

    let directBarHtml = '';
    if (mlbGame || espnGame || (activeGame && isPregame && currentGameBroadcasts.length)) {
      const parts = [];
      if (mlbGame) {
        const mlbTv = mlbGame.mlbTv;
        const enFeeds = (mlbTv.feeds || []).filter(f => f.language === 'en').slice(0, 3);
        const displayFeeds = enFeeds.length ? enFeeds : (mlbTv.feeds || []).slice(0, 2);
        parts.push(`<span class="remote-mlbtv-label">⚾ MLB.TV ${mlbTv.isLive ? 'LIVE' : 'FEED'}</span>`);
        if (displayFeeds.length) {
          parts.push(...displayFeeds.map(f => `
            <button class="mlbtv-feed-btn ${f.isLive ? 'is-live' : ''}" data-mlbtv-feed="${escapeHtml(f.id)}" title="Open ${escapeHtml(f.name)} directly in MLB.TV on Streamer">
              ${f.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}${escapeHtml(f.callSign || f.name)}${f.homeAway ? ` (${escapeHtml(f.homeAway)})` : ''}
            </button>
          `));
        } else {
          parts.push(`<button class="mlbtv-feed-btn ${mlbTv.isLive ? 'is-live' : ''}" data-mlbtv-feed="" title="Open MLB.TV game hub on Streamer">Open Game</button>`);
        }
      }
      if (espnGame) {
        const ew = espnGame.espnWatch;
        if (!mlbGame) {
          parts.push(`<span class="remote-mlbtv-label">⚡ DIRECT GAME</span>`);
        }
        parts.push(`
          <button class="mlbtv-feed-btn ${ew.isLive ? 'is-live' : ''}" id="remoteEspnDirectBtn" title="Jump straight into ${escapeHtml(ew.title || espnGame.shortName || 'game')} inside the ESPN app (zero menu navigation)">
            ${ew.isLive ? '<span class="mlbtv-live-dot"></span>' : ''}⚡ ${escapeHtml(ew.network || 'ESPN')} Direct${ew.isLive ? ' · LIVE' : ''}
          </button>
        `);
      }
      if (!isAlreadyLiveDirect && isPregame && activeGame) {
        if (!mlbGame && !espnGame) {
          parts.push(`<span class="remote-mlbtv-label">⚡ ${escapeHtml(activeGame.shortName || 'GAME')}</span>`);
        }
        parts.push(`<button class="mlbtv-auto-btn ${armed ? 'armed' : ''}" id="remoteLiveAutoBtn" title="Automatically launch this game's direct feed or channel on Streamer the moment it goes live">${armed ? '✓ Auto-Tune Armed' : '🔔 Auto-Tune When Live'}</button>`);
      }
      directBarHtml = `<div class="remote-mlbtv-bar">${parts.join('')}</div>`;
    }

    // 1-Click Live Channels grid (built-in YouTube TV sports channels + user custom deep-links)
    const liveChannels = Array.isArray(googleTvMeta.liveChannels) ? googleTvMeta.liveChannels : [];
    const activeBroadcastCanon = new Set(expandBroadcastTokens(currentGameBroadcasts));
    const liveChannelsHtml = liveChannels.length
      ? `
        <div class="remote-channels-bar">
          <div class="remote-channels-head">
            <span class="remote-channels-label">⚡ 1-Click Live Channels (Zero Menu)</span>
            <span class="remote-channels-sub">YouTube TV</span>
          </div>
          <div class="remote-channels-grid">
            ${liveChannels.map((ch, idx) => {
              const isGameMatch = activeBroadcastCanon.has(canonicalNetworkName(ch.network));
              return `<button class="remote-ch-pill ${isGameMatch ? 'is-match' : ''}" data-live-ch-idx="${idx}" title="Jump straight to ${escapeHtml(ch.network)} live on Streamer (${ch.custom ? 'Custom URL' : 'Built-in YTTV'})">${isGameMatch ? '<span class="mlbtv-live-dot"></span>' : ''}${escapeHtml(ch.label || ch.network)}</button>`;
            }).join('')}
          </div>
        </div>
      `
      : '';

    // In ADB mode, automatically scan installed apps and check Helper App status once on first render
    if (!isAtvMode && streamerAppsStatus === null && !streamerAppsChecking) {
      setTimeout(() => {
        if (streamerAppsStatus === null && !streamerAppsChecking) {
          checkStreamerAppsStatus(false);
        }
      }, 150);
    }
    if (!isAtvMode && streamerHelperStatus === null && !streamerHelperChecking) {
      setTimeout(() => {
        if (streamerHelperStatus === null && !streamerHelperChecking) {
          checkAdbHelperStatus(false, { checkAdb: false });
        }
      }, 250);
    }

    const appsWithStatus = apps.map(a => {
      const st = streamerAppsStatus ? streamerAppsStatus.get(a.id) : null;
      return { ...a, status: st };
    });
    const missingApps = appsWithStatus.filter(a => a.status && !a.status.installed);
    const missingNoteHtml = missingApps.length
      ? `<div class="remote-missing-note">Missing on Streamer: <strong>${missingApps.map(a => escapeHtml(a.name)).join(', ')}</strong> — click any amber <strong>+ Install</strong> pill (or click any missing app) to open its Google Play Store page on your Streamer, then press <strong>OK</strong> once.</div>`
      : '';

    const helperBtnHtml = !isAtvMode
      ? (helperActive
        ? `<button class="ch-btn helper-active-btn" id="remoteHelperStatusBtn" title="FieldCast ADB Helper v${escapeHtml(streamerHelperStatus.version || '1.9.0')} is running on :8765 and keeping Wireless Debugging active across reboots">✓ ADB Helper</button>`
        : `<button class="ch-btn helper-install-btn" id="remoteInstallHelperBtn" ${streamerHelperInstalling ? 'disabled' : ''} title="1-click install FieldCast ADB Keep-Alive Helper on your Google TV Streamer so Wireless Debugging stays ON after every reboot">${streamerHelperInstalling ? 'Installing…' : '⚡ Install ADB Helper'}</button>`)
      : '';

    els.streamerRemotePane.innerHTML = `
      <div class="remote-top-bar">
        <div class="remote-host-meta" title="Google TV Target: ${escapeHtml(googleTvMeta.host)} (${escapeHtml(modeTag)})">
          <span class="remote-dot ${statusOk ? '' : 'warn'}"></span>
          <span>${escapeHtml(googleTvMeta.host)} · ${escapeHtml(modeTag)}</span>
        </div>
        <div class="remote-top-actions">
          <button class="ch-btn" id="remoteWatchCaptureBtn" title="Tune HDMI capture channel in FieldCast player">${escapeHtml(capBtnText)}</button>
          <button class="ch-btn" id="remoteOverlayInlineBtn" title="Toggle mini remote overlay on top of the video player">Overlay</button>
          <button class="ch-btn" id="remoteSettingsBtn" title="Google TV Streamer settings">⚙</button>
        </div>
      </div>

      ${directBarHtml}

      ${liveChannelsHtml}

      <div class="remote-apps-bar">
        <div class="remote-apps-head">
          <span class="remote-apps-head-label">Apps on Streamer</span>
          <div class="remote-apps-actions">
            ${helperBtnHtml}
            <button class="ch-btn" id="remoteCheckAppsBtn" title="Scan Streamer for installed vs missing sports streaming apps (via ADB)">${streamerAppsChecking ? 'Scanning…' : 'Check / Install Apps'}</button>
          </div>
        </div>
        ${missingNoteHtml}
        <div class="remote-apps-row">
          ${appsWithStatus.map(a => {
            const isMissing = Boolean(a.status && !a.status.installed);
            const isInstalled = Boolean(a.status && a.status.installed);
            const cls = isMissing ? 'is-missing' : (isInstalled ? 'is-installed' : '');
            const label = isMissing ? `+ Install ${a.name}` : a.name;
            const title = isMissing
              ? `${a.name} is not installed on Streamer — click to open Google Play Store install page`
              : `Launch ${a.name} on Google TV Streamer`;
            return `<button class="remote-app-pill ${cls}" data-gtv-app="${escapeHtml(a.id)}" data-gtv-missing="${isMissing ? '1' : '0'}" title="${escapeHtml(title)}">${escapeHtml(label)}</button>`;
          }).join('')}
        </div>
      </div>

      <div class="remote-controls-grid">
        <div class="remote-side-col">
          <button class="remote-btn" data-gtv-key="back" title="Back">← Back</button>
          <button class="remote-btn" data-gtv-key="home" title="Home">⌂ Home</button>
          <button class="remote-btn" data-gtv-key="guide" title="Live Guide">▤ Guide</button>
        </div>

        <div class="remote-dpad">
          <span></span>
          <button class="remote-btn dpad-dir" data-gtv-key="up" title="Up">▲</button>
          <span></span>
          <button class="remote-btn dpad-dir" data-gtv-key="left" title="Left">◀</button>
          <button class="remote-btn dpad-dir dpad-ok" data-gtv-key="ok" title="Select / OK">OK</button>
          <button class="remote-btn dpad-dir" data-gtv-key="right" title="Right">▶</button>
          <span></span>
          <button class="remote-btn dpad-dir" data-gtv-key="down" title="Down">▼</button>
          <span></span>
        </div>

        <div class="remote-side-col">
          <button class="remote-btn" data-gtv-key="vol_up" title="Volume Up">Vol +</button>
          <button class="remote-btn" data-gtv-key="mute" title="Mute">Mute</button>
          <button class="remote-btn" data-gtv-key="vol_down" title="Volume Down">Vol −</button>
        </div>
      </div>

      <div class="remote-media-row">
        <button class="remote-btn" data-gtv-key="rew" title="Rewind">⏪</button>
        <button class="remote-btn" data-gtv-key="play_pause" title="Play / Pause">⏯</button>
        <button class="remote-btn" data-gtv-key="ff" title="Fast Forward">⏩</button>
        <button class="remote-btn" data-gtv-key="wake" title="Wake Streamer">Wake</button>
        <button class="remote-btn" data-gtv-key="sleep" title="Sleep Streamer">Sleep</button>
      </div>

      <div class="remote-text-row">
        <input type="text" id="streamerTextInput" placeholder="Type search text OR paste deep-link URL..." />
        <button class="ch-btn" id="streamerSendTextBtn" title="Send text or open deep-link URL on Google TV">Send</button>
      </div>
    `;

    document.getElementById('remoteWatchCaptureBtn')?.addEventListener('click', () => tuneCaptureChannel());
    document.getElementById('remoteInstallHelperBtn')?.addEventListener('click', () => installAdbHelper({ fromSettings: false }));
    document.getElementById('remoteHelperStatusBtn')?.addEventListener('click', () => checkAdbHelperStatus(true, { fromSettings: false, checkAdb: false }));
    document.getElementById('remoteCheckAppsBtn')?.addEventListener('click', () => checkStreamerAppsStatus(true));
    document.getElementById('remoteOverlayInlineBtn')?.addEventListener('click', () => setPlayerRemoteOverlay(!remoteOverlayOpen));
    document.getElementById('remoteSettingsBtn')?.addEventListener('click', () => openSettingsModal({ focusGoogleTv: true }));

    els.streamerRemotePane.querySelectorAll('[data-mlbtv-feed]').forEach(btn => {
      btn.addEventListener('click', () => launchMlbTvFeed(mlbGame, btn.dataset.mlbtvFeed || null));
    });
    document.getElementById('remoteEspnDirectBtn')?.addEventListener('click', () => {
      launchEspnWatchGame(espnGame);
    });
    document.getElementById('remoteLiveAutoBtn')?.addEventListener('click', () => {
      toggleLiveAutoTune(activeGame);
    });

    els.streamerRemotePane.querySelectorAll('[data-live-ch-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ch = liveChannels[Number(btn.dataset.liveChIdx)];
        if (!ch || !ch.url) return;
        launchOnStreamer('yttv', true, null, { network: ch.network, url: ch.url });
      });
    });

    els.streamerRemotePane.querySelectorAll('[data-gtv-app]').forEach(btn => {
      btn.addEventListener('click', () => {
        const appId = btn.dataset.gtvApp;
        if (btn.dataset.gtvMissing === '1') {
          installStreamerApp(appId);
          return;
        }
        if (appId === 'mlbtv' && mlbGame?.mlbTv?.liveUrl) {
          launchMlbTvFeed(mlbGame);
        } else if (appId === 'espn' && espnGame?.espnWatch?.tvUrl) {
          launchEspnWatchGame(espnGame);
        } else {
          launchOnStreamer(appId, true);
        }
      });
    });

    els.streamerRemotePane.querySelectorAll('[data-gtv-key]').forEach(btn => {
      btn.addEventListener('click', () => sendStreamerKey(btn.dataset.gtvKey, btn));
    });

    document.getElementById('streamerSendTextBtn')?.addEventListener('click', sendStreamerText);
    document.getElementById('streamerTextInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendStreamerText();
      }
    });
  }

  async function checkStreamerAppsStatus(showFeedback = false) {
    if (!googleTvMeta.configured || streamerAppsChecking) return;
    streamerAppsChecking = true;
    renderStreamerRemote();
    try {
      const res = await fetch('/api/streamer/apps-status');
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not scan installed apps (requires ADB connection)');
      }
      const map = new Map();
      for (const app of (data.apps || [])) {
        map.set(app.id, app);
      }
      streamerAppsStatus = map;
      if (showFeedback) {
        const missing = (data.apps || []).filter(a => !a.installed).map(a => a.name);
        toastCb(missing.length
          ? `${data.installedCount} apps installed · Missing: ${missing.join(', ')} (click amber pills to install)`
          : `All ${data.installedCount} sports streaming apps are installed on your Streamer!`
        );
      }
    } catch (err) {
      if (streamerAppsStatus === null) streamerAppsStatus = new Map();
      if (showFeedback) {
        toastCb(`Check Apps failed: ${err.message}`);
      }
    } finally {
      streamerAppsChecking = false;
      renderStreamerRemote();
    }
  }

  async function installStreamerApp(appId) {
    if (!googleTvMeta.configured) return false;
    if (googleTvMeta.captureChannel?.channelId) {
      tuneCaptureChannel();
    }
    const app = getGoogleTvApps().find(a => a.id === appId);
    const label = app ? app.name : appId;
    toastCb(`Opening ${label} in Google Play Store on Streamer — press OK once to install...`);
    try {
      const res = await fetch('/api/streamer/install-app', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId })
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed opening Play Store');
      }
      toastCb(`Opened ${data.appName || label} in Google Play Store — press OK to install, then click Check Apps.`);
      return true;
    } catch (err) {
      toastCb(`Install error: ${err.message}`);
      return false;
    }
  }

  function renderChannelPicker() {
    const isDirect = activeSourceTab === 'direct';
    const isStreamer = activeSourceTab === 'streamer';
    els.channelList.classList.toggle('hidden', isDirect || isStreamer);
    els.directUrlPane.classList.toggle('hidden', !isDirect);
    els.streamerRemotePane?.classList.toggle('hidden', !isStreamer);

    if (isStreamer) {
      renderStreamerRemote();
      return;
    }

    if (isDirect) {
      renderPresetList();
      return;
    }

    const list = channelsBySource[activeSourceTab] || [];
    const meta = activeSourceTab === 'hdhomerun'
      ? {
          configured: Boolean(sourceMeta.hdhomerun?.configured || sourceMeta.m3u?.configured),
          error: sourceMeta.hdhomerun?.error || sourceMeta.m3u?.error
        }
      : (sourceMeta[activeSourceTab] || {});

    if (!meta.configured) {
      const label = activeSourceTab === 'jellyfin' ? 'Jellyfin Live TV'
        : activeSourceTab === 'plex' ? 'Plex Live TV / DVR'
        : 'HDHomeRun or M3U Playlist';
      els.channelList.innerHTML = `
        <div class="source-unconfigured">
          <p>${label} is not connected yet.</p>
          <button class="btn-ghost-sm" id="inlineCfgBtn">Configure ${label}</button>
        </div>
      `;
      document.getElementById('inlineCfgBtn')?.addEventListener('click', openSettingsModal);
      return;
    }

    if (meta.error) {
      els.channelList.innerHTML = `
        <div class="source-unconfigured">
          <p style="color:#f87171;">Connection error: ${escapeHtml(meta.error)}</p>
          <button class="btn-ghost-sm" id="inlineCfgBtn">Check Settings</button>
        </div>
      `;
      document.getElementById('inlineCfgBtn')?.addEventListener('click', openSettingsModal);
      return;
    }

    if (!list.length) {
      els.channelList.innerHTML = `<div class="source-unconfigured"><p>Connected, but no Live TV channels were returned.</p></div>`;
      return;
    }

    const gameNets = expandBroadcastTokens(currentGameBroadcasts);
    const netSet = new Set(gameNets);
    const primaryNet = gameNets[0] || '';
    const primaryNetLabel = BINDABLE_NETWORKS.find(n => canonicalNetworkName(n) === primaryNet) || primaryNet;

    const getBoundNetForChannel = (ch) => {
      for (const [k, b] of Object.entries(networkBindings || {})) {
        if (b && b.source === ch.source && b.channelId === ch.id) return k;
      }
      return '';
    };

    const getMatchLabel = (ch) => {
      const boundNet = getBoundNetForChannel(ch);
      if (boundNet && netSet.has(canonicalNetworkName(boundNet))) return boundNet;
      if (ch.networkTag && netSet.has(canonicalNetworkName(ch.networkTag))) return ch.networkTag;
      return '';
    };

    // Sort bound & matching broadcast network channels to the very top
    const sorted = [...list].sort((a, b) => {
      const am = getMatchLabel(a) ? 0 : (getBoundNetForChannel(a) ? 1 : 2);
      const bm = getMatchLabel(b) ? 0 : (getBoundNetForChannel(b) ? 1 : 2);
      return am - bm;
    });

    els.channelList.innerHTML = sorted.slice(0, 60).map((ch, idx) => {
      const matchLabel = getMatchLabel(ch);
      const boundNet = getBoundNetForChannel(ch);
      const isPinnedToPrimary = primaryNet && boundNet && canonicalNetworkName(boundNet) === primaryNet;
      const isActive = currentChannel && currentChannel.id === ch.id && currentChannel.source === ch.source;
      const badgeLabel = matchLabel || boundNet || ch.networkTag || '';
      return `
        <div class="channel-row ${matchLabel ? 'matched' : ''} ${isActive ? 'active-channel' : ''}" data-idx="${idx}">
          <div class="channel-main">
            <div class="channel-name-line">
              ${ch.number ? `<span class="channel-num">${escapeHtml(ch.number)}</span>` : ''}
              <span>${escapeHtml(ch.name)}</span>
              ${badgeLabel ? `<span class="channel-match-tag">${escapeHtml(badgeLabel)}</span>` : ''}
            </div>
            <div class="channel-prog">${escapeHtml(ch.currentProgram || ch.source.toUpperCase())}</div>
          </div>
          <div class="channel-play-btns">
            ${primaryNetLabel ? `<button class="ch-btn ch-pin-btn ${isPinnedToPrimary ? 'pinned' : ''}" data-pin="${escapeHtml(primaryNetLabel)}" title="${isPinnedToPrimary ? `Unpin as ${primaryNetLabel}` : `Map this channel to ${primaryNetLabel}`}">${isPinnedToPrimary ? `★ ${escapeHtml(primaryNetLabel)}` : `Set ${escapeHtml(primaryNetLabel)}`}</button>` : ''}
            <button class="ch-btn" data-play="video" title="Play Live Video">TV</button>
            <button class="ch-btn" data-play="audio" title="Play Audio Only">Audio</button>
          </div>
        </div>
      `;
    }).join('');

    els.channelList.querySelectorAll('.channel-row').forEach(row => {
      const ch = sorted[Number(row.dataset.idx)];
      row.querySelector('[data-pin]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        pinChannelToNetwork(e.currentTarget.dataset.pin, ch);
      });
      row.querySelector('[data-play="video"]').addEventListener('click', (e) => {
        e.stopPropagation();
        tuneChannel(ch, 'video');
      });
      row.querySelector('[data-play="audio"]').addEventListener('click', (e) => {
        e.stopPropagation();
        tuneChannel(ch, 'audio');
      });
      row.addEventListener('click', () => tuneChannel(ch, audioOnlyMode ? 'audio' : 'video'));
    });
  }

  function renderPresetList() {
    const presets = channelsBySource.presets || [];
    if (!presets.length) {
      els.presetList.innerHTML = `<div style="font-size:11px;color:var(--text-muted);padding:4px 0;">Paste any local HLS (.m3u8), HDHomeRun URL, or Icecast/radio MP3/AAC stream above.</div>`;
      return;
    }
    els.presetList.innerHTML = presets.map((p, idx) => `
      <div class="channel-row" data-pidx="${idx}">
        <div class="channel-main">
          <div class="channel-name-line">${escapeHtml(p.name)}</div>
          <div class="channel-prog">${escapeHtml(p.streamUrl)}</div>
        </div>
        <div class="channel-play-btns">
          <button class="ch-btn" data-pplay="1">${p.mediaType === 'audio' ? 'Audio' : 'Play'}</button>
        </div>
      </div>
    `).join('');

    els.presetList.querySelectorAll('.channel-row').forEach(row => {
      const preset = presets[Number(row.dataset.pidx)];
      row.addEventListener('click', () => tuneChannel(preset, preset.mediaType || 'video'));
    });
  }

  async function saveDirectPreset() {
    const url = els.directInput.value.trim();
    if (!url) return toastCb('Enter a stream URL first.');
    const name = window.prompt('Preset name (e.g. "Local Sports Radio 98.5"):', 'Local Sports Stream');
    if (!name) return;

    try {
      const res = await fetch('/api/media/config');
      const cfg = await res.json();
      const presets = Array.isArray(cfg.presets) ? cfg.presets : [];
      presets.push({
        id: `preset-${Date.now()}`,
        name: name.trim(),
        url,
        mediaType: els.directAudioCheck.checked ? 'audio' : 'video'
      });
      await fetch('/api/media/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presets })
      });
      toastCb(`Saved preset "${name.trim()}"`);
      await loadChannels();
    } catch (err) {
      toastCb(`Failed to save preset: ${err.message}`);
    }
  }

  // ======================== SETTINGS MODAL ========================

  function formatSourceShort(source) {
    if (source === 'hdhomerun') return 'HDHR';
    if (source === 'jellyfin') return 'Jellyfin';
    if (source === 'plex') return 'Plex';
    if (source === 'm3u') return 'M3U';
    return 'Preset';
  }

  function renderCaptureChannelSelect(savedCapture = null) {
    if (!els.cfgGoogleTvCaptureChannel) return;
    const all = getAllChannels();
    const selectedKey = savedCapture && savedCapture.channelId
      ? `${savedCapture.source}::${savedCapture.channelId}`
      : '';

    // Sort Channel 0 / HDMI / Capture / Streamer channels right to the top for convenience
    const scoreCaptureLikelihood = (ch) => {
      const num = String(ch.number || '').trim();
      const name = String(ch.name || '').toLowerCase();
      if (num === '0' || num === '0.0' || num === '0.1') return 0;
      if (/(hdmi|capture|streamer|google\s*tv|chromecast|aux)/i.test(name)) return 1;
      return 2;
    };
    const sorted = [...all].sort((a, b) => scoreCaptureLikelihood(a) - scoreCaptureLikelihood(b));

    const opts = [`<option value="">None (remote control only)</option>`];
    for (const ch of sorted) {
      const val = `${ch.source}::${ch.id}`;
      const label = `[${formatSourceShort(ch.source)}] ${ch.number ? `Ch ${ch.number} · ` : ''}${ch.name}`;
      opts.push(`<option value="${escapeHtml(val)}" ${val === selectedKey ? 'selected' : ''}>${escapeHtml(label)}</option>`);
    }
    if (selectedKey && !sorted.some(ch => `${ch.source}::${ch.id}` === selectedKey)) {
      const label = `[${formatSourceShort(savedCapture.source)}] ${savedCapture.number ? `Ch ${savedCapture.number} · ` : ''}${savedCapture.name || savedCapture.channelId}`;
      opts.push(`<option value="${escapeHtml(selectedKey)}" selected>${escapeHtml(label)}</option>`);
    }
    els.cfgGoogleTvCaptureChannel.innerHTML = opts.join('');
  }

  function renderDeepLinksForm(savedDeepLinks = {}) {
    if (!els.googleTvDeepLinksGrid) return;
    const links = savedDeepLinks || {};
    const defaults = googleTvMeta.defaultDeepLinks || {};
    els.googleTvDeepLinksGrid.innerHTML = BINDABLE_NETWORKS.map(net => {
      const canon = canonicalNetworkName(net);
      const entry = Object.entries(links).find(([k]) => canonicalNetworkName(k) === canon);
      const val = entry ? String(entry[1] || '') : '';
      const builtInEntry = Object.entries(defaults).find(([k, v]) => v && canonicalNetworkName(k) === canon);
      const placeholder = builtInEntry
        ? 'Built-in YTTV live link ready — paste to override'
        : 'Paste local https://tv.youtube.com/watch/... URL';
      return `
        <label class="field-label">
          <span>${escapeHtml(net)}${builtInEntry && !val ? ' <em style="color:var(--accent-green);font-style:normal;font-size:10px;">✓ built-in</em>' : ''}</span>
          <input type="url" data-deeplink-net="${escapeHtml(net)}" value="${escapeHtml(val)}" placeholder="${escapeHtml(placeholder)}" />
        </label>
      `;
    }).join('');
  }

  function renderNetworkBindingsForm(savedBindings = {}, focusNetwork = '') {
    if (!els.networkBindingsGrid) return;
    const all = getAllChannels();
    const providers = Object.values(STREAMING_PROVIDERS);
    const gtvApps = getGoogleTvApps();
    const showGtvGroup = Boolean(googleTvMeta.configured || (els.cfgGoogleTvHost && els.cfgGoogleTvHost.value.trim()));
    const focusCanon = canonicalNetworkName(focusNetwork);

    els.networkBindingsGrid.innerHTML = BINDABLE_NETWORKS.map(net => {
      const netCanon = canonicalNetworkName(net);
      const entry = Object.entries(savedBindings || {}).find(([k]) => canonicalNetworkName(k) === netCanon);
      const bound = entry ? entry[1] : null;
      const selectedKey = bound && bound.channelId ? `${bound.source}::${bound.channelId}` : '';
      const isFocused = focusCanon && focusCanon === netCanon;

      const options = [`<option value="">Auto-detect</option>`];

      if (showGtvGroup || selectedKey.startsWith('gtv::')) {
        options.push('<optgroup label="Google TV Streamer (HDMI Capture Ch)">');
        for (const a of gtvApps) {
          const val = `gtv::${a.id}`;
          options.push(`<option value="${escapeHtml(val)}" ${val === selectedKey ? 'selected' : ''}>[Google TV] ${escapeHtml(a.name)}</option>`);
        }
        options.push('</optgroup>');
      }

      // Streaming apps optgroup (always available, even before configuring local tuners)
      options.push('<optgroup label="Streaming Apps / Companion Pop-Out">');
      for (const p of providers) {
        const val = `stream::${p.id}`;
        options.push(`<option value="${escapeHtml(val)}" ${val === selectedKey ? 'selected' : ''}>[App] ${escapeHtml(p.name)}</option>`);
      }
      options.push('</optgroup>');

      if (all.length) {
        options.push('<optgroup label="Local Tuners (HDHR / Jellyfin / Plex / M3U)">');
        for (const ch of all) {
          const val = `${ch.source}::${ch.id}`;
          const label = `[${formatSourceShort(ch.source)}] ${ch.number ? ch.number + ' ' : ''}${ch.name}`;
          options.push(`<option value="${escapeHtml(val)}" ${val === selectedKey ? 'selected' : ''}>${escapeHtml(label)}</option>`);
        }
        options.push('</optgroup>');
      }

      return `
        <label class="field-label ${isFocused ? 'binding-highlight' : ''}">
          <span>${escapeHtml(net)}</span>
          <select data-network="${escapeHtml(net)}">${options.join('')}</select>
        </label>
      `;
    }).join('');

    if (focusCanon && els.networkBindingsSection) {
      setTimeout(() => {
        els.networkBindingsSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const targetSelect = [...els.networkBindingsGrid.querySelectorAll('select[data-network]')]
          .find(s => canonicalNetworkName(s.dataset.network) === focusCanon);
        targetSelect?.focus();
      }, 60);
    }
  }

  async function openSettingsModal(opts) {
    const focusNetwork = opts && typeof opts === 'object' && typeof opts.focusNetwork === 'string'
      ? opts.focusNetwork
      : '';
    const focusGoogleTv = Boolean(opts && typeof opts === 'object' && opts.focusGoogleTv);
    els.settingsModal.classList.remove('hidden');
    els.saveFeedback.textContent = '';
    ['statusJellyfin', 'statusPlex', 'statusHdhr', 'statusM3u', 'statusGoogleTv', 'pairGoogleTvStatus', 'atvPairStatus', 'adbHelperStatus'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.textContent = ''; el.className = 'conn-status'; }
    });

    try {
      const res = await fetch('/api/media/config');
      const cfg = await res.json();
      els.cfgJellyfinUrl.value = cfg.jellyfin?.url || '';
      els.cfgJellyfinKey.value = cfg.jellyfin?.apiKey || '';
      els.cfgJellyfinUser.value = cfg.jellyfin?.userId || '';
      els.cfgPlexUrl.value = cfg.plex?.url || '';
      els.cfgPlexToken.value = cfg.plex?.token || '';
      els.cfgHdhrUrl.value = cfg.hdhomerun?.url || '';
      els.cfgM3uUrl.value = cfg.m3u?.url || '';
      if (els.cfgGoogleTvMode) els.cfgGoogleTvMode.value = cfg.googleTv?.mode || 'atv';
      if (els.cfgGoogleTvHost) els.cfgGoogleTvHost.value = cfg.googleTv?.host || '';
      if (els.cfgGoogleTvKeep5555) els.cfgGoogleTvKeep5555.checked = Boolean(cfg.googleTv?.keepTcpip5555);
      syncGoogleTvModeUi();
      if (cfg.googleTv?.atvPaired && els.atvPairStatus) {
        els.atvPairStatus.className = 'conn-status ok';
        els.atvPairStatus.textContent = '✓ Already paired permanently via Android TV Remote v2 (port 6466). Click Test Remote to verify.';
      }
      if ((cfg.googleTv?.mode || 'atv') === 'adb' && cfg.googleTv?.host) {
        checkAdbHelperStatus(false, { fromSettings: true, checkAdb: false });
      }
      renderCaptureChannelSelect(cfg.googleTv?.captureChannel || googleTvMeta.captureChannel || null);
      renderDeepLinksForm(cfg.googleTv?.deepLinks || googleTvMeta.deepLinks || {});
      networkBindings = cfg.networkBindings || networkBindings || {};
      streamingFallback = cfg.streamingFallback || streamingFallback || 'smart';
      if (els.cfgStreamingFallback) els.cfgStreamingFallback.value = streamingFallback;
      renderNetworkBindingsForm(networkBindings, focusNetwork);
    } catch {
      if (els.cfgGoogleTvMode) els.cfgGoogleTvMode.value = googleTvMeta.mode || 'atv';
      if (els.cfgGoogleTvKeep5555) els.cfgGoogleTvKeep5555.checked = Boolean(googleTvMeta.keepTcpip5555);
      syncGoogleTvModeUi();
      renderCaptureChannelSelect(googleTvMeta.captureChannel || null);
      renderDeepLinksForm(googleTvMeta.deepLinks || {});
      if (els.cfgStreamingFallback) els.cfgStreamingFallback.value = streamingFallback;
      renderNetworkBindingsForm(networkBindings, focusNetwork);
    }

    if (focusGoogleTv && els.googleTvSection) {
      setTimeout(() => {
        els.googleTvSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
        els.cfgGoogleTvHost?.focus();
      }, 60);
    }
  }

  function closeSettingsModal() {
    els.settingsModal.classList.add('hidden');
  }

  function collectSettingsForm() {
    const all = getAllChannels();
    const bindingsPayload = {};
    if (els.networkBindingsGrid) {
      const gtvApps = getGoogleTvApps();
      els.networkBindingsGrid.querySelectorAll('select[data-network]').forEach(sel => {
        const net = sel.dataset.network;
        const val = sel.value;
        if (!val) {
          bindingsPayload[net] = null;
          return;
        }
        const sep = val.indexOf('::');
        const src = val.slice(0, sep);
        const chId = val.slice(sep + 2);
        if (src === 'gtv') {
          const a = gtvApps.find(x => x.id === chId);
          bindingsPayload[net] = { source: 'gtv', channelId: chId, number: '', name: a ? a.name : chId };
          return;
        }
        if (src === 'stream') {
          const p = STREAMING_PROVIDERS[chId];
          bindingsPayload[net] = { source: 'stream', channelId: chId, number: '', name: p ? p.name : chId };
          return;
        }
        const ch = all.find(c => c.source === src && c.id === chId);
        bindingsPayload[net] = ch
          ? { source: ch.source, channelId: ch.id, number: ch.number || '', name: ch.name }
          : { source: src, channelId: chId, number: '', name: '' };
      });
    }

    let captureChannel = null;
    if (els.cfgGoogleTvCaptureChannel && els.cfgGoogleTvCaptureChannel.value) {
      const raw = els.cfgGoogleTvCaptureChannel.value;
      const sep = raw.indexOf('::');
      const src = raw.slice(0, sep);
      const chId = raw.slice(sep + 2);
      const ch = all.find(c => c.source === src && c.id === chId);
      captureChannel = ch
        ? { source: ch.source, channelId: ch.id, number: ch.number || '', name: ch.name }
        : { source: src, channelId: chId, number: '', name: '' };
    }

    const deepLinks = {};
    if (els.googleTvDeepLinksGrid) {
      els.googleTvDeepLinksGrid.querySelectorAll('input[data-deeplink-net]').forEach(inp => {
        deepLinks[inp.dataset.deeplinkNet] = inp.value.trim();
      });
    }

    return {
      jellyfin: {
        url: els.cfgJellyfinUrl.value.trim(),
        apiKey: els.cfgJellyfinKey.value.trim(),
        userId: els.cfgJellyfinUser.value.trim()
      },
      plex: {
        url: els.cfgPlexUrl.value.trim(),
        token: els.cfgPlexToken.value.trim()
      },
      hdhomerun: {
        url: els.cfgHdhrUrl.value.trim()
      },
      m3u: {
        url: els.cfgM3uUrl.value.trim()
      },
      googleTv: {
        host: els.cfgGoogleTvHost ? els.cfgGoogleTvHost.value.trim() : (googleTvMeta.host || ''),
        mode: els.cfgGoogleTvMode ? els.cfgGoogleTvMode.value : (googleTvMeta.mode || 'atv'),
        captureChannel,
        keepTcpip5555: els.cfgGoogleTvKeep5555 ? Boolean(els.cfgGoogleTvKeep5555.checked) : Boolean(googleTvMeta.keepTcpip5555),
        ...(els.googleTvDeepLinksGrid ? { deepLinks } : {})
      },
      streamingFallback: els.cfgStreamingFallback ? els.cfgStreamingFallback.value : streamingFallback,
      ...(Object.keys(bindingsPayload).length ? { networkBindings: bindingsPayload } : {})
    };
  }

  async function testConnection(source) {
    const form = collectSettingsForm();
    const statusMap = {
      jellyfin: 'statusJellyfin',
      plex: 'statusPlex',
      hdhomerun: 'statusHdhr',
      m3u: 'statusM3u',
      googletv: 'statusGoogleTv'
    };
    const configKey = source === 'googletv' ? 'googleTv' : source;
    const statusEl = document.getElementById(statusMap[source]);
    if (statusEl) {
      statusEl.className = 'conn-status';
      if (source === 'googletv') {
        statusEl.textContent = form.googleTv.mode === 'atv'
          ? 'Connecting via Android TV Remote v2 (port 6466)...'
          : 'Connecting via ADB...';
      } else {
        statusEl.textContent = 'Testing connection...';
      }
    }

    try {
      const res = await fetch('/api/media/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, config: form[configKey] })
      });
      const data = await readJsonSafe(res);
      if (data.ok) {
        statusEl.className = 'conn-status ok';
        if (source === 'jellyfin') statusEl.textContent = `✓ Connected to ${data.serverName} (v${data.version})`;
        else if (source === 'plex') statusEl.textContent = `✓ Connected to ${data.serverName} (${data.dvrCount} DVR tuner${data.dvrCount === 1 ? '' : 's'})`;
        else if (source === 'hdhomerun') statusEl.textContent = `✓ Found ${data.friendlyName} (${data.tunerCount} tuners)`;
        else if (source === 'm3u') statusEl.textContent = `✓ Loaded M3U playlist (${data.channelCount} streams)`;
        else if (source === 'googletv') {
          if (data.mode === 'atv') {
            statusEl.textContent = `✓ Connected via Android TV Remote v2 to ${data.model || 'Google TV'} (${data.target})${data.currentApp ? ` · Active: ${data.currentApp}` : ''}`;
          } else {
            if (data.target && els.cfgGoogleTvHost) {
              els.cfgGoogleTvHost.value = data.target;
            }
            const prefix = data.autoDiscovered ? 'Auto-discovered & connected' : 'Connected';
            statusEl.textContent = `✓ ${prefix} via ADB to ${data.model || 'Google TV'} (${data.target})${data.currentApp ? ` · Active: ${data.currentApp}` : ''}`;
          }
        }
      } else {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${data.error || 'Connection failed'}`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = 'conn-status err';
        statusEl.textContent = `✕ ${err.message}`;
      }
    }
  }

  async function saveSettings() {
    const payload = collectSettingsForm();
    els.saveFeedback.textContent = 'Saving...';
    try {
      const res = await fetch('/api/media/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('Save failed');
      els.saveFeedback.textContent = 'Saved! Refreshing channels...';
      await loadChannels();
      setTimeout(closeSettingsModal, 450);
      toastCb('Tuner & streamer settings saved.');
    } catch (err) {
      els.saveFeedback.textContent = `Error: ${err.message}`;
    }
  }

  function toggleMute() {
    if (mirrorStream && mirrorGainNode) {
      mirrorMuted = !mirrorMuted;
      mirrorGainNode.gain.value = mirrorMuted ? 0 : 1;
      toastCb(mirrorMuted ? 'Mirrored tab audio muted' : 'Mirrored tab audio unmuted');
      return;
    }
    const activeEl = audioOnlyMode && els.audio.src ? els.audio : els.video;
    activeEl.muted = !activeEl.muted;
    toastCb(activeEl.muted ? 'Local audio muted' : 'Local audio unmuted');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return {
    init,
    setSyncOffset,
    getSyncOffset: () => syncOffsetSec,
    getDataDelaySec,
    updateGameBroadcasts,
    findBestMatchForBroadcasts,
    tuneMatchingChannel,
    launchOnStreamer,
    launchMlbTvFeed,
    launchEspnWatchGame,
    toggleLiveAutoTune,
    isLiveAutoTuneArmed,
    toggleMlbTvAutoTune,
    isMlbTvAutoTuneArmed,
    tuneCaptureChannel,
    startTabMirror,
    setPlayerRemoteOverlay,
    setPipMode,
    toggleMute,
    openSettingsModal
  };
})();
