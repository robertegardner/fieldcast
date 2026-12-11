const { Readable } = require('stream');
const { loadConfig } = require('./configStore');
const jellyfin = require('./jellyfin');
const plex = require('./plex');

function isValidHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function getSourceHeaders(source, cfg) {
  if (source === 'jellyfin' && cfg.jellyfin.apiKey) {
    return jellyfin.jellyfinHeaders(cfg.jellyfin.apiKey);
  }
  if (source === 'plex' && cfg.plex.token) {
    return plex.plexHeaders(cfg.plex.token);
  }
  return { 'User-Agent': 'FieldCast/1.0' };
}

function makeProxyHref(absoluteUrl, source) {
  const qs = new URLSearchParams({ url: absoluteUrl });
  if (source) qs.set('source', source);
  return `/api/media/proxy/hls?${qs.toString()}`;
}

/**
 * Rewrites every URI inside an HLS .m3u8 manifest (variant playlists,
 * media segments, EXT-X-MAP init segments, EXT-X-KEY encryption keys)
 * so all requests flow through FieldCast's CORS-safe server proxy.
 */
function rewriteM3u8Manifest(manifestText, baseUrl, source) {
  const lines = manifestText.split(/\r?\n/);
  return lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    // Rewrite URI="..." inside tags like #EXT-X-MAP, #EXT-X-KEY, #EXT-X-MEDIA
    if (trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            const abs = new URL(uri, baseUrl).toString();
            return `URI="${makeProxyHref(abs, source)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      return line;
    }

    // Regular segment or sub-playlist URL line
    try {
      const abs = new URL(trimmed, baseUrl).toString();
      return makeProxyHref(abs, source);
    } catch {
      return line;
    }
  }).join('\n');
}

/**
 * GET /api/media/proxy/hls?url=...&source=jellyfin|plex|direct
 * Fetches and proxies HLS manifests (rewriting URLs) and binary media segments.
 */
async function handleHlsProxy(req, res) {
  const targetUrl = req.query.url;
  const source = req.query.source || 'direct';

  if (!targetUrl || !isValidHttpUrl(targetUrl)) {
    return res.status(400).json({ error: 'Valid http/https url parameter is required.' });
  }

  const cfg = loadConfig();
  const headers = getSourceHeaders(source, cfg);
  if (req.headers.range) headers.Range = req.headers.range;

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  try {
    const upstream = await fetch(targetUrl, {
      headers,
      redirect: 'follow',
      signal: controller.signal
    });

    if (!upstream.ok) {
      const errTxt = await upstream.text().catch(() => '');
      return res.status(upstream.status).json({
        error: `Upstream stream returned HTTP ${upstream.status}`,
        detail: errTxt.slice(0, 200)
      });
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const finalUrl = upstream.url || targetUrl;
    const isPlaylist = contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl') ||
      finalUrl.toLowerCase().includes('.m3u8');

    if (isPlaylist) {
      const text = await upstream.text();
      const rewritten = rewriteM3u8Manifest(text, finalUrl, source);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      return res.status(200).send(rewritten);
    }

    // Binary media segment (.ts, .m4s, .aac, .mp4)
    res.status(upstream.status);
    if (contentType) res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');

    if (!upstream.body) return res.end();
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (!res.headersSent) {
      res.status(502).json({ error: `Proxy stream error: ${err.message}` });
    }
  }
}

/**
 * GET /api/media/proxy/stream?url=...&source=direct
 * Streams continuous live audio (Icecast/Shoutcast MP3/AAC/OGG) or direct TS streams.
 * Aborts cleanly when browser disconnects so local tuners are released immediately.
 */
async function handleDirectStreamProxy(req, res) {
  const targetUrl = req.query.url;
  const source = req.query.source || 'direct';

  if (!targetUrl || !isValidHttpUrl(targetUrl)) {
    return res.status(400).json({ error: 'Valid http/https url parameter is required.' });
  }

  const cfg = loadConfig();
  const headers = getSourceHeaders(source, cfg);
  if (req.headers.range) headers.Range = req.headers.range;

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  try {
    const upstream = await fetch(targetUrl, {
      headers,
      redirect: 'follow',
      signal: controller.signal
    });

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `Upstream returned HTTP ${upstream.status}` });
    }

    const ct = upstream.headers.get('content-type') || 'application/octet-stream';
    res.status(upstream.status);
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');

    if (!upstream.body) return res.end();
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => res.end());
    nodeStream.pipe(res);
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (!res.headersSent) {
      res.status(502).json({ error: `Stream error: ${err.message}` });
    }
  }
}

/**
 * GET /api/media/proxy/image?url=...&source=jellyfin|plex
 * Proxies channel logos with server-side auth headers.
 */
async function handleImageProxy(req, res) {
  const targetUrl = req.query.url;
  const source = req.query.source || 'direct';
  if (!targetUrl || !isValidHttpUrl(targetUrl)) {
    return res.status(400).end();
  }
  const cfg = loadConfig();
  try {
    const upstream = await fetch(targetUrl, { headers: getSourceHeaders(source, cfg) });
    if (!upstream.ok) return res.status(upstream.status).end();
    const ct = upstream.headers.get('content-type') || 'image/png';
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch {
    res.status(502).end();
  }
}

module.exports = {
  handleHlsProxy,
  handleDirectStreamProxy,
  handleImageProxy,
  makeProxyHref
};
