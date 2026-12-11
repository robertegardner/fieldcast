/**
 * Live Stream Transcoder (FFmpeg)
 * Converts raw MPEG-TS streams (e.g. HDHomeRun OTA MPEG-2/HEVC + AC-3 audio)
 * into browser-native formats:
 *   - Video mode: Low-latency H.264 + stereo AAC HLS (.m3u8 + .ts segments)
 *   - Audio-Only mode: Direct stereo MP3 HTTP stream (zero video decode CPU)
 *
 * Manages active transcode sessions cleanly so HDHomeRun tuners are released
 * immediately on channel switch, stop, or client disconnect/timeout.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const BASE_TMP_DIR = path.join(os.tmpdir(), 'fieldcast-transcode');
const IDLE_TIMEOUT_MS = 25000;
const READY_TIMEOUT_MS = 18000;

const sessions = new Map();
let ffmpegAvailable = null;

function isValidHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function hasFfmpeg() {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 3000 });
    ffmpegAvailable = res.status === 0;
  } catch {
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

function needsTranscodeForBrowser(source, streamUrl) {
  if (source === 'hdhomerun') return true;
  if (!streamUrl) return false;
  const lower = streamUrl.toLowerCase();
  if (lower.includes('.m3u8')) return false;
  if (/\.(mp3|aac|ogg|m4a|opus)(\?|$)/.test(lower)) return false;
  // HDHomeRun URLs (http://ip:5004/auto/v4.1) or raw MPEG-TS streams
  return /\/auto\/v\d/i.test(lower) || /\.ts(\?|$)/i.test(lower);
}

function killProcessTree(proc) {
  if (!proc || proc.killed) return;
  try {
    proc.kill('SIGTERM');
  } catch {}
  setTimeout(() => {
    try {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    } catch {}
  }, 1200).unref();
}

function stopSession(sessionId) {
  const sess = sessions.get(sessionId);
  if (!sess) return;
  sessions.delete(sessionId);
  killProcessTree(sess.proc);
  try {
    fs.rmSync(sess.dir, { recursive: true, force: true });
  } catch {}
}

function stopAllSessions() {
  for (const id of [...sessions.keys()]) {
    stopSession(id);
  }
}

// Reap idle HLS sessions if the browser tab closed without calling /api/media/stop
const reaper = setInterval(() => {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.lastAccess > IDLE_TIMEOUT_MS) {
      console.log(`[Transcoder] Stopping idle HLS session ${id}`);
      stopSession(id);
    }
  }
}, 5000);
reaper.unref();

/**
 * Starts a live HLS transcoding session via FFmpeg and waits until the
 * initial playlist + first segment are ready for hls.js playback.
 */
async function startHlsSession(targetUrl) {
  if (!isValidHttpUrl(targetUrl)) {
    throw new Error('Valid http/https streamUrl is required.');
  }
  if (!hasFfmpeg()) {
    throw new Error(
      'Direct HDHomeRun/MPEG-TS streams require ffmpeg for browser playback. ' +
      'Rebuild the Docker image (ffmpeg is included) or install ffmpeg on your host, or tune via Jellyfin/Plex.'
    );
  }

  // Free any previously tuned session immediately so we don't hold multiple HDHomeRun tuners
  stopAllSessions();

  const sessionId = crypto.randomBytes(6).toString('hex');
  const sessionDir = path.join(BASE_TMP_DIR, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });

  const playlistPath = path.join(sessionDir, 'index.m3u8');
  const segmentPattern = path.join(sessionDir, 'seg_%05d.ts');

  const args = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-fflags', '+genpts+discardcorrupt',
    '-analyzeduration', '2000000',
    '-probesize', '2000000',
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '3',
    '-i', targetUrl,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vf', 'yadif=mode=0:parity=-1:deint=1,scale=w=min(iw\\,1280):h=-2',
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'main',
    '-level', '4.0',
    '-b:v', '3500k',
    '-maxrate', '4500k',
    '-bufsize', '7000k',
    '-g', '60',
    '-keyint_min', '60',
    '-sc_threshold', '0',
    '-c:a', 'aac',
    '-ac', '2',
    '-ar', '48000',
    '-b:a', '192k',
    '-f', 'hls',
    '-hls_time', '2',
    '-hls_list_size', '5',
    '-hls_flags', 'delete_segments+independent_segments+omit_endlist',
    '-hls_segment_filename', segmentPattern,
    playlistPath
  ];

  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderrBuf = '';
  proc.stderr.on('data', (chunk) => {
    stderrBuf = (stderrBuf + chunk.toString()).slice(-1200);
  });

  const sess = {
    id: sessionId,
    dir: sessionDir,
    proc,
    targetUrl,
    lastAccess: Date.now(),
    exited: false,
    exitCode: null
  };
  sessions.set(sessionId, sess);

  proc.on('exit', (code) => {
    sess.exited = true;
    sess.exitCode = code;
    // Remove directory if session already removed
    if (!sessions.has(sessionId)) {
      try {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      } catch {}
    }
  });

  // Wait until index.m3u8 exists and lists at least one finished .ts segment
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!sessions.has(sessionId)) {
      throw new Error('Transcode session was cancelled.');
    }
    if (sess.exited) {
      stopSession(sessionId);
      const detail = stderrBuf.trim().split('\n').slice(-2).join(' | ');
      throw new Error(`FFmpeg failed to tune stream (exit ${sess.exitCode})${detail ? `: ${detail}` : ''}`);
    }
    try {
      if (fs.existsSync(playlistPath)) {
        const content = fs.readFileSync(playlistPath, 'utf8');
        if (/seg_\d+\.ts/.test(content)) {
          sess.lastAccess = Date.now();
          return {
            sessionId,
            playlistUrl: `/api/media/transcode/${sessionId}/index.m3u8`
          };
        }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }

  stopSession(sessionId);
  const detail = stderrBuf.trim().split('\n').slice(-2).join(' | ');
  throw new Error(`Timed out waiting for tuner stream to start${detail ? `: ${detail}` : ''}`);
}

/**
 * GET /api/media/transcode/:sessionId/:filename
 * Serves live HLS playlist and .ts segments produced by FFmpeg.
 */
function serveHlsFile(req, res) {
  const { sessionId, filename } = req.params;
  const sess = sessions.get(sessionId);
  if (!sess) {
    return res.status(404).json({ error: 'Transcode session not found or expired.' });
  }
  if (!/^(index\.m3u8|seg_\d+\.ts)$/.test(filename)) {
    return res.status(400).json({ error: 'Invalid HLS asset name.' });
  }

  sess.lastAccess = Date.now();
  const filePath = path.join(sess.dir, filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).end();
  }

  if (filename.endsWith('.m3u8')) {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  } else {
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'no-cache');
  }
  res.setHeader('X-Accel-Buffering', 'no');

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(404).end();
    else res.end();
  });
  stream.pipe(res);
}

/**
 * GET /api/media/proxy/audio?url=...
 * Transcodes raw tuner/MPEG-TS audio (AC-3/EAC-3/MP2) to stereo MP3 on the fly
 * for instant browser <audio> playback with minimal CPU.
 */
function handleAudioTranscodeProxy(req, res) {
  const targetUrl = req.query.url;
  if (!targetUrl || !isValidHttpUrl(targetUrl)) {
    return res.status(400).json({ error: 'Valid http/https url parameter is required.' });
  }
  if (!hasFfmpeg()) {
    return res.status(500).json({
      error: 'Audio transcoding requires ffmpeg (included in Docker, or install ffmpeg on your host).'
    });
  }

  const args = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '3',
    '-i', targetUrl,
    '-vn',
    '-c:a', 'libmp3lame',
    '-ar', '48000',
    '-ac', '2',
    '-b:a', '192k',
    '-f', 'mp3',
    'pipe:1'
  ];

  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderrBuf = '';
  let started = false;

  proc.stderr.on('data', (chunk) => {
    stderrBuf = (stderrBuf + chunk.toString()).slice(-800);
  });

  req.on('close', () => {
    killProcessTree(proc);
  });

  proc.stdout.once('data', (firstChunk) => {
    started = true;
    res.status(200);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.write(firstChunk);
    proc.stdout.pipe(res);
  });

  proc.on('error', (err) => {
    if (!res.headersSent) {
      res.status(502).json({ error: `FFmpeg error: ${err.message}` });
    }
  });

  proc.on('exit', (code) => {
    if (!started && !res.headersSent) {
      const detail = stderrBuf.trim().split('\n').slice(-2).join(' | ');
      res.status(502).json({ error: `FFmpeg audio transcode failed (exit ${code})${detail ? `: ${detail}` : ''}` });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

module.exports = {
  hasFfmpeg,
  needsTranscodeForBrowser,
  startHlsSession,
  serveHlsFile,
  handleAudioTranscodeProxy,
  stopSession,
  stopAllSessions
};
