package com.fieldcast.chromebook;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Native Android ESPN Public NFL API Adapter with TTL caching & yardline normalization.
 * Mirrors server/adapters/nfl.js 1-to-1 so the FieldCast UI runs completely standalone on Chromebook.
 */
public class EspnNflService {
    public static final String ESPN_NFL_BASE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
    public static final String ESPN_NCAAF_BASE = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";
    private static final long SCOREBOARD_TTL_MS = 5000L;
    private static final long SUMMARY_TTL_MS = 4000L;

    private static final Map<String, String> CFB_CONF_IDS = new HashMap<>();
    static {
        CFB_CONF_IDS.put("1", "ACC");
        CFB_CONF_IDS.put("4", "Big 12");
        CFB_CONF_IDS.put("5", "Big Ten");
        CFB_CONF_IDS.put("8", "SEC");
        CFB_CONF_IDS.put("9", "Pac-12");
        CFB_CONF_IDS.put("12", "CUSA");
        CFB_CONF_IDS.put("15", "MAC");
        CFB_CONF_IDS.put("17", "MWC");
        CFB_CONF_IDS.put("18", "FBS Indep.");
        CFB_CONF_IDS.put("37", "Sun Belt");
        CFB_CONF_IDS.put("151", "American");
    }

    private final String sportId;
    private final String espnBase;
    private final boolean isCollege;

    public EspnNflService() {
        this("nfl", ESPN_NFL_BASE);
    }

    public EspnNflService(String sportId, String espnBase) {
        this.sportId = sportId;
        this.espnBase = espnBase;
        this.isCollege = "ncaaf".equals(sportId);
    }

    private static class CacheEntry {
        final JSONObject data;
        final long fetchedAt;
        CacheEntry(JSONObject data, long fetchedAt) {
            this.data = data;
            this.fetchedAt = fetchedAt;
        }
    }

    private volatile CacheEntry scoreboardCache = null;
    private final Map<String, CacheEntry> summaryCache = new ConcurrentHashMap<>();

    private String fetchUrl(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("User-Agent", "FieldCast-Chromebook/1.0");
        conn.setRequestProperty("Accept", "application/json");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new Exception("HTTP " + code + " from ESPN");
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

    private static String ensureHex(String color, String fallback) {
        if (color == null || color.trim().isEmpty()) return fallback;
        String c = color.trim().replaceFirst("^#", "");
        return c.matches("^[0-9a-fA-F]{6}$") ? ("#" + c) : fallback;
    }

    private static JSONArray parseLinescores(JSONArray arr) throws JSONException {
        JSONArray out = new JSONArray();
        if (arr == null || arr.length() == 0) {
            out.put(0).put(0).put(0).put(0);
            return out;
        }
        for (int i = 0; i < arr.length(); i++) {
            JSONObject l = arr.optJSONObject(i);
            if (l != null) {
                out.put(l.optInt("value", parseIntSafe(l.optString("displayValue", "0"), 0)));
            }
        }
        return out;
    }

    private static int parseIntSafe(String s, int fallback) {
        try {
            return (int) Double.parseDouble(s.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static JSONObject normalizeTeam(JSONObject comp, JSONObject sit) throws JSONException {
        JSONObject t = comp != null ? comp.optJSONObject("team") : null;
        if (t == null) t = new JSONObject();
        boolean isHome = comp != null && "home".equals(comp.optString("homeAway"));
        int timeouts = 3;
        if (sit != null) {
            timeouts = isHome ? sit.optInt("homeTimeouts", 3) : sit.optInt("awayTimeouts", 3);
        }

        String record = "";
        JSONArray records = comp != null ? comp.optJSONArray("records") : null;
        if (records != null) {
            for (int i = 0; i < records.length(); i++) {
                JSONObject r = records.optJSONObject(i);
                if (r != null && ("total".equals(r.optString("type")) || "overall".equals(r.optString("name")))) {
                    record = r.optString("summary", "");
                    break;
                }
            }
        }

        String logo = t.optString("logo", "");
        if (logo.isEmpty()) {
            JSONArray logos = t.optJSONArray("logos");
            if (logos != null && logos.length() > 0) {
                logo = logos.optJSONObject(0).optString("href", "");
            }
        }

        int rankNum = comp != null && comp.optJSONObject("curatedRank") != null
            ? comp.optJSONObject("curatedRank").optInt("current", 99) : 99;
        String confId = t.optString("conferenceId", "");
        String confName = CFB_CONF_IDS.getOrDefault(confId, "");

        JSONObject out = new JSONObject();
        out.put("id", comp != null ? comp.optString("id", t.optString("id", "")) : "");
        out.put("name", t.optString("name", t.optString("shortDisplayName", t.optString("abbreviation", ""))));
        out.put("shortDisplayName", t.optString("shortDisplayName", t.optString("name", "")));
        out.put("displayName", t.optString("displayName", t.optString("name", "")));
        out.put("abbreviation", t.optString("abbreviation", "TBD"));
        out.put("location", t.optString("location", ""));
        out.put("color", ensureHex(t.optString("color", ""), isHome ? "#1d4ed8" : "#b91c1c"));
        out.put("alternateColor", ensureHex(t.optString("alternateColor", ""), "#f8fafc"));
        out.put("logo", logo);
        out.put("score", parseIntSafe(comp != null ? comp.optString("score", "0") : "0", 0));
        out.put("record", record);
        out.put("rank", (rankNum >= 1 && rankNum <= 25) ? rankNum : JSONObject.NULL);
        out.put("conference", confName);
        out.put("linescores", parseLinescores(comp != null ? comp.optJSONArray("linescores") : null));
        out.put("timeouts", timeouts);
        out.put("winner", comp != null && comp.optBoolean("winner", false));
        return out;
    }

    private static JSONArray normalizeBroadcasts(JSONArray broadcasts) {
        Set<String> set = new LinkedHashSet<>();
        if (broadcasts != null) {
            for (int i = 0; i < broadcasts.length(); i++) {
                JSONObject b = broadcasts.optJSONObject(i);
                if (b == null) continue;
                JSONArray names = b.optJSONArray("names");
                if (names != null) {
                    for (int j = 0; j < names.length(); j++) {
                        String n = names.optString(j, "").trim();
                        if (!n.isEmpty()) set.add(n);
                    }
                }
                JSONObject media = b.optJSONObject("media");
                if (media != null) {
                    String sn = media.optString("shortName", "").trim();
                    if (!sn.isEmpty()) set.add(sn);
                }
            }
        }
        JSONArray out = new JSONArray();
        for (String n : set) out.put(n);
        return out;
    }

    private static String classifyPlayKind(JSONObject play) {
        JSONObject type = play.optJSONObject("type");
        String typeText = type != null ? type.optString("text", "").toLowerCase() : "";
        String text = play.optString("text", "").toLowerCase();
        boolean scoring = play.optBoolean("scoringPlay", false);

        if (scoring && (typeText.contains("touchdown") || text.contains("touchdown"))) return "touchdown";
        if (typeText.contains("field goal") || text.contains("field goal")) return "field_goal";
        if (typeText.contains("interception") || typeText.contains("fumble") || text.contains("intercepted")) return "turnover";
        if (typeText.contains("sack") || text.contains("sacked")) return "sack";
        if (typeText.contains("incompletion") || text.contains("incomplete")) return "incomplete";
        if (typeText.contains("pass")) return "pass";
        if (typeText.contains("rush") || typeText.contains("run")) return "rush";
        if (typeText.contains("punt")) return "punt";
        if (typeText.contains("kickoff") || typeText.contains("extra point")) return "kick";
        if (typeText.contains("penalty") || text.contains("penalty")) return "penalty";
        if (typeText.contains("timeout")) return "timeout";
        return "other";
    }

    private static Integer resolveYardLine(JSONObject pt, String homeId, String awayId) {
        if (pt == null) return null;
        JSONObject t = pt.optJSONObject("team");
        String teamId = t != null ? t.optString("id", "") : "";
        if (pt.has("yardsToEndzone") && !pt.isNull("yardsToEndzone")) {
            int yte = pt.optInt("yardsToEndzone", -1);
            if (yte >= 0) {
                if (teamId.equals(homeId)) return Math.max(0, Math.min(100, 100 - yte));
                if (teamId.equals(awayId)) return Math.max(0, Math.min(100, yte));
            }
        }
        if (pt.has("yardLine") && !pt.isNull("yardLine")) {
            return Math.max(0, Math.min(100, pt.optInt("yardLine", 50)));
        }
        return null;
    }

    private static JSONObject normalizePlay(JSONObject play, String homeId, String awayId, String fallbackTeamId) throws JSONException {
        JSONObject start = play.optJSONObject("start");
        JSONObject end = play.optJSONObject("end");
        String startTeamId = (start != null && start.optJSONObject("team") != null)
            ? start.optJSONObject("team").optString("id", fallbackTeamId)
            : fallbackTeamId;
        String endTeamId = (end != null && end.optJSONObject("team") != null)
            ? end.optJSONObject("team").optString("id", startTeamId)
            : startTeamId;

        Integer startYl = resolveYardLine(start, homeId, awayId);
        Integer endYl = resolveYardLine(end, homeId, awayId);
        String possSide = startTeamId.equals(homeId) ? "home" : (startTeamId.equals(awayId) ? "away" : null);

        int rawDown = start != null ? start.optInt("down", 0) : 0;
        String rawDd = start != null ? start.optString("downDistanceText", "") : "";
        if (rawDd.isEmpty() && end != null) rawDd = end.optString("downDistanceText", "");
        String cleanDd = (rawDown > 0 && !rawDd.trim().startsWith("&")) ? rawDd : "";

        JSONObject out = new JSONObject();
        out.put("id", play.optString("id", ""));
        out.put("sequence", parseIntSafe(play.optString("sequenceNumber", "0"), 0));
        out.put("text", play.optString("text", "").trim());
        out.put("playKind", classifyPlayKind(play));
        out.put("typeText", play.optJSONObject("type") != null ? play.optJSONObject("type").optString("text", "") : "");
        out.put("statYardage", play.optInt("statYardage", 0));
        out.put("scoringPlay", play.optBoolean("scoringPlay", false));
        out.put("scoreValue", play.optInt("scoreValue", 0));
        out.put("period", play.optJSONObject("period") != null ? play.optJSONObject("period").optInt("number", 1) : 1);
        out.put("clock", play.optJSONObject("clock") != null ? play.optJSONObject("clock").optString("displayValue", "") : "");
        out.put("awayScore", play.optInt("awayScore", 0));
        out.put("homeScore", play.optInt("homeScore", 0));
        out.put("possessionTeamId", startTeamId);
        out.put("endTeamId", endTeamId);
        out.put("possessionSide", possSide != null ? possSide : JSONObject.NULL);
        out.put("startYardLine", startYl != null ? startYl : JSONObject.NULL);
        out.put("endYardLine", endYl != null ? endYl : JSONObject.NULL);
        out.put("down", rawDown > 0 ? rawDown : 0);
        out.put("distance", rawDown > 0 && start != null ? start.optInt("distance", 0) : 0);
        out.put("downDistanceText", cleanDd);
        return out;
    }

    private static JSONObject normalizeDrive(JSONObject drive, String homeId, String awayId) throws JSONException {
        if (drive == null) return null;
        JSONObject team = drive.optJSONObject("team");
        String teamId = team != null ? team.optString("id", "") : "";
        JSONArray playsIn = drive.optJSONArray("plays");
        JSONArray playsOut = new JSONArray();
        if (playsIn != null) {
            for (int i = 0; i < playsIn.length(); i++) {
                JSONObject p = playsIn.optJSONObject(i);
                if (p != null) playsOut.put(normalizePlay(p, homeId, awayId, teamId));
            }
        }
        JSONObject out = new JSONObject();
        out.put("id", drive.optString("id", ""));
        out.put("description", drive.optString("description", ""));
        out.put("teamId", teamId);
        out.put("teamAbbr", team != null ? team.optString("abbreviation", team.optString("shortDisplayName", "")) : "");
        out.put("result", drive.optString("displayResult", drive.optString("result", "")));
        out.put("isScore", drive.optBoolean("isScore", false));
        out.put("plays", playsOut);
        return out;
    }

    private JSONObject normalizeScoreboardEvent(JSONObject ev, String weekLabel) throws JSONException {
        JSONArray comps = ev.optJSONArray("competitions");
        JSONObject comp = (comps != null && comps.length() > 0) ? comps.optJSONObject(0) : new JSONObject();
        JSONArray competitors = comp.optJSONArray("competitors");
        JSONObject homeComp = null, awayComp = null;
        if (competitors != null) {
            for (int i = 0; i < competitors.length(); i++) {
                JSONObject c = competitors.optJSONObject(i);
                if (c == null) continue;
                if ("home".equals(c.optString("homeAway"))) homeComp = c;
                else if ("away".equals(c.optString("homeAway"))) awayComp = c;
            }
            if (homeComp == null && competitors.length() > 0) homeComp = competitors.optJSONObject(0);
            if (awayComp == null && competitors.length() > 1) awayComp = competitors.optJSONObject(1);
        }

        JSONObject sitRaw = comp.optJSONObject("situation");
        JSONObject home = normalizeTeam(homeComp, sitRaw);
        JSONObject away = normalizeTeam(awayComp, sitRaw);

        JSONObject st = ev.optJSONObject("status");
        if (st == null) st = comp.optJSONObject("status");
        if (st == null) st = new JSONObject();
        JSONObject stType = st.optJSONObject("type");
        if (stType == null) stType = new JSONObject();

        JSONObject status = new JSONObject();
        status.put("state", stType.optString("state", "pre"));
        status.put("detail", stType.optString("detail", stType.optString("description", "")));
        status.put("shortDetail", stType.optString("shortDetail", stType.optString("detail", "")));
        status.put("clock", st.optString("displayClock", "0:00"));
        status.put("period", st.optInt("period", 0));
        status.put("isHalftime", "STATUS_HALFTIME".equals(stType.optString("name", "")));
        status.put("isFinal", stType.optBoolean("completed", false));

        JSONObject situation = null;
        if (sitRaw != null) {
            String possId = sitRaw.optString("possession", "");
            if (possId.isEmpty() && sitRaw.optJSONObject("lastPlay") != null && sitRaw.optJSONObject("lastPlay").optJSONObject("team") != null) {
                possId = sitRaw.optJSONObject("lastPlay").optJSONObject("team").optString("id", "");
            }
            String possSide = possId.equals(home.optString("id")) ? "home" : (possId.equals(away.optString("id")) ? "away" : null);
            Integer yl = sitRaw.has("yardLine") && !sitRaw.isNull("yardLine") ? sitRaw.optInt("yardLine") : null;
            Integer yte = (yl != null && possSide != null) ? ("home".equals(possSide) ? (100 - yl) : yl) : null;

            int rawDown = sitRaw.optInt("down", 0);
            String lastTxt = sitRaw.optJSONObject("lastPlay") != null ? sitRaw.optJSONObject("lastPlay").optString("text", "") : "";
            String ddText = sitRaw.optString("downDistanceText", "");
            String shortDd = sitRaw.optString("shortDownDistanceText", "");

            if (ddText.isEmpty() && rawDown <= 0) {
                String lower = lastTxt.toLowerCase();
                if (lower.contains("official timeout")) ddText = "OFFICIAL TIMEOUT";
                else if (lower.contains("timeout")) ddText = "TIMEOUT";
                else if (lower.contains("touchdown")) ddText = "EXTRA POINT / KICKOFF";
                else if (lower.contains("field goal")) ddText = "KICKOFF PENDING";
                else ddText = sitRaw.optString("possessionText", "").isEmpty() ? "LIVE BREAK" : ("BALL AT " + sitRaw.optString("possessionText"));
                if (shortDd.isEmpty()) shortDd = ddText;
            }

            situation = new JSONObject();
            situation.put("down", Math.max(0, rawDown));
            situation.put("distance", rawDown > 0 ? sitRaw.optInt("distance", 0) : 0);
            situation.put("yardLine", yl != null ? yl : JSONObject.NULL);
            situation.put("yardsToEndzone", yte != null ? yte : JSONObject.NULL);
            situation.put("downDistanceText", ddText);
            situation.put("shortDownDistanceText", shortDd);
            situation.put("possessionText", sitRaw.optString("possessionText", ""));
            situation.put("possessionTeamId", possId);
            situation.put("possessionSide", possSide != null ? possSide : JSONObject.NULL);
            situation.put("isRedZone", sitRaw.optBoolean("isRedZone", false) && rawDown > 0);
            situation.put("homeTimeouts", sitRaw.optInt("homeTimeouts", home.optInt("timeouts", 3)));
            situation.put("awayTimeouts", sitRaw.optInt("awayTimeouts", away.optInt("timeouts", 3)));
            situation.put("lastPlayText", lastTxt);
        }

        JSONArray confs = new JSONArray();
        Set<String> confSet = new LinkedHashSet<>();
        String awayConf = away.optString("conference", "");
        String homeConf = home.optString("conference", "");
        if (!awayConf.isEmpty()) confSet.add(awayConf);
        if (!homeConf.isEmpty()) confSet.add(homeConf);
        for (String c : confSet) confs.put(c);

        int aRank = away.isNull("rank") ? 99 : away.optInt("rank", 99);
        int hRank = home.isNull("rank") ? 99 : home.optInt("rank", 99);
        int topRank = Math.min(aRank, hRank);
        boolean isRanked = topRank <= 25;

        String noteHeadline = "";
        JSONArray notesArr = comp.optJSONArray("notes");
        if (notesArr != null && notesArr.length() > 0 && notesArr.optJSONObject(0) != null) {
            noteHeadline = notesArr.optJSONObject(0).optString("headline", "");
        }

        JSONObject game = new JSONObject();
        game.put("id", ev.optString("id", ""));
        game.put("sport", sportId);
        game.put("sportType", "football");
        game.put("isDemo", false);
        game.put("shortName", ev.optString("shortName", away.optString("abbreviation") + " @ " + home.optString("abbreviation")));
        game.put("name", ev.optString("name", ""));
        game.put("date", ev.optString("date", ""));
        game.put("week", !noteHeadline.isEmpty() ? noteHeadline : weekLabel);
        game.put("conferences", confs);
        game.put("isRanked", isRanked);
        game.put("topRank", isRanked ? topRank : JSONObject.NULL);
        game.put("status", status);
        game.put("away", away);
        game.put("home", home);
        game.put("situation", situation != null ? situation : JSONObject.NULL);
        game.put("broadcasts", normalizeBroadcasts(comp.optJSONArray("broadcasts")));

        JSONObject venueRaw = comp.optJSONObject("venue");
        if (venueRaw != null) {
            JSONObject addr = venueRaw.optJSONObject("address");
            game.put("venue", new JSONObject()
                .put("name", venueRaw.optString("fullName", ""))
                .put("city", addr != null ? addr.optString("city", "") : "")
                .put("state", addr != null ? addr.optString("state", "") : "")
                .put("indoor", venueRaw.optBoolean("indoor", false)));
        }

        JSONObject weatherRaw = ev.optJSONObject("weather");
        if (weatherRaw != null) {
            JSONObject w = new JSONObject().put("displayValue", weatherRaw.optString("displayValue", ""));
            if (weatherRaw.has("temperature") && !weatherRaw.isNull("temperature")) {
                w.put("temperature", weatherRaw.optInt("temperature"));
            }
            game.put("weather", w);
        }

        JSONArray oddsArr = comp.optJSONArray("odds");
        if (oddsArr != null && oddsArr.length() > 0 && oddsArr.optJSONObject(0) != null) {
            JSONObject o0 = oddsArr.optJSONObject(0);
            game.put("odds", new JSONObject()
                .put("details", o0.optString("details", ""))
                .put("overUnder", o0.opt("overUnder")));
        }

        return game;
    }

    public JSONObject getScoreboard(String mode, String dates) throws Exception {
        if ("demo".equals(mode)) return NflDemoService.getScoreboard();

        long now = System.currentTimeMillis();
        if (dates == null && scoreboardCache != null && (now - scoreboardCache.fetchedAt) < SCOREBOARD_TTL_MS) {
            return scoreboardCache.data;
        }

        String url;
        if (isCollege) {
            url = (dates != null && !dates.isEmpty())
                ? espnBase + "/scoreboard?groups=80&limit=300&dates=" + URLEncoder.encode(dates, "UTF-8")
                : espnBase + "/scoreboard?groups=80&limit=300";
        } else {
            url = (dates != null && !dates.isEmpty())
                ? espnBase + "/scoreboard?dates=" + URLEncoder.encode(dates, "UTF-8")
                : espnBase + "/scoreboard";
        }

        try {
            JSONObject raw = new JSONObject(fetchUrl(url));
            JSONObject weekObj = raw.optJSONObject("week");
            String weekLabel = (weekObj != null && weekObj.has("number")) ? ("Week " + weekObj.optInt("number")) : "";
            JSONObject seasonObj = raw.optJSONObject("season");
            String seasonYear = seasonObj != null ? String.valueOf(seasonObj.optInt("year", 2026)) : "";

            List<JSONObject> rawEvents = new ArrayList<>();
            Set<String> seenIds = new LinkedHashSet<>();
            JSONArray events = raw.optJSONArray("events");
            if (events != null) {
                for (int i = 0; i < events.length(); i++) {
                    JSONObject ev = events.optJSONObject(i);
                    if (ev != null && seenIds.add(ev.optString("id", ""))) rawEvents.add(ev);
                }
            }
            if (isCollege && (dates == null || dates.isEmpty()) && rawEvents.size() < 10) {
                try {
                    JSONObject bowls = new JSONObject(fetchUrl(espnBase + "/scoreboard?groups=80&seasontype=3&limit=100"));
                    JSONArray bEvents = bowls.optJSONArray("events");
                    if (bEvents != null && bEvents.length() > 0) {
                        for (int i = 0; i < bEvents.length(); i++) {
                            JSONObject ev = bEvents.optJSONObject(i);
                            if (ev != null && seenIds.add(ev.optString("id", ""))) rawEvents.add(ev);
                        }
                        weekLabel = weekLabel.isEmpty() ? "Bowls & CFP" : (weekLabel + " + Bowls & CFP");
                    }
                } catch (Exception ignored) {}
            }

            List<JSONObject> list = new ArrayList<>();
            for (JSONObject ev : rawEvents) {
                list.add(normalizeScoreboardEvent(ev, weekLabel));
            }

            Collections.sort(list, new Comparator<JSONObject>() {
                private int rank(String s) {
                    if ("in".equals(s)) return 0;
                    if ("pre".equals(s)) return 1;
                    return 2;
                }
                @Override
                public int compare(JSONObject a, JSONObject b) {
                    String sa = a.optJSONObject("status").optString("state", "post");
                    String sb = b.optJSONObject("status").optString("state", "post");
                    int cmp = Integer.compare(rank(sa), rank(sb));
                    if (cmp != 0) return cmp;
                    if ("in".equals(sa)) {
                        boolean ra = a.optJSONObject("situation") != null && a.optJSONObject("situation").optBoolean("isRedZone", false);
                        boolean rb = b.optJSONObject("situation") != null && b.optJSONObject("situation").optBoolean("isRedZone", false);
                        if (ra != rb) return ra ? -1 : 1;
                    }
                    return a.optString("date", "").compareTo(b.optString("date", ""));
                }
            });

            JSONArray sorted = new JSONArray();
            for (JSONObject g : list) sorted.put(g);

            JSONObject result = new JSONObject();
            result.put("sport", sportId);
            result.put("mode", "live");
            result.put("season", seasonYear);
            result.put("week", weekLabel);
            result.put("updatedAt", Instant.now().toString());
            result.put("games", sorted);

            if (dates == null) {
                scoreboardCache = new CacheEntry(result, now);
            }
            return result;
        } catch (Exception e) {
            if (dates == null && scoreboardCache != null) return scoreboardCache.data;
            throw e;
        }
    }

    public JSONObject getGameSummary(String eventId, String mode) throws Exception {
        if ("demo".equals(mode) || (eventId != null && eventId.startsWith("sim-"))) {
            return NflDemoService.getSummary(eventId);
        }

        long now = System.currentTimeMillis();
        CacheEntry cached = summaryCache.get(eventId);
        if (cached != null && (now - cached.fetchedAt) < SUMMARY_TTL_MS) {
            return cached.data;
        }

        try {
            JSONObject raw = new JSONObject(fetchUrl(espnBase + "/summary?event=" + URLEncoder.encode(eventId, "UTF-8")));
            JSONObject sb = null;
            try { sb = getScoreboard("live", null); } catch (Exception ignored) {}

            JSONObject sbGame = null;
            if (sb != null) {
                JSONArray games = sb.optJSONArray("games");
                if (games != null) {
                    for (int i = 0; i < games.length(); i++) {
                        JSONObject g = games.optJSONObject(i);
                        if (g != null && eventId.equals(g.optString("id"))) {
                            sbGame = new JSONObject(g.toString());
                            break;
                        }
                    }
                }
            }

            JSONObject header = raw.optJSONObject("header");
            JSONArray hComps = header != null ? header.optJSONArray("competitions") : null;
            JSONObject comp = (hComps != null && hComps.length() > 0) ? hComps.optJSONObject(0) : new JSONObject();

            JSONObject home, away;
            if (sbGame != null) {
                home = sbGame.getJSONObject("home");
                away = sbGame.getJSONObject("away");
            } else {
                JSONArray competitors = comp.optJSONArray("competitors");
                JSONObject hc = null, ac = null;
                if (competitors != null) {
                    for (int i = 0; i < competitors.length(); i++) {
                        JSONObject c = competitors.optJSONObject(i);
                        if ("home".equals(c.optString("homeAway"))) hc = c;
                        else ac = c;
                    }
                }
                home = normalizeTeam(hc, null);
                away = normalizeTeam(ac, null);
            }

            // Enrich colors from boxscore
            JSONObject boxscore = raw.optJSONObject("boxscore");
            JSONArray boxTeams = boxscore != null ? boxscore.optJSONArray("teams") : null;
            if (boxTeams != null) {
                for (int i = 0; i < boxTeams.length(); i++) {
                    JSONObject bt = boxTeams.optJSONObject(i);
                    JSONObject t = bt != null ? bt.optJSONObject("team") : null;
                    if (t == null) continue;
                    String tid = t.optString("id", "");
                    if (tid.equals(home.optString("id")) && !t.optString("color", "").isEmpty()) {
                        home.put("color", ensureHex(t.optString("color"), home.optString("color")));
                    }
                    if (tid.equals(away.optString("id")) && !t.optString("color", "").isEmpty()) {
                        away.put("color", ensureHex(t.optString("color"), away.optString("color")));
                    }
                }
            }

            String homeId = home.optString("id", "");
            String awayId = away.optString("id", "");

            JSONObject drivesRaw = raw.optJSONObject("drives");
            JSONObject curDrive = drivesRaw != null ? normalizeDrive(drivesRaw.optJSONObject("current"), homeId, awayId) : null;
            JSONArray prevDrivesOut = new JSONArray();
            JSONArray prevRaw = drivesRaw != null ? drivesRaw.optJSONArray("previous") : null;
            if (prevRaw != null) {
                for (int i = prevRaw.length() - 1; i >= 0; i--) {
                    JSONObject nd = normalizeDrive(prevRaw.optJSONObject(i), homeId, awayId);
                    if (nd != null) prevDrivesOut.put(nd);
                }
            }

            JSONObject game = sbGame;
            if (game == null) {
                JSONObject st = comp.optJSONObject("status");
                JSONObject stType = st != null ? st.optJSONObject("type") : new JSONObject();
                game = new JSONObject();
                game.put("id", eventId);
                game.put("sport", sportId);
                game.put("sportType", "football");
                game.put("shortName", away.optString("abbreviation") + " @ " + home.optString("abbreviation"));
                game.put("away", away);
                game.put("home", home);
                game.put("status", new JSONObject()
                    .put("state", stType.optString("state", "pre"))
                    .put("detail", stType.optString("detail", ""))
                    .put("shortDetail", stType.optString("shortDetail", ""))
                    .put("clock", st != null ? st.optString("displayClock", "0:00") : "0:00")
                    .put("period", st != null ? st.optInt("period", 0) : 0));
                game.put("broadcasts", normalizeBroadcasts(raw.optJSONArray("broadcasts")));
                game.put("situation", JSONObject.NULL);
            }

            // Scoring Plays
            JSONArray scoringOut = new JSONArray();
            JSONArray spRaw = raw.optJSONArray("scoringPlays");
            if (spRaw != null) {
                for (int i = 0; i < spRaw.length(); i++) {
                    JSONObject sp = spRaw.optJSONObject(i);
                    if (sp == null) continue;
                    JSONObject spTeam = sp.optJSONObject("team");
                    String spTid = spTeam != null ? spTeam.optString("id", "") : "";
                    scoringOut.put(new JSONObject()
                        .put("id", sp.optString("id", ""))
                        .put("text", sp.optString("text", ""))
                        .put("clock", sp.optJSONObject("clock") != null ? sp.optJSONObject("clock").optString("displayValue", "") : "")
                        .put("period", sp.optJSONObject("period") != null ? sp.optJSONObject("period").optInt("number", 1) : 1)
                        .put("teamAbbr", spTeam != null ? spTeam.optString("abbreviation", "") : "")
                        .put("teamColor", spTid.equals(homeId) ? home.optString("color") : away.optString("color"))
                        .put("awayScore", sp.optInt("awayScore", 0))
                        .put("homeScore", sp.optInt("homeScore", 0)));
                }
            }

            // Win Probability
            JSONArray wpOut = new JSONArray();
            JSONArray wpRaw = raw.optJSONArray("winprobability");
            if (wpRaw != null) {
                for (int i = 0; i < wpRaw.length(); i++) {
                    JSONObject w = wpRaw.optJSONObject(i);
                    if (w == null) continue;
                    double hp = w.optDouble("homeWinPercentage", 0.5);
                    wpOut.put(new JSONObject()
                        .put("playId", w.optString("playId", ""))
                        .put("homeWinPct", hp)
                        .put("awayWinPct", 1.0 - hp));
                }
            }

            // Team Stats
            JSONArray statsOut = buildTeamStats(boxTeams, awayId, homeId);
            // Leaders
            JSONArray leadersOut = buildLeaders(raw.optJSONArray("leaders"), awayId, homeId);

            JSONObject summary = new JSONObject();
            summary.put("mode", "live");
            summary.put("updatedAt", Instant.now().toString());
            summary.put("game", game);
            summary.put("drives", new JSONObject()
                .put("current", curDrive != null ? curDrive : JSONObject.NULL)
                .put("previous", prevDrivesOut));
            summary.put("scoringPlays", scoringOut);
            summary.put("winProbability", wpOut);
            summary.put("teamStats", statsOut);
            summary.put("leaders", leadersOut);

            summaryCache.put(eventId, new CacheEntry(summary, now));
            return summary;
        } catch (Exception e) {
            if (cached != null) return cached.data;
            throw e;
        }
    }

    private static JSONArray buildTeamStats(JSONArray boxTeams, String awayId, String homeId) throws JSONException {
        JSONArray out = new JSONArray();
        if (boxTeams == null || boxTeams.length() < 2) return out;
        JSONObject awayBox = null, homeBox = null;
        for (int i = 0; i < boxTeams.length(); i++) {
            JSONObject bt = boxTeams.optJSONObject(i);
            String tid = bt != null && bt.optJSONObject("team") != null ? bt.optJSONObject("team").optString("id", "") : "";
            if (tid.equals(awayId)) awayBox = bt;
            else if (tid.equals(homeId)) homeBox = bt;
        }
        if (awayBox == null) awayBox = boxTeams.optJSONObject(0);
        if (homeBox == null) homeBox = boxTeams.optJSONObject(1);

        Map<String, String> aMap = statsMap(awayBox);
        Map<String, String> hMap = statsMap(homeBox);

        String[][] wanted = {
            {"totalYards", "Total Yards"},
            {"netPassingYards", "Passing Yards"},
            {"rushingYards", "Rushing Yards"},
            {"firstDowns", "First Downs"},
            {"thirdDownEff", "3rd Down Eff"},
            {"fourthDownEff", "4th Down Eff"},
            {"turnovers", "Turnovers"},
            {"totalPenaltiesYards", "Penalties"},
            {"possessionTime", "Time of Poss"},
            {"yardsPerPlay", "Yards / Play"}
        };
        for (String[] pair : wanted) {
            if (aMap.containsKey(pair[0]) || hMap.containsKey(pair[0])) {
                out.put(new JSONObject()
                    .put("key", pair[0])
                    .put("label", pair[1])
                    .put("away", aMap.getOrDefault(pair[0], "—"))
                    .put("home", hMap.getOrDefault(pair[0], "—")));
            }
        }
        return out;
    }

    private static Map<String, String> statsMap(JSONObject box) {
        Map<String, String> map = new HashMap<>();
        JSONArray arr = box != null ? box.optJSONArray("statistics") : null;
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject s = arr.optJSONObject(i);
                if (s != null) map.put(s.optString("name", ""), s.optString("displayValue", "—"));
            }
        }
        return map;
    }

    private static JSONArray buildLeaders(JSONArray leadersArr, String awayId, String homeId) throws JSONException {
        JSONArray out = new JSONArray();
        if (leadersArr == null) return out;
        JSONObject awayEntry = null, homeEntry = null;
        for (int i = 0; i < leadersArr.length(); i++) {
            JSONObject l = leadersArr.optJSONObject(i);
            String tid = l != null && l.optJSONObject("team") != null ? l.optJSONObject("team").optString("id", "") : "";
            if (tid.equals(awayId)) awayEntry = l;
            else if (tid.equals(homeId)) homeEntry = l;
        }
        String[][] cats = {{"passingYards", "Passing"}, {"rushingYards", "Rushing"}, {"receivingYards", "Receiving"}};
        for (String[] c : cats) {
            JSONObject aTop = extractLeader(awayEntry, c[0]);
            JSONObject hTop = extractLeader(homeEntry, c[0]);
            if (aTop != null || hTop != null) {
                out.put(new JSONObject()
                    .put("category", c[1])
                    .put("away", aTop != null ? aTop : JSONObject.NULL)
                    .put("home", hTop != null ? hTop : JSONObject.NULL));
            }
        }
        return out;
    }

    private static JSONObject extractLeader(JSONObject entry, String catName) throws JSONException {
        if (entry == null) return null;
        JSONArray cats = entry.optJSONArray("leaders");
        if (cats == null) return null;
        for (int i = 0; i < cats.length(); i++) {
            JSONObject cat = cats.optJSONObject(i);
            if (cat != null && catName.equals(cat.optString("name"))) {
                JSONArray list = cat.optJSONArray("leaders");
                if (list != null && list.length() > 0) {
                    JSONObject top = list.optJSONObject(0);
                    JSONObject ath = top != null ? top.optJSONObject("athlete") : null;
                    if (ath != null) {
                        return new JSONObject()
                            .put("name", ath.optString("shortName", ath.optString("displayName", "—")))
                            .put("stats", top.optString("displayValue", ""))
                            .put("headshot", ath.optJSONObject("headshot") != null ? ath.optJSONObject("headshot").optString("href", "") : "");
                    }
                }
            }
        }
        return null;
    }
}
