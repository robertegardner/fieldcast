/**
 * FieldCast Timezone & Local Game Time Helper
 * - Defaults to 'auto' (follows the device's current OS/location timezone when traveling).
 * - Falls back to US Central Time ('America/Chicago') if the device timezone cannot be resolved.
 * - Supports explicit user override via Settings (Web UI / APK) or TV Remote Drawer.
 * - Localizes upcoming ('pre') game status.shortDetail and status.detail from UTC game.date
 *   so every ticker, scorebug, wall card, game finder, TV view, and SVG stage uses local time.
 */
window.FieldCastTime = (function () {
  'use strict';

  const STORAGE_KEY = 'fieldcast_timezone';
  const DEFAULT_FALLBACK_TZ = 'America/Chicago';

  const TIMEZONE_OPTIONS = [
    { value: 'auto', label: 'Auto (Follow Device Location)' },
    { value: 'America/Chicago', label: 'Central Time (US — Default)' },
    { value: 'America/New_York', label: 'Eastern Time (US)' },
    { value: 'America/Denver', label: 'Mountain Time (US)' },
    { value: 'America/Phoenix', label: 'Arizona (MST — No DST)' },
    { value: 'America/Los_Angeles', label: 'Pacific Time (US)' },
    { value: 'America/Anchorage', label: 'Alaska Time (US)' },
    { value: 'Pacific/Honolulu', label: 'Hawaii Time (US)' },
    { value: 'Europe/London', label: 'UK / London (GMT/BST)' },
    { value: 'UTC', label: 'UTC / GMT' }
  ];

  const listeners = new Set();

  function getStoredPreference() {
    try {
      const val = localStorage.getItem(STORAGE_KEY);
      if (val && TIMEZONE_OPTIONS.some(o => o.value === val)) return val;
    } catch {}
    return 'auto';
  }

  function detectDeviceTimeZone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && tz !== 'UTC' && tz !== 'Etc/UTC' && tz !== 'Etc/GMT') {
        // Validate it works in Intl
        new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
        return tz;
      }
    } catch {}
    return DEFAULT_FALLBACK_TZ;
  }

  function getEffectiveTimeZone() {
    const pref = getStoredPreference();
    if (pref === 'auto') {
      return detectDeviceTimeZone();
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: pref }).format(new Date());
      return pref;
    } catch {
      return DEFAULT_FALLBACK_TZ;
    }
  }

  function getShortZoneAbbr(tz, date = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'short'
      }).formatToParts(date);
      return parts.find(p => p.type === 'timeZoneName')?.value || '';
    } catch {
      return '';
    }
  }

  function setPreference(value) {
    const clean = TIMEZONE_OPTIONS.some(o => o.value === value) ? value : 'auto';
    try {
      localStorage.setItem(STORAGE_KEY, clean);
    } catch {}
    for (const fn of listeners) {
      try { fn(clean, getEffectiveTimeZone()); } catch {}
    }
    return clean;
  }

  function cyclePreference() {
    const cur = getStoredPreference();
    const idx = TIMEZONE_OPTIONS.findIndex(o => o.value === cur);
    const next = TIMEZONE_OPTIONS[(idx + 1) % TIMEZONE_OPTIONS.length];
    return setPreference(next.value);
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.add(fn);
  }

  function isSameLocalDay(d1, d2, tz) {
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      return fmt.format(d1) === fmt.format(d2);
    } catch {
      return false;
    }
  }

  function formatGameTimes(isoDate, tz = getEffectiveTimeZone()) {
    if (!isoDate) return null;
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return null;

    const now = new Date();
    const sameDay = isSameLocalDay(d, now, tz);

    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short'
    }).format(d);

    const shortDatePart = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'numeric',
      day: 'numeric'
    }).format(d);

    const fullDatePart = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    }).format(d);

    return {
      shortDetail: sameDay ? timePart : `${shortDatePart} - ${timePart}`,
      detail: `${fullDatePart} at ${timePart}`
    };
  }

  function shouldLocalizePreGame(g) {
    if (!g || !g.status || g.status.state !== 'pre' || !g.date) return false;
    const orig = String(g.status._origDetail || g.status.detail || g.status.shortDetail || '');
    if (/\b(postponed|canceled|cancelled|delayed|tbd|suspended)\b/i.test(orig)) return false;
    return true;
  }

  function localizeGame(g) {
    if (!g || !g.status) return g;
    if (g.status._origDetail === undefined) {
      g.status._origDetail = g.status.detail || '';
      g.status._origShortDetail = g.status.shortDetail || '';
    }
    if (!shouldLocalizePreGame(g)) return g;

    const formatted = formatGameTimes(g.date);
    if (!formatted) return g;

    g.status.shortDetail = formatted.shortDetail;
    g.status.detail = formatted.detail;

    // Also localize situation text if it just echoed ESPN's ET status string
    if (g.situation) {
      if (g.situation._origShort === undefined) {
        g.situation._origShort = g.situation.shortDownDistanceText || '';
        g.situation._origFull = g.situation.downDistanceText || '';
      }
      if (!g.situation._origShort || /\b(EST|EDT|ET|Scheduled)\b/i.test(g.situation._origShort)) {
        g.situation.shortDownDistanceText = formatted.shortDetail;
      }
      if (!g.situation._origFull || /\b(EST|EDT|ET|Scheduled)\b/i.test(g.situation._origFull)) {
        g.situation.downDistanceText = formatted.detail;
      }
    }
    return g;
  }

  function localizeScoreboard(sb) {
    if (!sb || !Array.isArray(sb.games)) return sb;
    for (const g of sb.games) localizeGame(g);
    return sb;
  }

  function localizeSummary(summary) {
    if (summary && summary.game) localizeGame(summary.game);
    return summary;
  }

  function getSummaryLabel() {
    const pref = getStoredPreference();
    const eff = getEffectiveTimeZone();
    const abbr = getShortZoneAbbr(eff);
    if (pref === 'auto') {
      return `Auto (${abbr || eff})`;
    }
    const opt = TIMEZONE_OPTIONS.find(o => o.value === pref);
    return opt ? `${opt.label.split(' (')[0]} (${abbr || eff})` : eff;
  }

  return {
    TIMEZONE_OPTIONS,
    DEFAULT_FALLBACK_TZ,
    getStoredPreference,
    detectDeviceTimeZone,
    getEffectiveTimeZone,
    getShortZoneAbbr,
    getSummaryLabel,
    setPreference,
    cyclePreference,
    onChange,
    formatGameTimes,
    localizeGame,
    localizeScoreboard,
    localizeSummary
  };
})();
