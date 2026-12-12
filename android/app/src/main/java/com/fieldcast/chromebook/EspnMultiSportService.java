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
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Unified ESPN Multi-Sport Adapter for the standalone Chromebook APK.
 * Mirrors server/adapters/basketball.js, mlb.js, and nfl.js team directory 1-to-1:
 *  - NCAAM (All D1 groups=50), NCAAW (All D1), NBA, MLB, and NFL team list
 *  - Conference & Division groupings, AP Top 25 rankings, shot coordinates, R/H/E, and live SIM modes
 */
public class EspnMultiSportService {
    private static final String ESPN_ROOT = "https://site.api.espn.com/apis/site/v2/sports";
    private static final long SCOREBOARD_TTL_MS = 5000L;
    private static final long SUMMARY_TTL_MS = 4000L;
    private static final long META_TTL_MS = 12L * 60L * 60L * 1000L;
    private static final long SIM_STARTED_AT = System.currentTimeMillis();

    private static class CacheEntry {
        final JSONObject data;
        final long ts;
        CacheEntry(JSONObject data, long ts) { this.data = data; this.ts = ts; }
    }

    private static class TeamMeta {
        final long ts;
        final JSONArray teams;
        final JSONArray conferences;
        final Map<String, String> teamConfMap;
        TeamMeta(long ts, JSONArray teams, JSONArray conferences, Map<String, String> teamConfMap) {
            this.ts = ts; this.teams = teams; this.conferences = conferences; this.teamConfMap = teamConfMap;
        }
    }

    private final Map<String, CacheEntry> sbCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry> sumCache = new ConcurrentHashMap<>();
    private final Map<String, TeamMeta> metaCache = new ConcurrentHashMap<>();

    private static final Map<String, String> SHORT_CONF = new HashMap<>();
    static {
        SHORT_CONF.put("Atlantic Coast Conference", "ACC");
        SHORT_CONF.put("Southeastern Conference", "SEC");
        SHORT_CONF.put("Big Ten Conference", "Big Ten");
        SHORT_CONF.put("Big 12 Conference", "Big 12");
        SHORT_CONF.put("Big East Conference", "Big East");
        SHORT_CONF.put("Pac-12 Conference", "Pac-12");
        SHORT_CONF.put("American Athletic Conference", "American");
        SHORT_CONF.put("American Conference", "American");
        SHORT_CONF.put("Atlantic 10 Conference", "A-10");
        SHORT_CONF.put("Mountain West Conference", "MWC");
        SHORT_CONF.put("West Coast Conference", "WCC");
        SHORT_CONF.put("Missouri Valley Conference", "MVC");
        SHORT_CONF.put("Mid-American Conference", "MAC");
        SHORT_CONF.put("Conference USA", "CUSA");
        SHORT_CONF.put("Sun Belt Conference", "Sun Belt");
        SHORT_CONF.put("Ivy League", "Ivy");
        SHORT_CONF.put("American League East", "AL East");
        SHORT_CONF.put("American League Central", "AL Central");
        SHORT_CONF.put("American League West", "AL West");
        SHORT_CONF.put("National League East", "NL East");
        SHORT_CONF.put("National League Central", "NL Central");
        SHORT_CONF.put("National League West", "NL West");
    }

    private static String leagueUrl(String sport) {
        switch (sport) {
            case "nfl": return ESPN_ROOT + "/football/nfl";
            case "ncaaf": return ESPN_ROOT + "/football/college-football";
            case "mlb": return ESPN_ROOT + "/baseball/mlb";
            case "ncaam": return ESPN_ROOT + "/basketball/mens-college-basketball";
            case "ncaaw": return ESPN_ROOT + "/basketball/womens-college-basketball";
            case "nba": return ESPN_ROOT + "/basketball/nba";
            default: return null;
        }
    }

    private static String sportType(String sport) {
        if ("nfl".equals(sport) || "ncaaf".equals(sport)) return "football";
        if ("mlb".equals(sport)) return "baseball";
        return "basketball";
    }

    private static boolean isCollege(String sport) {
        return "ncaaf".equals(sport) || "ncaam".equals(sport) || "ncaaw".equals(sport);
    }

    private static String shortenConf(String name, String abbr) {
        if (name == null || name.isEmpty()) return abbr == null ? "" : abbr;
        if (SHORT_CONF.containsKey(name)) return SHORT_CONF.get(name);
        return name.replaceAll("(?i)\\s+Conference$", "").replaceAll("(?i)\\s+League$", "").trim();
    }

    private static String ensureHex(String color, String fallback) {
        if (color == null || color.trim().isEmpty()) return fallback;
        String c = color.trim().replaceFirst("^#", "");
        return c.matches("^[0-9a-fA-F]{6}$") ? ("#" + c) : fallback;
    }

    private static int parseIntSafe(String s, int fb) {
        try { return (int) Double.parseDouble(s.trim()); } catch (Exception e) { return fb; }
    }

    private String fetchUrl(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(9000);
        conn.setReadTimeout(10000);
        conn.setRequestProperty("User-Agent", "FieldCast-Chromebook/1.1");
        conn.setRequestProperty("Accept", "application/json");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new Exception("HTTP " + code + " from ESPN");
        try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toString(StandardCharsets.UTF_8.name());
        } finally {
            conn.disconnect();
        }
    }

    private TeamMeta ensureTeamMeta(String sport) {
        long now = System.currentTimeMillis();
        TeamMeta cached = metaCache.get(sport);
        if (cached != null && (now - cached.ts) < META_TTL_MS && cached.teams.length() > 0) {
            return cached;
        }
        String base = leagueUrl(sport);
        Map<String, String> teamConfMap = new HashMap<>();
        List<JSONObject> confList = new ArrayList<>();
        Set<String> seenConf = new LinkedHashSet<>();

        // Fetch groups (conferences for NCAA, divisions for MLB)
        if (isCollege(sport) || "mlb".equals(sport)) {
            try {
                JSONObject grp = new JSONObject(fetchUrl(base + "/groups"));
                JSONArray roots = grp.optJSONArray("groups");
                if (roots != null) {
                    for (int i = 0; i < roots.length(); i++) {
                        JSONObject rg = roots.optJSONObject(i);
                        if (rg == null) continue;
                        JSONArray children = rg.optJSONArray("children");
                        JSONArray targets = (children != null && children.length() > 0) ? children : new JSONArray().put(rg);
                        for (int j = 0; j < targets.length(); j++) {
                            JSONObject c = targets.optJSONObject(j);
                            if (c == null) continue;
                            String sn = shortenConf(c.optString("name", ""), c.optString("abbreviation", ""));
                            if (!sn.isEmpty() && seenConf.add(sn)) {
                                confList.add(new JSONObject().put("name", c.optString("name", sn)).put("shortName", sn));
                            }
                            JSONArray ts = c.optJSONArray("teams");
                            if (ts != null) {
                                for (int k = 0; k < ts.length(); k++) {
                                    JSONObject t = ts.optJSONObject(k);
                                    if (t != null && !t.optString("id", "").isEmpty()) {
                                        teamConfMap.put(t.optString("id"), sn);
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        List<JSONObject> teamList = new ArrayList<>();
        try {
            int limit = isCollege(sport) ? 500 : 60;
            JSONObject raw = new JSONObject(fetchUrl(base + "/teams?limit=" + limit));
            JSONArray rawTeams = raw.getJSONArray("sports").getJSONObject(0)
                .getJSONArray("leagues").getJSONObject(0).getJSONArray("teams");
            for (int i = 0; i < rawTeams.length(); i++) {
                JSONObject entry = rawTeams.optJSONObject(i);
                JSONObject t = (entry != null && entry.has("team")) ? entry.optJSONObject("team") : entry;
                if (t == null) continue;
                String tid = t.optString("id", "");
                String dname = t.optString("displayName", t.optString("shortDisplayName", t.optString("name", "")));
                if (tid.isEmpty() || dname.isEmpty()) continue;
                String logo = t.optString("logo", "");
                if (logo.isEmpty() && t.optJSONArray("logos") != null && t.optJSONArray("logos").length() > 0) {
                    logo = t.optJSONArray("logos").optJSONObject(0).optString("href", "");
                }
                teamList.add(new JSONObject()
                    .put("id", tid)
                    .put("sport", sport)
                    .put("abbreviation", t.optString("abbreviation", ""))
                    .put("displayName", dname)
                    .put("shortDisplayName", t.optString("shortDisplayName", t.optString("name", "")))
                    .put("name", t.optString("name", ""))
                    .put("location", t.optString("location", ""))
                    .put("color", ensureHex(t.optString("color", ""), "#334155"))
                    .put("logo", logo)
                    .put("conference", teamConfMap.getOrDefault(tid, "")));
            }
            Collections.sort(teamList, (a, b) -> a.optString("displayName").compareToIgnoreCase(b.optString("displayName")));
        } catch (Exception ignored) {}

        Collections.sort(confList, (a, b) -> a.optString("shortName").compareToIgnoreCase(b.optString("shortName")));
        JSONArray teamsArr = new JSONArray();
        for (JSONObject o : teamList) teamsArr.put(o);
        JSONArray confArr = new JSONArray();
        for (JSONObject o : confList) confArr.put(o);

        TeamMeta meta = new TeamMeta(now, teamsArr, confArr, teamConfMap);
        metaCache.put(sport, meta);
        return meta;
    }

    public JSONObject getTeams(String sport) throws JSONException {
        TeamMeta meta = ensureTeamMeta(sport);
        return new JSONObject()
            .put("sport", sport)
            .put("conferences", meta.conferences)
            .put("teams", meta.teams);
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
                JSONObject m = b.optJSONObject("media");
                if (m != null && !m.optString("shortName", "").trim().isEmpty()) {
                    set.add(m.optString("shortName").trim());
                }
            }
        }
        JSONArray out = new JSONArray();
        for (String n : set) out.put(n);
        return out;
    }

    private static JSONObject normalizeTeam(JSONObject comp, Map<String, String> confMap, String sport) throws JSONException {
        JSONObject t = comp != null ? comp.optJSONObject("team") : null;
        if (t == null) t = new JSONObject();
        String tid = comp != null ? comp.optString("id", t.optString("id", "")) : "";
        boolean isHome = comp != null && "home".equals(comp.optString("homeAway"));
        String rec = "";
        JSONArray recs = comp != null ? comp.optJSONArray("records") : null;
        if (recs != null) {
            for (int i = 0; i < recs.length(); i++) {
                JSONObject r = recs.optJSONObject(i);
                if (r != null && ("total".equals(r.optString("type")) || "overall".equals(r.optString("name")))) {
                    rec = r.optString("summary", "");
                    break;
                }
            }
        }
        String logo = t.optString("logo", "");
        if (logo.isEmpty() && t.optJSONArray("logos") != null && t.optJSONArray("logos").length() > 0) {
            logo = t.optJSONArray("logos").optJSONObject(0).optString("href", "");
        }
        int rankNum = comp != null && comp.optJSONObject("curatedRank") != null
            ? comp.optJSONObject("curatedRank").optInt("current", 99) : 99;

        JSONArray lsOut = new JSONArray();
        JSONArray lsIn = comp != null ? comp.optJSONArray("linescores") : null;
        if (lsIn != null) {
            for (int i = 0; i < lsIn.length(); i++) {
                JSONObject l = lsIn.optJSONObject(i);
                if (l != null) lsOut.put(l.optInt("value", parseIntSafe(l.optString("displayValue", "0"), 0)));
            }
        }

        JSONObject o = new JSONObject();
        o.put("id", tid);
        o.put("name", t.optString("name", t.optString("shortDisplayName", t.optString("abbreviation", ""))));
        o.put("shortDisplayName", t.optString("shortDisplayName", t.optString("name", "")));
        o.put("displayName", t.optString("displayName", t.optString("shortDisplayName", "")));
        o.put("abbreviation", t.optString("abbreviation", "TBD"));
        o.put("color", ensureHex(t.optString("color", ""), isHome ? "#1d4ed8" : "#b91c1c"));
        o.put("alternateColor", ensureHex(t.optString("alternateColor", ""), "#f8fafc"));
        o.put("logo", logo);
        o.put("score", parseIntSafe(comp != null ? comp.optString("score", "0") : "0", 0));
        o.put("hits", comp != null ? comp.optInt("hits", 0) : 0);
        o.put("errors", comp != null ? comp.optInt("errors", 0) : 0);
        o.put("record", rec);
        o.put("rank", (rankNum >= 1 && rankNum <= 25) ? rankNum : JSONObject.NULL);
        o.put("conference", confMap.getOrDefault(tid, ""));
        o.put("linescores", lsOut);
        o.put("timeouts", 0);
        o.put("winner", comp != null && comp.optBoolean("winner", false));
        return o;
    }

    public JSONObject getScoreboard(String sport, String mode, String dates) throws Exception {
        if ("demo".equals(mode)) {
            return "mlb".equals(sport) ? buildMlbDemoScoreboard() : buildBballDemoScoreboard(sport);
        }

        String cacheKey = sport + ":" + (dates == null ? "today" : dates);
        long now = System.currentTimeMillis();
        CacheEntry cached = sbCache.get(cacheKey);
        if (cached != null && (now - cached.ts) < SCOREBOARD_TTL_MS) return cached.data;

        TeamMeta meta = ensureTeamMeta(sport);
        StringBuilder url = new StringBuilder(leagueUrl(sport)).append("/scoreboard?");
        if (isCollege(sport)) url.append("groups=50&limit=350");
        else url.append("limit=50");
        if (dates != null && !dates.isEmpty()) url.append("&dates=").append(URLEncoder.encode(dates, "UTF-8"));

        try {
            JSONObject raw = new JSONObject(fetchUrl(url.toString()));
            JSONArray events = raw.optJSONArray("events");
            List<JSONObject> list = new ArrayList<>();
            Set<String> activeConfs = new LinkedHashSet<>();

            if (events != null) {
                for (int i = 0; i < events.length(); i++) {
                    JSONObject ev = events.optJSONObject(i);
                    if (ev == null) continue;
                    JSONObject g = normalizeEvent(ev, meta.teamConfMap, sport);
                    list.add(g);
                    JSONArray cs = g.optJSONArray("conferences");
                    if (cs != null) for (int j = 0; j < cs.length(); j++) activeConfs.add(cs.optString(j));
                }
            }

            Collections.sort(list, (a, b) -> {
                int ra = stateRank(a.optJSONObject("status").optString("state", "post"));
                int rb = stateRank(b.optJSONObject("status").optString("state", "post"));
                if (ra != rb) return Integer.compare(ra, rb);
                int rka = a.isNull("topRank") ? 99 : a.optInt("topRank", 99);
                int rkb = b.isNull("topRank") ? 99 : b.optInt("topRank", 99);
                if (rka != rkb) return Integer.compare(rka, rkb);
                return a.optString("date", "").compareTo(b.optString("date", ""));
            });

            JSONArray gamesOut = new JSONArray();
            for (JSONObject g : list) gamesOut.put(g);
            List<String> confSorted = new ArrayList<>(activeConfs);
            Collections.sort(confSorted);
            JSONArray confsOut = new JSONArray();
            for (String c : confSorted) confsOut.put(c);

            String dayLabel = raw.optJSONObject("day") != null ? raw.optJSONObject("day").optString("date", "") : "";
            JSONObject out = new JSONObject()
                .put("sport", sport)
                .put("sportType", sportType(sport))
                .put("mode", "live")
                .put("week", dayLabel.isEmpty() ? sport.toUpperCase() : (sport.toUpperCase() + " · " + dayLabel))
                .put("date", dayLabel)
                .put("updatedAt", Instant.now().toString())
                .put("conferences", confsOut)
                .put("games", gamesOut);

            sbCache.put(cacheKey, new CacheEntry(out, now));
            return out;
        } catch (Exception e) {
            if (cached != null) return cached.data;
            throw e;
        }
    }

    private static int stateRank(String s) {
        if ("in".equals(s)) return 0;
        if ("pre".equals(s)) return 1;
        return 2;
    }

    private static JSONObject normalizeEvent(JSONObject ev, Map<String, String> confMap, String sport) throws JSONException {
        JSONArray comps = ev.optJSONArray("competitions");
        JSONObject comp = (comps != null && comps.length() > 0) ? comps.optJSONObject(0) : new JSONObject();
        JSONArray competitors = comp.optJSONArray("competitors");
        JSONObject hc = null, ac = null;
        if (competitors != null) {
            for (int i = 0; i < competitors.length(); i++) {
                JSONObject c = competitors.optJSONObject(i);
                if (c != null && "home".equals(c.optString("homeAway"))) hc = c;
                else if (c != null) ac = c;
            }
        }
        JSONObject home = normalizeTeam(hc, confMap, sport);
        JSONObject away = normalizeTeam(ac, confMap, sport);

        JSONObject st = ev.optJSONObject("status");
        if (st == null) st = comp.optJSONObject("status");
        if (st == null) st = new JSONObject();
        JSONObject stType = st.optJSONObject("type") != null ? st.optJSONObject("type") : new JSONObject();
        String state = stType.optString("state", "pre");

        Set<String> confSet = new LinkedHashSet<>();
        if (!away.optString("conference", "").isEmpty()) confSet.add(away.optString("conference"));
        if (!home.optString("conference", "").isEmpty()) confSet.add(home.optString("conference"));
        JSONArray confs = new JSONArray();
        for (String c : confSet) confs.put(c);

        int aRank = away.isNull("rank") ? 99 : away.optInt("rank", 99);
        int hRank = home.isNull("rank") ? 99 : home.optInt("rank", 99);
        int topRank = Math.min(aRank, hRank);

        JSONObject sit = null;
        if ("in".equals(state)) {
            JSONObject sitRaw = comp.optJSONObject("situation");
            if ("mlb".equals(sport) && sitRaw != null) {
                int balls = sitRaw.optInt("balls", 0), strikes = sitRaw.optInt("strikes", 0), outs = sitRaw.optInt("outs", 0);
                boolean b1 = sitRaw.optBoolean("onFirst", false), b2 = sitRaw.optBoolean("onSecond", false), b3 = sitRaw.optBoolean("onThird", false);
                String sd = stType.optString("shortDetail", "");
                boolean isTop = sd.toLowerCase().startsWith("top");
                sit = new JSONObject()
                    .put("balls", balls).put("strikes", strikes).put("outs", outs)
                    .put("onFirst", b1).put("onSecond", b2).put("onThird", b3)
                    .put("possessionSide", isTop ? "away" : "home")
                    .put("isRedZone", b2 || b3)
                    .put("downDistanceText", balls + "-" + strikes + " · " + outs + " Outs")
                    .put("shortDownDistanceText", balls + "-" + strikes + ", " + outs + " Out")
                    .put("lastPlayText", sitRaw.optJSONObject("lastPlay") != null ? sitRaw.optJSONObject("lastPlay").optString("text", "") : "");
            } else {
                sit = new JSONObject()
                    .put("downDistanceText", stType.optString("shortDetail", ""))
                    .put("shortDownDistanceText", stType.optString("shortDetail", ""))
                    .put("isRedZone", false)
                    .put("lastPlayText", sitRaw != null && sitRaw.optJSONObject("lastPlay") != null ? sitRaw.optJSONObject("lastPlay").optString("text", "") : "");
            }
        }

        JSONObject g = new JSONObject()
            .put("id", ev.optString("id", ""))
            .put("sport", sport)
            .put("sportType", sportType(sport))
            .put("isDemo", false)
            .put("shortName", ev.optString("shortName", away.optString("abbreviation") + " @ " + home.optString("abbreviation")))
            .put("name", ev.optString("name", ""))
            .put("date", ev.optString("date", ""))
            .put("conferences", confs)
            .put("isRanked", topRank <= 25)
            .put("topRank", topRank <= 25 ? topRank : JSONObject.NULL)
            .put("status", new JSONObject()
                .put("state", state)
                .put("detail", stType.optString("detail", ""))
                .put("shortDetail", stType.optString("shortDetail", stType.optString("detail", "")))
                .put("clock", st.optString("displayClock", "0:00"))
                .put("period", st.optInt("period", 0))
                .put("isHalftime", "STATUS_HALFTIME".equals(stType.optString("name", "")))
                .put("isFinal", stType.optBoolean("completed", false)))
            .put("away", away)
            .put("home", home)
            .put("situation", sit != null ? sit : JSONObject.NULL)
            .put("broadcasts", normalizeBroadcasts(comp.optJSONArray("broadcasts")));

        if (comp.optJSONObject("venue") != null) {
            g.put("venue", new JSONObject().put("name", comp.optJSONObject("venue").optString("fullName", "")));
        }
        return g;
    }

    public JSONObject getGameSummary(String sport, String eventId, String mode, String dates) throws Exception {
        if ("demo".equals(mode) || (eventId != null && eventId.startsWith("sim-"))) {
            return "mlb".equals(sport) ? buildMlbDemoSummary(eventId) : buildBballDemoSummary(sport, eventId);
        }

        String cacheKey = sport + ":" + eventId;
        long now = System.currentTimeMillis();
        CacheEntry cached = sumCache.get(cacheKey);
        if (cached != null && (now - cached.ts) < SUMMARY_TTL_MS) return cached.data;

        TeamMeta meta = ensureTeamMeta(sport);
        JSONObject raw = new JSONObject(fetchUrl(leagueUrl(sport) + "/summary?event=" + URLEncoder.encode(eventId, "UTF-8")));
        JSONObject sb = null;
        try { sb = getScoreboard(sport, "live", dates); } catch (Exception ignored) {}

        JSONObject game = null;
        if (sb != null && sb.optJSONArray("games") != null) {
            JSONArray gs = sb.optJSONArray("games");
            for (int i = 0; i < gs.length(); i++) {
                if (eventId.equals(gs.optJSONObject(i).optString("id"))) {
                    game = new JSONObject(gs.optJSONObject(i).toString());
                    break;
                }
            }
        }
        if (game == null) {
            JSONObject comp = raw.getJSONObject("header").getJSONArray("competitions").getJSONObject(0);
            game = normalizeEvent(new JSONObject().put("id", eventId).put("competitions", new JSONArray().put(comp)), meta.teamConfMap, sport);
        }

        JSONObject home = game.getJSONObject("home");
        JSONObject away = game.getJSONObject("away");
        String homeId = home.optString("id");
        String awayId = away.optString("id");

        JSONArray playsIn = raw.optJSONArray("plays");
        JSONArray playsOut = new JSONArray();
        JSONArray scoringOut = new JSONArray();
        if (playsIn != null) {
            int start = Math.max(0, playsIn.length() - 180);
            for (int i = start; i < playsIn.length(); i++) {
                JSONObject p = playsIn.optJSONObject(i);
                if (p == null || p.optString("text", "").isEmpty()) continue;
                String tid = p.optJSONObject("team") != null ? p.optJSONObject("team").optString("id", "") : "";
                String side = tid.equals(homeId) ? "home" : (tid.equals(awayId) ? "away" : null);
                boolean scoring = p.optBoolean("scoringPlay", false);
                boolean shooting = p.optBoolean("shootingPlay", false);
                int val = p.optInt("scoreValue", 0);
                JSONObject coord = p.optJSONObject("coordinate");
                boolean validCoord = shooting && coord != null && coord.has("x") && coord.has("y")
                    && coord.optDouble("x", -1) >= 0 && coord.optDouble("x", -1) <= 50
                    && coord.optDouble("y", -99) >= -3 && coord.optDouble("y", -99) <= 47;

                String kind = "other";
                if ("mlb".equals(sport)) {
                    String txt = p.optString("text", "").toLowerCase();
                    if (txt.contains("home run") || txt.contains("homered")) kind = "home_run";
                    else if (txt.contains("double")) kind = "double";
                    else if (txt.contains("single")) kind = "single";
                    else if (txt.contains("struck out")) kind = "strikeout";
                } else if (shooting) {
                    kind = scoring ? (val == 3 ? "three_pt" : "made_shot") : "missed_shot";
                }

                JSONObject po = new JSONObject()
                    .put("id", p.optString("id", "p-" + i))
                    .put("text", p.optString("text", "").trim())
                    .put("playKind", kind)
                    .put("typeText", p.optJSONObject("type") != null ? p.optJSONObject("type").optString("text", "") : "")
                    .put("scoringPlay", scoring)
                    .put("shootingPlay", shooting)
                    .put("scoreValue", val)
                    .put("period", p.optJSONObject("period") != null ? p.optJSONObject("period").optInt("number", 1) : 1)
                    .put("clock", p.optJSONObject("clock") != null ? p.optJSONObject("clock").optString("displayValue", "") : "")
                    .put("awayScore", p.optInt("awayScore", 0))
                    .put("homeScore", p.optInt("homeScore", 0))
                    .put("teamId", tid)
                    .put("teamSide", side != null ? side : JSONObject.NULL)
                    .put("coordX", validCoord ? coord.optDouble("x") : JSONObject.NULL)
                    .put("coordY", validCoord ? coord.optDouble("y") : JSONObject.NULL);
                playsOut.put(po);

                if (scoring) {
                    scoringOut.put(new JSONObject()
                        .put("id", po.optString("id"))
                        .put("text", po.optString("text"))
                        .put("clock", po.optString("clock"))
                        .put("period", po.optInt("period"))
                        .put("teamAbbr", "home".equals(side) ? home.optString("abbreviation") : away.optString("abbreviation"))
                        .put("teamColor", "home".equals(side) ? home.optString("color") : away.optString("color"))
                        .put("awayScore", po.optInt("awayScore"))
                        .put("homeScore", po.optInt("homeScore")));
                }
            }
        }

        JSONObject curBucket = new JSONObject()
            .put("id", "latest-plays")
            .put("teamAbbr", "mlb".equals(sport) ? "Recent Innings" : "Recent Plays")
            .put("description", playsOut.length() + " plays")
            .put("plays", playsOut);

        JSONArray wpOut = new JSONArray();
        JSONArray wpRaw = raw.optJSONArray("winprobability");
        if (wpRaw != null) {
            for (int i = 0; i < wpRaw.length(); i++) {
                JSONObject w = wpRaw.optJSONObject(i);
                if (w == null) continue;
                double hp = w.optDouble("homeWinPercentage", 0.5);
                wpOut.put(new JSONObject().put("playId", w.optString("playId", "")).put("homeWinPct", hp).put("awayWinPct", 1.0 - hp));
            }
        }

        JSONObject summary = new JSONObject()
            .put("mode", "live")
            .put("sportType", sportType(sport))
            .put("updatedAt", Instant.now().toString())
            .put("game", game)
            .put("plays", playsOut)
            .put("drives", new JSONObject().put("current", curBucket).put("previous", new JSONArray()))
            .put("scoringPlays", scoringOut)
            .put("winProbability", wpOut)
            .put("teamStats", new JSONArray())
            .put("leaders", new JSONArray());

        sumCache.put(cacheKey, new CacheEntry(summary, now));
        return summary;
    }

    // ======================== SIMULATORS (OFFSEASON & TESTING) ========================

    private JSONObject buildMlbDemoScoreboard() throws JSONException {
        JSONObject sum = buildMlbDemoSummary("sim-mlb-nyy-bos");
        return new JSONObject()
            .put("sport", "mlb").put("sportType", "baseball").put("mode", "demo")
            .put("week", "MLB Live Simulation").put("updatedAt", Instant.now().toString())
            .put("conferences", new JSONArray().put("AL East"))
            .put("games", new JSONArray().put(sum.getJSONObject("game")));
    }

    private JSONObject buildMlbDemoSummary(String eventId) throws JSONException {
        int step = (int) (((System.currentTimeMillis() - SIM_STARTED_AT) / 8000L) % 4);
        boolean b1 = step < 2, b2 = step >= 1 && step < 3, b3 = step == 2;
        int homeRuns = step == 3 ? 6 : 3;
        String kind = step == 3 ? "home_run" : (step == 2 ? "double" : (step == 1 ? "single" : "walk"));
        String playTxt = step == 3 ? "Red Sox HOME RUN! 424-foot three-run blast over the Green Monster!"
            : step == 2 ? "Red Sox rips a double to the left-center gap! Runners on 2nd & 3rd."
            : step == 1 ? "Red Sox lines a single to right field! Runners on 1st & 2nd."
            : "Red Sox works a walk to put the tying run on 1st.";

        JSONObject away = new JSONObject().put("id", "10").put("abbreviation", "NYY").put("shortDisplayName", "Yankees")
            .put("displayName", "New York Yankees").put("color", "#132448")
            .put("logo", "https://a.espncdn.com/i/teamlogos/mlb/500/nyy.png").put("score", 4).put("hits", 7).put("errors", 0)
            .put("record", "62-41").put("conference", "AL East").put("linescores", new JSONArray().put(1).put(0).put(1).put(0).put(2).put(0).put(0).put(0));
        JSONObject home = new JSONObject().put("id", "2").put("abbreviation", "BOS").put("shortDisplayName", "Red Sox")
            .put("displayName", "Boston Red Sox").put("color", "#bd3039")
            .put("logo", "https://a.espncdn.com/i/teamlogos/mlb/500/bos.png").put("score", homeRuns).put("hits", 6 + step).put("errors", 1)
            .put("record", "58-45").put("conference", "AL East").put("linescores", new JSONArray().put(0).put(1).put(0).put(2).put(0).put(0).put(0).put(homeRuns - 3));

        JSONObject sit = new JSONObject().put("balls", 2).put("strikes", 1).put("outs", step == 3 ? 2 : 1)
            .put("onFirst", b1).put("onSecond", b2).put("onThird", b3).put("possessionSide", "home").put("isRedZone", b2 || b3)
            .put("pitcher", new JSONObject().put("name", "L. Weaver").put("summary", "1.1 IP, 2 K"))
            .put("batter", new JSONObject().put("name", "R. Devers").put("summary", "2-3, HR"))
            .put("lastPlayText", playTxt);

        JSONObject game = new JSONObject().put("id", "sim-mlb-nyy-bos").put("sport", "mlb").put("sportType", "baseball").put("isDemo", true)
            .put("shortName", "NYY @ BOS").put("conferences", new JSONArray().put("AL East"))
            .put("status", new JSONObject().put("state", "in").put("detail", "Bot 8th").put("shortDetail", "Bot 8th").put("period", 8))
            .put("away", away).put("home", home).put("situation", sit)
            .put("broadcasts", new JSONArray().put("ESPN")).put("venue", new JSONObject().put("name", "Fenway Park"));

        JSONObject play = new JSONObject().put("id", "mlb-sim-p-" + step).put("text", playTxt).put("playKind", kind)
            .put("scoringPlay", step == 3).put("scoreValue", step == 3 ? 3 : 0).put("period", 8).put("clock", "Bot 8")
            .put("awayScore", 4).put("homeScore", homeRuns);
        JSONArray plays = new JSONArray().put(play);

        return new JSONObject().put("mode", "demo").put("sportType", "baseball").put("updatedAt", Instant.now().toString())
            .put("game", game).put("plays", plays)
            .put("drives", new JSONObject().put("current", new JSONObject().put("id", "inn-8").put("teamAbbr", "Bot 8th").put("description", "1 at-bat").put("plays", plays)).put("previous", new JSONArray()))
            .put("scoringPlays", new JSONArray()).put("winProbability", new JSONArray()).put("teamStats", new JSONArray()).put("leaders", new JSONArray());
    }

    private JSONObject buildBballDemoScoreboard(String sport) throws JSONException {
        JSONObject sum = buildBballDemoSummary(sport, "sim-bb-1");
        return new JSONObject()
            .put("sport", sport).put("sportType", "basketball").put("mode", "demo")
            .put("week", sport.toUpperCase() + " Simulation").put("updatedAt", Instant.now().toString())
            .put("conferences", new JSONArray().put("ACC"))
            .put("games", new JSONArray().put(sum.getJSONObject("game")));
    }

    private JSONObject buildBballDemoSummary(String sport, String eventId) throws JSONException {
        int step = (int) (((System.currentTimeMillis() - SIM_STARTED_AT) / 7000L) % 3);
        JSONObject away = new JSONObject().put("id", "150").put("abbreviation", "DUKE").put("shortDisplayName", "Duke")
            .put("displayName", "Duke Blue Devils").put("color", "#003087").put("rank", 4).put("conference", "ACC")
            .put("logo", "https://a.espncdn.com/i/teamlogos/ncaa/500/150.png").put("score", 67 + step * 2).put("record", "9-1")
            .put("linescores", new JSONArray().put(32).put(35 + step * 2));
        JSONObject home = new JSONObject().put("id", "153").put("abbreviation", "UNC").put("shortDisplayName", "North Carolina")
            .put("displayName", "North Carolina Tar Heels").put("color", "#7bafd4").put("rank", 9).put("conference", "ACC")
            .put("logo", "https://a.espncdn.com/i/teamlogos/ncaa/500/153.png").put("score", 66 + step * 3).put("record", "8-2")
            .put("linescores", new JSONArray().put(31).put(35 + step * 3));

        JSONObject p = new JSONObject().put("id", "bb-sim-" + step).put("text", "North Carolina makes 25-foot three point jumper!")
            .put("playKind", "three_pt").put("scoringPlay", true).put("shootingPlay", true).put("scoreValue", 3)
            .put("period", 2).put("clock", "1:14").put("teamSide", "home").put("coordX", 25).put("coordY", 25);
        JSONArray plays = new JSONArray().put(p);

        JSONObject game = new JSONObject().put("id", "sim-bb-1").put("sport", sport).put("sportType", "basketball").put("isDemo", true)
            .put("shortName", "DUKE @ UNC").put("conferences", new JSONArray().put("ACC")).put("isRanked", true).put("topRank", 4)
            .put("status", new JSONObject().put("state", "in").put("detail", "1:14 - 2nd Half").put("shortDetail", "1:14 - 2nd").put("clock", "1:14").put("period", 2))
            .put("away", away).put("home", home)
            .put("situation", new JSONObject().put("lastPlayText", p.getString("text")))
            .put("broadcasts", new JSONArray().put("ESPN")).put("venue", new JSONObject().put("name", "Dean E. Smith Center"));

        return new JSONObject().put("mode", "demo").put("sportType", "basketball").put("updatedAt", Instant.now().toString())
            .put("game", game).put("plays", plays)
            .put("drives", new JSONObject().put("current", new JSONObject().put("id", "p2").put("teamAbbr", "2nd Half").put("description", "1 shot").put("plays", plays)).put("previous", new JSONArray()))
            .put("scoringPlays", new JSONArray()).put("winProbability", new JSONArray()).put("teamStats", new JSONArray()).put("leaders", new JSONArray());
    }
}
