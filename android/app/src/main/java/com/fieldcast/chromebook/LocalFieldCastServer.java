package com.fieldcast.chromebook;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight, multi-threaded embedded HTTP/1.1 server bound to 127.0.0.1:<ephemeral-port>.
 * Serves the FieldCast web UI from assets/www/ and implements every /api/* route + streaming HLS/audio proxy.
 */
public class LocalFieldCastServer {
    private final Context context;
    private final EspnNflService nflService;
    private final EspnNflService ncaafService;
    private final EspnMultiSportService multiSportService;
    private final MediaTunerService mediaService;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    private ServerSocket serverSocket;
    private volatile boolean running = false;
    private int port = 0;

    public LocalFieldCastServer(Context context) {
        this.context = context.getApplicationContext();
        this.nflService = new EspnNflService();
        this.ncaafService = new EspnNflService("ncaaf", EspnNflService.ESPN_NCAAF_BASE);
        this.multiSportService = new EspnMultiSportService();
        this.mediaService = new MediaTunerService(this.context);
    }

    public int start() throws IOException {
        if (running) return port;
        serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;

        pool.execute(() -> {
            while (running && !serverSocket.isClosed()) {
                try {
                    Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        });
        return port;
    }

    public void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (IOException ignored) {}
        pool.shutdownNow();
    }

    public int getPort() {
        return port;
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] reqParts = requestLine.split(" ");
            if (reqParts.length < 2) return;

            String method = reqParts[0].toUpperCase(Locale.ROOT);
            String fullTarget = reqParts[1];
            String path = fullTarget;
            String queryStr = "";
            int qIdx = fullTarget.indexOf('?');
            if (qIdx >= 0) {
                path = fullTarget.substring(0, qIdx);
                queryStr = fullTarget.substring(qIdx + 1);
            }

            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    headers.put(line.substring(0, colon).trim().toLowerCase(Locale.ROOT), line.substring(colon + 1).trim());
                }
            }

            if ("OPTIONS".equals(method)) {
                sendBytes(out, 204, "No Content", "text/plain", new byte[0]);
                return;
            }

            byte[] bodyBytes = new byte[0];
            int contentLen = 0;
            if (headers.containsKey("content-length")) {
                try { contentLen = Integer.parseInt(headers.get("content-length")); } catch (Exception ignored) {}
            }
            if (contentLen > 0 && contentLen < 2 * 1024 * 1024) {
                bodyBytes = readExact(in, contentLen);
            }

            Map<String, String> query = parseQuery(queryStr);
            route(method, path, query, headers, bodyBytes, out);
        } catch (Exception ignored) {
            // Client closed connection or timeout
        }
    }

    private void route(String method, String path, Map<String, String> query,
                       Map<String, String> reqHeaders, byte[] body, OutputStream out) throws Exception {
        if ("/api/health".equals(path)) {
            String appVer = "1.10.0";
            try {
                appVer = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            } catch (Exception ignored) {}
            JSONObject h = new JSONObject()
                .put("ok", true)
                .put("service", "fieldcast-chromebook")
                .put("version", appVer)
                .put("adb", false)
                .put("timestamp", Instant.now().toString());
            sendJson(out, 200, h.toString());
            return;
        }

        if ("/api/sports".equals(path)) {
            JSONArray sp = new JSONArray()
                .put(new JSONObject().put("id", "nfl").put("name", "NFL").put("sportType", "football").put("supported", true))
                .put(new JSONObject().put("id", "ncaaf").put("name", "NCAAF").put("sportType", "football").put("isCollege", true).put("supported", true))
                .put(new JSONObject().put("id", "mlb").put("name", "MLB").put("sportType", "baseball").put("supported", true))
                .put(new JSONObject().put("id", "ncaam").put("name", "NCAAM").put("sportType", "basketball").put("supported", true))
                .put(new JSONObject().put("id", "ncaaw").put("name", "NCAAW").put("sportType", "basketball").put("supported", true))
                .put(new JSONObject().put("id", "nba").put("name", "NBA").put("sportType", "basketball").put("supported", true));
            sendJson(out, 200, new JSONObject().put("sports", sp).toString());
            return;
        }

        if ("/api/preferences".equals(path)) {
            if ("GET".equals(method)) {
                sendJson(out, 200, mediaService.getPreferences().toString());
            } else if ("PUT".equals(method)) {
                JSONObject payload = new JSONObject(new String(body, StandardCharsets.UTF_8));
                JSONObject saved = mediaService.savePreferences(payload);
                sendJson(out, 200, saved.put("ok", true).toString());
            }
            return;
        }

        if (path.startsWith("/api/sports/")) {
            String rest = path.substring("/api/sports/".length());
            String[] segs = rest.split("/");
            if (segs.length >= 2) {
                String sport = segs[0].toLowerCase(Locale.ROOT);
                if ("ncaab".equals(sport)) sport = "ncaam";
                if ("cfb".equals(sport)) sport = "ncaaf";
                String action = segs[1];
                String mode = "demo".equals(query.get("mode")) ? "demo" : "live";
                String dates = query.get("dates");
                try {
                    if ("teams".equals(action)) {
                        sendJson(out, 200, multiSportService.getTeams(sport).toString());
                        return;
                    }
                    if ("scoreboard".equals(action)) {
                        JSONObject sb = "nfl".equals(sport)
                            ? nflService.getScoreboard(mode, dates)
                            : ("ncaaf".equals(sport)
                                ? ncaafService.getScoreboard(mode, dates)
                                : multiSportService.getScoreboard(sport, mode, dates));
                        sendJson(out, 200, sb.toString());
                        return;
                    }
                    if ("games".equals(action) && segs.length >= 3) {
                        String eventId = segs[2];
                        JSONObject sum = "nfl".equals(sport)
                            ? nflService.getGameSummary(eventId, mode)
                            : ("ncaaf".equals(sport)
                                ? ncaafService.getGameSummary(eventId, mode)
                                : multiSportService.getGameSummary(sport, eventId, mode, dates));
                        sendJson(out, 200, sum.toString());
                        return;
                    }
                } catch (Exception e) {
                    sendJson(out, 502, new JSONObject().put("error", e.getMessage()).toString());
                    return;
                }
            }
        }

        if ("/api/media/config".equals(path)) {
            if ("GET".equals(method)) {
                sendJson(out, 200, mediaService.getSafeConfig().toString());
            } else if ("PUT".equals(method)) {
                JSONObject payload = new JSONObject(new String(body, StandardCharsets.UTF_8));
                JSONObject saved = mediaService.saveConfig(payload);
                sendJson(out, 200, new JSONObject().put("ok", true).put("config", saved).toString());
            }
            return;
        }

        if ("/api/media/test".equals(path) && "POST".equals(method)) {
            JSONObject payload = new JSONObject(new String(body, StandardCharsets.UTF_8));
            JSONObject res = mediaService.testConnection(payload.optString("source", ""), payload.optJSONObject("config"));
            sendJson(out, 200, res.toString());
            return;
        }

        if ("/api/media/channels".equals(path)) {
            sendJson(out, 200, mediaService.listAllChannels().toString());
            return;
        }

        if ("/api/media/tune".equals(path) && "POST".equals(method)) {
            try {
                JSONObject payload = new JSONObject(new String(body, StandardCharsets.UTF_8));
                JSONObject res = mediaService.tune(payload);
                sendJson(out, 200, res.toString());
            } catch (Exception e) {
                sendJson(out, 502, new JSONObject().put("ok", false).put("error", e.getMessage()).toString());
            }
            return;
        }

        if ("/api/media/stop".equals(path) && "POST".equals(method)) {
            sendJson(out, 200, "{\"ok\":true}");
            return;
        }

        if (path.startsWith("/api/streamer/")) {
            JSONObject err = new JSONObject()
                .put("ok", false)
                .put("adbAvailable", false)
                .put("error", "Google TV Streamer ADB control requires your FieldCast Docker LAN server. Enter its URL in Tuners & Lab -> Remote FieldCast Lab URL.");
            sendJson(out, 400, err.toString());
            return;
        }

        if ("/api/media/proxy/hls".equals(path)) {
            proxyStream(query.get("url"), query.get("source"), reqHeaders, true, out);
            return;
        }

        if ("/api/media/proxy/stream".equals(path) || "/api/media/proxy/image".equals(path)) {
            proxyStream(query.get("url"), query.get("source"), reqHeaders, false, out);
            return;
        }

        // Static assets from assets/www/
        serveAsset(path, out);
    }

    private void proxyStream(String targetUrl, String source, Map<String, String> reqHeaders,
                             boolean rewriteHls, OutputStream out) throws Exception {
        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            sendJson(out, 400, "{\"error\":\"Valid http/https url required\"}");
            return;
        }

        HttpURLConnection conn = (HttpURLConnection) new URL(targetUrl).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(20000);
        Map<String, String> authHeaders = mediaService.getSourceHeaders(source);
        for (Map.Entry<String, String> e : authHeaders.entrySet()) {
            conn.setRequestProperty(e.getKey(), e.getValue());
        }
        if (reqHeaders.containsKey("range")) {
            conn.setRequestProperty("Range", reqHeaders.get("range"));
        }

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            sendJson(out, code, "{\"error\":\"Upstream HTTP " + code + "\"}");
            return;
        }

        String ct = conn.getContentType() != null ? conn.getContentType() : "application/octet-stream";
        String finalUrl = conn.getURL() != null ? conn.getURL().toString() : targetUrl;
        boolean isPlaylist = rewriteHls && (ct.toLowerCase(Locale.ROOT).contains("mpegurl")
            || finalUrl.toLowerCase(Locale.ROOT).contains(".m3u8"));

        if (isPlaylist) {
            try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                String rewritten = MediaTunerService.rewriteM3u8(bos.toString(StandardCharsets.UTF_8.name()), finalUrl, source);
                sendBytes(out, 200, "OK", "application/vnd.apple.mpegurl; charset=utf-8", rewritten.getBytes(StandardCharsets.UTF_8));
            } finally {
                conn.disconnect();
            }
            return;
        }

        // Stream binary segment or continuous Icecast live audio directly without buffering whole response
        long contentLen = conn.getContentLengthLong();
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(code).append(" OK\r\n");
        hdr.append("Content-Type: ").append(ct).append("\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Cache-Control: no-cache\r\n");
        if (contentLen >= 0) {
            hdr.append("Content-Length: ").append(contentLen).append("\r\n");
        }
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.flush();

        try (InputStream is = conn.getInputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                out.write(buf, 0, n);
                out.flush();
            }
        } finally {
            conn.disconnect();
        }
    }

    private void serveAsset(String path, OutputStream out) throws IOException {
        String clean = (path == null || "/".equals(path)) ? "index.html" : path.replaceFirst("^/+", "");
        if (clean.contains("..")) {
            sendBytes(out, 403, "Forbidden", "text/plain", "Forbidden".getBytes(StandardCharsets.UTF_8));
            return;
        }
        AssetManager am = context.getAssets();
        try (InputStream is = am.open("www/" + clean); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            sendBytes(out, 200, "OK", guessMime(clean), bos.toByteArray());
        } catch (IOException e) {
            // SPA fallback to index.html
            try (InputStream is = am.open("www/index.html"); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                sendBytes(out, 200, "OK", "text/html; charset=utf-8", bos.toByteArray());
            }
        }
    }

    private static String guessMime(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    private static void sendJson(OutputStream out, int code, String json) throws IOException {
        sendBytes(out, code, code == 200 ? "OK" : "Error", "application/json; charset=utf-8", json.getBytes(StandardCharsets.UTF_8));
    }

    private static void sendBytes(OutputStream out, int code, String status, String mime, byte[] data) throws IOException {
        String hdr = "HTTP/1.1 " + code + " " + status + "\r\n"
            + "Content-Type: " + mime + "\r\n"
            + "Content-Length: " + data.length + "\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET, POST, PUT, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Content-Type\r\n"
            + "Cache-Control: no-cache\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
        if (data.length > 0) out.write(data);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
        }
        if (b == -1 && bos.size() == 0) return null;
        return bos.toString(StandardCharsets.ISO_8859_1.name());
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] out = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(out, off, len - off);
            if (n == -1) break;
            off += n;
        }
        return out;
    }

    private static Map<String, String> parseQuery(String qs) {
        Map<String, String> map = new HashMap<>();
        if (qs == null || qs.isEmpty()) return map;
        for (String pair : qs.split("&")) {
            int eq = pair.indexOf('=');
            try {
                if (eq > 0) {
                    map.put(URLDecoder.decode(pair.substring(0, eq), "UTF-8"),
                        URLDecoder.decode(pair.substring(eq + 1), "UTF-8"));
                } else if (!pair.isEmpty()) {
                    map.put(URLDecoder.decode(pair, "UTF-8"), "");
                }
            } catch (Exception ignored) {}
        }
        return map;
    }
}
