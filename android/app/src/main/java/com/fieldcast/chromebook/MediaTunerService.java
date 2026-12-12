package com.fieldcast.chromebook;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Local Homelab Media & Tuner Service for Android/Chromebook.
 * Persists config in app-private filesDir/config.json and integrates:
 *  - Jellyfin Live TV API
 *  - Plex Live TV / DVR API
 *  - Direct HDHomeRun discovery & lineup
 *  - M3U / IPTV / Radio playlists
 *  - CORS-free HLS manifest rewriting
 */
public class MediaTunerService {
    private final File configFile;

    public MediaTunerService(Context context) {
        this.configFile = new File(context.getFilesDir(), "fieldcast_config.json");
    }

    private JSONObject defaultConfig() throws JSONException {
        JSONObject cfg = new JSONObject();
        cfg.put("jellyfin", new JSONObject().put("url", "").put("apiKey", "").put("userId", ""));
        cfg.put("plex", new JSONObject().put("url", "").put("token", ""));
        cfg.put("hdhomerun", new JSONObject().put("url", ""));
        cfg.put("m3u", new JSONObject().put("url", ""));
        cfg.put("presets", new JSONArray());
        cfg.put("networkBindings", new JSONObject());
        cfg.put("streamingFallback", "smart");
        cfg.put("googleTv", new JSONObject().put("host", "").put("captureChannel", JSONObject.NULL));
        cfg.put("favorites", new JSONObject()
            .put("nfl", new JSONArray())
            .put("ncaaf", new JSONArray())
            .put("mlb", new JSONArray())
            .put("ncaam", new JSONArray())
            .put("ncaaw", new JSONArray())
            .put("nba", new JSONArray()));
        cfg.put("preferences", new JSONObject().put("defaultSport", "nfl"));
        return cfg;
    }

    public synchronized JSONObject loadConfig() throws JSONException {
        JSONObject base = defaultConfig();
        if (!configFile.exists()) return base;
        try (FileInputStream fis = new FileInputStream(configFile); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
            JSONObject saved = new JSONObject(bos.toString(StandardCharsets.UTF_8.name()));
            if (saved.has("jellyfin")) base.put("jellyfin", saved.getJSONObject("jellyfin"));
            if (saved.has("plex")) base.put("plex", saved.getJSONObject("plex"));
            if (saved.has("hdhomerun")) base.put("hdhomerun", saved.getJSONObject("hdhomerun"));
            if (saved.has("m3u")) base.put("m3u", saved.getJSONObject("m3u"));
            if (saved.has("presets")) base.put("presets", saved.getJSONArray("presets"));
            if (saved.has("networkBindings")) base.put("networkBindings", saved.getJSONObject("networkBindings"));
            if (saved.has("streamingFallback")) base.put("streamingFallback", saved.optString("streamingFallback", "smart"));
            if (saved.has("googleTv")) base.put("googleTv", saved.getJSONObject("googleTv"));
            if (saved.has("favorites")) base.put("favorites", saved.getJSONObject("favorites"));
            if (saved.has("preferences")) base.put("preferences", saved.getJSONObject("preferences"));
        } catch (Exception ignored) {}
        return base;
    }

    public synchronized JSONObject saveConfig(JSONObject partial) throws Exception {
        JSONObject cur = loadConfig();
        if (partial.has("jellyfin")) {
            JSONObject jfIn = partial.getJSONObject("jellyfin");
            JSONObject jfCur = cur.getJSONObject("jellyfin");
            String apiKey = jfIn.optString("apiKey", jfCur.optString("apiKey", ""));
            if ("***SET***".equals(apiKey)) apiKey = jfCur.optString("apiKey", "");
            jfCur.put("url", stripTrailingSlash(jfIn.optString("url", jfCur.optString("url", ""))));
            jfCur.put("apiKey", apiKey.trim());
            jfCur.put("userId", jfIn.optString("userId", jfCur.optString("userId", "")).trim());
        }
        if (partial.has("plex")) {
            JSONObject pxIn = partial.getJSONObject("plex");
            JSONObject pxCur = cur.getJSONObject("plex");
            String token = pxIn.optString("token", pxCur.optString("token", ""));
            if ("***SET***".equals(token)) token = pxCur.optString("token", "");
            pxCur.put("url", stripTrailingSlash(pxIn.optString("url", pxCur.optString("url", ""))));
            pxCur.put("token", token.trim());
        }
        if (partial.has("hdhomerun")) {
            JSONObject h = partial.getJSONObject("hdhomerun");
            cur.getJSONObject("hdhomerun").put("url", stripTrailingSlash(h.optString("url", "")));
        }
        if (partial.has("m3u")) {
            JSONObject m = partial.getJSONObject("m3u");
            cur.getJSONObject("m3u").put("url", m.optString("url", "").trim());
        }
        if (partial.has("presets")) {
            cur.put("presets", partial.getJSONArray("presets"));
        }
        if (partial.has("networkBindings") && partial.optJSONObject("networkBindings") != null) {
            JSONObject nbCur = cur.optJSONObject("networkBindings");
            if (nbCur == null) nbCur = new JSONObject();
            JSONObject nbIn = partial.getJSONObject("networkBindings");
            java.util.Iterator<String> keys = nbIn.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                if (nbIn.isNull(k)) {
                    nbCur.remove(k);
                } else {
                    JSONObject v = nbIn.optJSONObject(k);
                    if (v == null || v.optString("channelId", "").isEmpty()) nbCur.remove(k);
                    else nbCur.put(k, v);
                }
            }
            cur.put("networkBindings", nbCur);
        }
        if (partial.has("streamingFallback")) {
            String fb = partial.optString("streamingFallback", "smart");
            if ("smart".equals(fb) || "yttv".equals(fb) || "network".equals(fb) || "gtv".equals(fb) || "off".equals(fb)) {
                cur.put("streamingFallback", fb);
            }
        }
        if (partial.has("googleTv") && partial.optJSONObject("googleTv") != null) {
            JSONObject gIn = partial.getJSONObject("googleTv");
            JSONObject gCur = cur.optJSONObject("googleTv");
            if (gCur == null) gCur = new JSONObject();
            gCur.put("host", gIn.optString("host", gCur.optString("host", "")).trim());
            if (gIn.has("captureChannel")) {
                gCur.put("captureChannel", gIn.isNull("captureChannel") ? JSONObject.NULL : gIn.optJSONObject("captureChannel"));
            }
            if (gIn.has("deepLinks") && gIn.optJSONObject("deepLinks") != null) {
                gCur.put("deepLinks", gIn.getJSONObject("deepLinks"));
            }
            cur.put("googleTv", gCur);
        }
        if (partial.has("favorites") && partial.optJSONObject("favorites") != null) {
            cur.put("favorites", partial.getJSONObject("favorites"));
        }
        if (partial.has("preferences") && partial.optJSONObject("preferences") != null) {
            cur.put("preferences", partial.getJSONObject("preferences"));
        }
        try (FileOutputStream fos = new FileOutputStream(configFile)) {
            fos.write(cur.toString(2).getBytes(StandardCharsets.UTF_8));
        }
        return getSafeConfig();
    }

    public JSONObject getPreferences() throws JSONException {
        JSONObject cfg = loadConfig();
        return new JSONObject()
            .put("favorites", cfg.getJSONObject("favorites"))
            .put("preferences", cfg.getJSONObject("preferences"));
    }

    public JSONObject savePreferences(JSONObject partial) throws Exception {
        saveConfig(partial);
        return getPreferences();
    }

    public JSONObject getSafeConfig() throws JSONException {
        JSONObject cfg = loadConfig();
        JSONObject jf = cfg.getJSONObject("jellyfin");
        JSONObject px = cfg.getJSONObject("plex");
        JSONObject out = new JSONObject();
        out.put("jellyfin", new JSONObject()
            .put("url", jf.optString("url", ""))
            .put("hasApiKey", !jf.optString("apiKey", "").isEmpty())
            .put("apiKey", jf.optString("apiKey", "").isEmpty() ? "" : "***SET***")
            .put("userId", jf.optString("userId", "")));
        out.put("plex", new JSONObject()
            .put("url", px.optString("url", ""))
            .put("hasToken", !px.optString("token", "").isEmpty())
            .put("token", px.optString("token", "").isEmpty() ? "" : "***SET***"));
        out.put("hdhomerun", cfg.getJSONObject("hdhomerun"));
        out.put("m3u", cfg.getJSONObject("m3u"));
        out.put("presets", cfg.getJSONArray("presets"));
        out.put("networkBindings", cfg.getJSONObject("networkBindings"));
        out.put("streamingFallback", cfg.optString("streamingFallback", "smart"));
        out.put("googleTv", cfg.optJSONObject("googleTv") != null ? cfg.getJSONObject("googleTv") : new JSONObject().put("host", "").put("captureChannel", JSONObject.NULL));
        return out;
    }

    public Map<String, String> getSourceHeaders(String source) {
        Map<String, String> headers = new HashMap<>();
        headers.put("User-Agent", "FieldCast-Chromebook/1.0");
        try {
            JSONObject cfg = loadConfig();
            if ("jellyfin".equals(source)) {
                String key = cfg.getJSONObject("jellyfin").optString("apiKey", "");
                if (!key.isEmpty()) {
                    String auth = "MediaBrowser Client=\"FieldCast\", Device=\"Chromebook\", DeviceId=\"fieldcast-cb\", Version=\"1.0.0\", Token=\"" + key + "\"";
                    headers.put("Authorization", auth);
                    headers.put("X-Emby-Authorization", auth);
                    headers.put("X-Emby-Token", key);
                }
            } else if ("plex".equals(source)) {
                String tok = cfg.getJSONObject("plex").optString("token", "");
                if (!tok.isEmpty()) {
                    headers.put("X-Plex-Token", tok);
                    headers.put("X-Plex-Client-Identifier", "fieldcast-chromebook-client");
                    headers.put("X-Plex-Product", "FieldCast");
                    headers.put("X-Plex-Platform", "Chrome");
                }
            }
        } catch (Exception ignored) {}
        return headers;
    }

    private String httpGet(String urlStr, Map<String, String> headers) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(8000);
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) {
                conn.setRequestProperty(e.getKey(), e.getValue());
            }
        }
        conn.setRequestProperty("Accept", "application/json, text/plain, */*");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new Exception("HTTP " + code);
        }
        try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toString(StandardCharsets.UTF_8.name());
        } finally {
            conn.disconnect();
        }
    }

    private String httpPost(String urlStr, Map<String, String> headers, String jsonBody) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(8000);
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) {
                conn.setRequestProperty(e.getKey(), e.getValue());
            }
        }
        conn.setRequestProperty("Accept", "application/json");
        if (jsonBody != null) {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = conn.getOutputStream()) {
                os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
            }
        }
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new Exception("HTTP " + code);
        }
        try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toString(StandardCharsets.UTF_8.name());
        } finally {
            conn.disconnect();
        }
    }

    public JSONObject testConnection(String source, JSONObject override) throws JSONException {
        JSONObject saved = loadConfig();
        try {
            if ("jellyfin".equals(source)) {
                JSONObject s = saved.getJSONObject("jellyfin");
                String url = stripTrailingSlash(override != null ? override.optString("url", s.optString("url", "")) : s.optString("url", ""));
                String key = override != null ? override.optString("apiKey", s.optString("apiKey", "")) : s.optString("apiKey", "");
                if ("***SET***".equals(key)) key = s.optString("apiKey", "");
                if (url.isEmpty() || key.isEmpty()) return new JSONObject().put("ok", false).put("error", "URL and API Key required.");
                Map<String, String> h = new HashMap<>();
                String auth = "MediaBrowser Client=\"FieldCast\", Device=\"Chromebook\", DeviceId=\"fieldcast-cb\", Version=\"1.0.0\", Token=\"" + key + "\"";
                h.put("Authorization", auth);
                h.put("X-Emby-Authorization", auth);
                h.put("X-Emby-Token", key);
                JSONObject info = new JSONObject(httpGet(url + "/System/Info", h));
                return new JSONObject().put("ok", true)
                    .put("serverName", info.optString("ServerName", "Jellyfin"))
                    .put("version", info.optString("Version", ""));
            }
            if ("plex".equals(source)) {
                JSONObject s = saved.getJSONObject("plex");
                String url = stripTrailingSlash(override != null ? override.optString("url", s.optString("url", "")) : s.optString("url", ""));
                String tok = override != null ? override.optString("token", s.optString("token", "")) : s.optString("token", "");
                if ("***SET***".equals(tok)) tok = s.optString("token", "");
                if (url.isEmpty() || tok.isEmpty()) return new JSONObject().put("ok", false).put("error", "URL and X-Plex-Token required.");
                Map<String, String> h = new HashMap<>();
                h.put("X-Plex-Token", tok);
                JSONObject info = new JSONObject(httpGet(url + "/?X-Plex-Token=" + enc(tok), h));
                JSONObject mc = info.optJSONObject("MediaContainer");
                int dvrs = 0;
                try {
                    JSONObject dr = new JSONObject(httpGet(url + "/livetv/dvrs?X-Plex-Token=" + enc(tok), h));
                    JSONArray arr = dr.optJSONObject("MediaContainer") != null ? dr.optJSONObject("MediaContainer").optJSONArray("Dvr") : null;
                    if (arr != null) dvrs = arr.length();
                } catch (Exception ignored) {}
                return new JSONObject().put("ok", true)
                    .put("serverName", mc != null ? mc.optString("friendlyName", "Plex") : "Plex")
                    .put("dvrCount", dvrs);
            }
            if ("hdhomerun".equals(source)) {
                String url = stripTrailingSlash(override != null ? override.optString("url", "") : saved.getJSONObject("hdhomerun").optString("url", ""));
                if (url.isEmpty()) return new JSONObject().put("ok", false).put("error", "HDHomeRun URL required.");
                JSONObject info = new JSONObject(httpGet(url + "/discover.json", null));
                return new JSONObject().put("ok", true)
                    .put("friendlyName", info.optString("FriendlyName", info.optString("ModelNumber", "HDHomeRun")))
                    .put("tunerCount", info.optInt("TunerCount", 0));
            }
            if ("m3u".equals(source)) {
                String url = override != null ? override.optString("url", "") : saved.getJSONObject("m3u").optString("url", "");
                if (url.isEmpty()) return new JSONObject().put("ok", false).put("error", "M3U URL required.");
                JSONArray chs = parseM3u(httpGet(url, null));
                return new JSONObject().put("ok", true).put("channelCount", chs.length());
            }
            if ("googletv".equals(source)) {
                return new JSONObject().put("ok", false).put(
                    "error",
                    "ADB Streamer control runs on your FieldCast Docker LAN server. Set Remote FieldCast Lab URL at the top of Settings to control your Google TV Streamer from Chromebook."
                );
            }
            return new JSONObject().put("ok", false).put("error", "Unknown source");
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", e.getMessage());
        }
    }

    public JSONObject listAllChannels() throws JSONException {
        JSONObject cfg = loadConfig();
        JSONObject sources = new JSONObject();

        // Jellyfin
        JSONObject jfCfg = cfg.getJSONObject("jellyfin");
        boolean jfConf = !jfCfg.optString("url", "").isEmpty() && !jfCfg.optString("apiKey", "").isEmpty();
        JSONObject jfRes = new JSONObject().put("configured", jfConf).put("channels", new JSONArray()).put("error", JSONObject.NULL);
        if (jfConf) {
            try { jfRes.put("channels", listJellyfinChannels(jfCfg)); }
            catch (Exception e) { jfRes.put("error", e.getMessage()); }
        }
        sources.put("jellyfin", jfRes);

        // Plex
        JSONObject pxCfg = cfg.getJSONObject("plex");
        boolean pxConf = !pxCfg.optString("url", "").isEmpty() && !pxCfg.optString("token", "").isEmpty();
        JSONObject pxRes = new JSONObject().put("configured", pxConf).put("channels", new JSONArray()).put("error", JSONObject.NULL);
        if (pxConf) {
            try { pxRes.put("channels", listPlexChannels(pxCfg)); }
            catch (Exception e) { pxRes.put("error", e.getMessage()); }
        }
        sources.put("plex", pxRes);

        // HDHomeRun
        String hdUrl = cfg.getJSONObject("hdhomerun").optString("url", "");
        JSONObject hdRes = new JSONObject().put("configured", !hdUrl.isEmpty()).put("channels", new JSONArray()).put("error", JSONObject.NULL);
        if (!hdUrl.isEmpty()) {
            try { hdRes.put("channels", listHdhrChannels(hdUrl)); }
            catch (Exception e) { hdRes.put("error", e.getMessage()); }
        }
        sources.put("hdhomerun", hdRes);

        // M3U
        String m3uUrl = cfg.getJSONObject("m3u").optString("url", "");
        JSONObject m3uRes = new JSONObject().put("configured", !m3uUrl.isEmpty()).put("channels", new JSONArray()).put("error", JSONObject.NULL);
        if (!m3uUrl.isEmpty()) {
            try { m3uRes.put("channels", parseM3u(httpGet(m3uUrl, null))); }
            catch (Exception e) { m3uRes.put("error", e.getMessage()); }
        }
        sources.put("m3u", m3uRes);

        // Presets
        JSONArray presetsIn = cfg.getJSONArray("presets");
        JSONArray presetsOut = new JSONArray();
        for (int i = 0; i < presetsIn.length(); i++) {
            JSONObject p = presetsIn.optJSONObject(i);
            if (p == null) continue;
            String mt = p.optString("mediaType", "video");
            presetsOut.put(new JSONObject()
                .put("id", p.optString("id", "preset-" + i))
                .put("source", "preset")
                .put("number", "")
                .put("name", p.optString("name", "Preset"))
                .put("networkTag", "")
                .put("isSportsLikely", true)
                .put("currentProgram", "audio".equals(mt) ? "Live Audio / Radio Preset" : "Saved Stream Preset")
                .put("mediaType", mt)
                .put("streamUrl", p.optString("url", "")));
        }
        sources.put("presets", new JSONObject().put("configured", presetsOut.length() > 0).put("channels", presetsOut).put("error", JSONObject.NULL));

        JSONObject gtvCfg = cfg.optJSONObject("googleTv");
        String gtvHost = gtvCfg != null ? gtvCfg.optString("host", "") : "";
        JSONObject gtvOut = new JSONObject()
            .put("configured", !gtvHost.isEmpty())
            .put("adbAvailable", false)
            .put("host", gtvHost)
            .put("captureChannel", (gtvCfg != null && gtvCfg.has("captureChannel")) ? gtvCfg.opt("captureChannel") : JSONObject.NULL)
            .put("apps", new JSONArray());

        return new JSONObject()
            .put("sources", sources)
            .put("networkBindings", cfg.getJSONObject("networkBindings"))
            .put("streamingFallback", cfg.optString("streamingFallback", "smart"))
            .put("googleTv", gtvOut);
    }

    private JSONArray listJellyfinChannels(JSONObject cfg) throws Exception {
        String url = cfg.getString("url");
        String key = cfg.getString("apiKey");
        Map<String, String> h = getSourceHeaders("jellyfin");
        String userId = cfg.optString("userId", "");
        if (userId.isEmpty()) {
            try {
                JSONArray users = new JSONArray(httpGet(url + "/Users", h));
                if (users.length() > 0) userId = users.getJSONObject(0).optString("Id", "");
            } catch (Exception ignored) {}
        }
        String qs = "AddCurrentProgram=true&EnableImageTypes=Primary" + (userId.isEmpty() ? "" : "&UserId=" + enc(userId));
        JSONObject data = new JSONObject(httpGet(url + "/LiveTv/Channels?" + qs, h));
        JSONArray items = data.optJSONArray("Items");
        List<JSONObject> list = new ArrayList<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject ch = items.optJSONObject(i);
                if (ch == null) continue;
                String name = ch.optString("Name", ch.optString("ChannelNumber", "Channel"));
                JSONObject cp = ch.optJSONObject("CurrentProgram");
                String prog = cp != null ? cp.optString("Name", "") : "";
                String net = detectNetwork(name + " " + prog);
                list.add(new JSONObject()
                    .put("id", ch.optString("Id", ""))
                    .put("source", "jellyfin")
                    .put("number", ch.optString("Number", ch.optString("ChannelNumber", "")))
                    .put("name", name)
                    .put("networkTag", net)
                    .put("isSportsLikely", !net.isEmpty() || (name + " " + prog).toLowerCase().contains("sport"))
                    .put("currentProgram", prog));
            }
        }
        sortChannels(list);
        JSONArray out = new JSONArray();
        for (JSONObject o : list) out.put(o);
        return out;
    }

    private JSONArray listPlexChannels(JSONObject cfg) throws Exception {
        String url = cfg.getString("url");
        String tok = cfg.getString("token");
        Map<String, String> h = getSourceHeaders("plex");
        JSONObject dvrResp = new JSONObject(httpGet(url + "/livetv/dvrs?X-Plex-Token=" + enc(tok), h));
        JSONArray dvrs = dvrResp.optJSONObject("MediaContainer") != null ? dvrResp.optJSONObject("MediaContainer").optJSONArray("Dvr") : null;
        List<JSONObject> list = new ArrayList<>();
        if (dvrs != null) {
            for (int i = 0; i < dvrs.length(); i++) {
                JSONObject dvr = dvrs.optJSONObject(i);
                if (dvr == null) continue;
                String dvrKey = dvr.optString("key", "");
                JSONArray mappings = dvr.optJSONArray("ChannelMapping");
                if (mappings == null) continue;
                for (int j = 0; j < mappings.length(); j++) {
                    JSONObject cm = mappings.optJSONObject(j);
                    if (cm == null || "0".equals(cm.optString("enabled", "1"))) continue;
                    String num = cm.optString("channelKey", cm.optString("deviceIdentifier", ""));
                    String name = cm.optString("channelName", cm.optString("lineupIdentifier", "Ch " + num));
                    String net = detectNetwork(name);
                    list.add(new JSONObject()
                        .put("id", dvrKey + "::" + num)
                        .put("source", "plex")
                        .put("number", num)
                        .put("name", name)
                        .put("networkTag", net)
                        .put("isSportsLikely", !net.isEmpty())
                        .put("currentProgram", "Plex Live TV"));
                }
            }
        }
        sortChannels(list);
        JSONArray out = new JSONArray();
        for (JSONObject o : list) out.put(o);
        return out;
    }

    private JSONArray listHdhrChannels(String baseUrl) throws Exception {
        JSONArray lineup = new JSONArray(httpGet(stripTrailingSlash(baseUrl) + "/lineup.json", null));
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < lineup.length(); i++) {
            JSONObject ch = lineup.optJSONObject(i);
            if (ch == null || ch.optBoolean("DRM", false)) continue;
            String num = ch.optString("GuideNumber", "");
            String name = ch.optString("GuideName", "Ch " + num);
            String net = detectNetwork(name);
            list.add(new JSONObject()
                .put("id", "hdhr-" + num)
                .put("source", "hdhomerun")
                .put("number", num)
                .put("name", name)
                .put("networkTag", net)
                .put("isSportsLikely", !net.isEmpty() || ch.optBoolean("Favorite", false))
                .put("currentProgram", ch.optBoolean("HD", false) ? "OTA HD Broadcast" : "OTA Broadcast")
                .put("streamUrl", ch.optString("URL", "")));
        }
        sortChannels(list);
        JSONArray out = new JSONArray();
        for (JSONObject o : list) out.put(o);
        return out;
    }

    private JSONArray parseM3u(String text) throws JSONException {
        String[] lines = text.split("\\r?\\n");
        JSONArray out = new JSONArray();
        String pendingName = null, pendingGroup = "";
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTINF")) {
                int comma = line.lastIndexOf(',');
                pendingName = comma >= 0 ? line.substring(comma + 1).trim() : "Stream";
                Matcher gm = Pattern.compile("group-title=\"([^\"]*)\"").matcher(line);
                pendingGroup = gm.find() ? gm.group(1) : "";
            } else if (!line.startsWith("#")) {
                String name = pendingName != null ? pendingName : ("Stream " + (out.length() + 1));
                String net = detectNetwork(name + " " + pendingGroup);
                boolean isAudio = line.toLowerCase().matches(".*\\.(mp3|aac|ogg|m4a|opus)(\\?.*)?$")
                    || (name + " " + pendingGroup).toLowerCase().contains("radio");
                out.put(new JSONObject()
                    .put("id", "m3u-" + (out.length() + 1))
                    .put("source", "m3u")
                    .put("number", String.valueOf(out.length() + 1))
                    .put("name", name)
                    .put("networkTag", net)
                    .put("isSportsLikely", !net.isEmpty())
                    .put("currentProgram", pendingGroup.isEmpty() ? (isAudio ? "Live Audio" : "M3U Stream") : pendingGroup)
                    .put("mediaType", isAudio ? "audio" : "video")
                    .put("streamUrl", line));
                pendingName = null;
                pendingGroup = "";
            }
        }
        return out;
    }

    public JSONObject tune(JSONObject req) throws Exception {
        String source = req.optString("source", "");
        String channelId = req.optString("channelId", "");
        String streamUrl = req.optString("streamUrl", "");
        String mode = req.optString("mode", "video");
        String mediaType = req.optString("mediaType", "");
        JSONObject cfg = loadConfig();

        if ("jellyfin".equals(source)) {
            JSONObject jf = cfg.getJSONObject("jellyfin");
            String base = jf.optString("url", "");
            String key = jf.optString("apiKey", "");
            if (base.isEmpty() || key.isEmpty()) throw new Exception("Jellyfin is not configured.");
            String session = "fc-" + System.currentTimeMillis();
            String upstream;
            if ("audio".equals(mode)) {
                upstream = base + "/Videos/" + enc(channelId) + "/master.m3u8?MediaSourceId=" + enc(channelId)
                    + "&DeviceId=fieldcast-cb&PlaySessionId=" + session
                    + "&AudioCodec=aac&AudioBitrate=192000&VideoCodec=h264&VideoBitrate=128000&MaxWidth=160&MaxHeight=90&Framerate=5&SegmentContainer=ts&ApiKey=" + enc(key);
            } else {
                upstream = base + "/Videos/" + enc(channelId) + "/master.m3u8?MediaSourceId=" + enc(channelId)
                    + "&DeviceId=fieldcast-cb&PlaySessionId=" + session
                    + "&VideoCodec=h264&AudioCodec=aac&VideoBitrate=6000000&AudioBitrate=192000&MaxWidth=1920&MaxHeight=1080&SegmentContainer=ts&ApiKey=" + enc(key);
            }
            return new JSONObject()
                .put("ok", true).put("source", "jellyfin").put("mode", mode).put("streamType", "hls")
                .put("playbackUrl", makeHlsProxyHref(upstream, "jellyfin"));
        }

        if ("plex".equals(source)) {
            JSONObject px = cfg.getJSONObject("plex");
            String base = px.optString("url", "");
            String tok = px.optString("token", "");
            if (base.isEmpty() || tok.isEmpty()) throw new Exception("Plex is not configured.");
            String[] parts = channelId.split("::");
            if (parts.length != 2) throw new Exception("Invalid Plex channel ID.");
            Map<String, String> h = getSourceHeaders("plex");
            String tuneUrl = base + "/livetv/dvrs/" + enc(parts[0]) + "/channels/" + enc(parts[1]) + "/tune?X-Plex-Token=" + enc(tok);
            JSONObject tuneData = new JSONObject(httpPost(tuneUrl, h, null));
            JSONObject mc = tuneData.optJSONObject("MediaContainer");
            String liveKey = "";
            if (mc != null) {
                for (String arrKey : new String[]{"MediaGrabOperation", "LiveTVSession", "Metadata"}) {
                    JSONArray arr = mc.optJSONArray(arrKey);
                    if (arr != null && arr.length() > 0 && arr.optJSONObject(0) != null) {
                        JSONObject s = arr.optJSONObject(0);
                        liveKey = s.optString("key", "/livetv/sessions/" + s.optString("id", ""));
                        break;
                    }
                }
            }
            String sid = "fc-" + UUID.randomUUID().toString().substring(0, 8);
            String upstream = base + "/video/:/transcode/universal/start.m3u8?path=" + enc(liveKey)
                + "&mediaIndex=0&partIndex=0&protocol=hls&fastSeek=1&directPlay=0&directStream=1&directStreamAudio=1"
                + "&maxVideoBitrate=" + ("audio".equals(mode) ? "200" : "8000")
                + "&videoResolution=" + ("audio".equals(mode) ? "320x180" : "1920x1080")
                + "&session=" + sid + "&X-Plex-Session-Identifier=" + sid
                + "&X-Plex-Client-Identifier=fieldcast-chromebook-client&X-Plex-Product=FieldCast&X-Plex-Platform=Chrome&X-Plex-Token=" + enc(tok);
            return new JSONObject()
                .put("ok", true).put("source", "plex").put("mode", mode).put("streamType", "hls")
                .put("playbackUrl", makeHlsProxyHref(upstream, "plex"));
        }

        if (streamUrl.isEmpty()) throw new Exception("streamUrl is required.");
        String lower = streamUrl.toLowerCase();
        boolean isHls = lower.contains(".m3u8");
        boolean isAudio = "audio".equals(mode) || "audio".equals(mediaType) || lower.matches(".*\\.(mp3|aac|ogg|m4a|opus)(\\?.*)?$");
        if (isHls) {
            return new JSONObject()
                .put("ok", true).put("source", source).put("mode", mode).put("streamType", "hls")
                .put("playbackUrl", makeHlsProxyHref(streamUrl, "direct"));
        }
        return new JSONObject()
            .put("ok", true).put("source", source).put("mode", mode).put("streamType", isAudio ? "audio" : "direct")
            .put("playbackUrl", "/api/media/proxy/stream?source=direct&url=" + enc(streamUrl));
    }

    public static String makeHlsProxyHref(String absoluteUrl, String source) {
        return "/api/media/proxy/hls?url=" + enc(absoluteUrl) + "&source=" + enc(source != null ? source : "direct");
    }

    public static String rewriteM3u8(String manifest, String baseUrl, String source) {
        String[] lines = manifest.split("\\r?\\n");
        StringBuilder sb = new StringBuilder();
        URI baseUri;
        try { baseUri = new URI(baseUrl); } catch (Exception e) { return manifest; }

        Pattern uriAttr = Pattern.compile("URI=\"([^\"]+)\"");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append(line).append("\n");
            } else if (trimmed.startsWith("#")) {
                if (trimmed.contains("URI=\"")) {
                    Matcher m = uriAttr.matcher(line);
                    StringBuffer rep = new StringBuffer();
                    while (m.find()) {
                        try {
                            String abs = baseUri.resolve(m.group(1)).toString();
                            m.appendReplacement(rep, Matcher.quoteReplacement("URI=\"" + makeHlsProxyHref(abs, source) + "\""));
                        } catch (Exception ex) {
                            m.appendReplacement(rep, Matcher.quoteReplacement(m.group(0)));
                        }
                    }
                    m.appendTail(rep);
                    sb.append(rep).append("\n");
                } else {
                    sb.append(line).append("\n");
                }
            } else {
                try {
                    String abs = baseUri.resolve(trimmed).toString();
                    sb.append(makeHlsProxyHref(abs, source)).append("\n");
                } catch (Exception ex) {
                    sb.append(line).append("\n");
                }
            }
        }
        return sb.toString();
    }

    private static String detectNetwork(String hay) {
        String h = (hay == null ? "" : hay).toLowerCase();
        if (h.matches(".*\\bcbs\\b.*")) return "CBS";
        if (h.matches(".*\\bfox\\b.*") && !h.contains("fs1")) return "FOX";
        if (h.matches(".*\\bnbc\\b.*")) return "NBC";
        if (h.matches(".*\\bespn\\b.*")) return "ESPN";
        if (h.matches(".*\\babc\\b.*")) return "ABC";
        if (h.matches(".*\\bnfl\\b.*")) return "NFL Network";
        return "";
    }

    private static void sortChannels(List<JSONObject> list) {
        Collections.sort(list, (a, b) -> {
            boolean sa = a.optBoolean("isSportsLikely", false);
            boolean sb = b.optBoolean("isSportsLikely", false);
            if (sa != sb) return sa ? -1 : 1;
            double na = parseDoubleSafe(a.optString("number", "9999"));
            double nb = parseDoubleSafe(b.optString("number", "9999"));
            return Double.compare(na, nb);
        });
    }

    private static double parseDoubleSafe(String s) {
        try { return Double.parseDouble(s.trim()); } catch (Exception e) { return 9999.0; }
    }

    private static String stripTrailingSlash(String s) {
        if (s == null) return "";
        return s.trim().replaceAll("/+$", "");
    }

    private static String enc(String s) {
        try { return URLEncoder.encode(s == null ? "" : s, "UTF-8"); } catch (Exception e) { return ""; }
    }
}
