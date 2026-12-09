package com.fieldcast.chromebook;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Embedded ESPN NCAA Men's Basketball (NCAAB) service for standalone Chromebook mode.
 * Mirrors server/adapters/ncaab.js so the APK supports live & simulated NCAA Basketball natively.
 */
public class EspnNcaabService {
    private static final String ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball";
    private static final long SCOREBOARD_TTL_MS = 6000;
    private static final long SUMMARY_TTL_MS = 4000;
    private static final long SIM_START_MS = System.currentTimeMillis();

    private JSONObject cachedScoreboard;
    private long cachedScoreboardAt = 0;
    private final Map<String, CacheEntry> summaryCache = new ConcurrentHashMap<>();

    private static class CacheEntry {
        final JSONObject data;
        final long fetchedAt;
        CacheEntry(JSONObject data, long fetchedAt) { this.data = data; this.fetchedAt = fetchedAt; }
    }

    public JSONObject getScoreboard(String mode, String dates) throws Exception {
        if ("demo".equals(mode)) {
            return getDemoScoreboard();
        }
        long now = System.currentTimeMillis();
        if ((dates == null || dates.isEmpty()) && cachedScoreboard != null && (now - cachedScoreboardAt) < SCOREBOARD_TTL_MS) {
            return cachedScoreboard;
        }
        String url = ESPN_BASE + "/scoreboard?groups=50&limit=100"
            + (dates != null && !dates.isEmpty() ? "&dates=" + URLEncoder.encode(dates, "UTF-8") : "");
        try {
            JSONObject raw = fetchJson(url);
            JSONArray events = raw.optJSONArray("events");
            List<JSONObject> games = new ArrayList<>();
            if (events != null) {
                for (int i = 0; i < events.length(); i++) {
                    games.add(normalizeScoreboardEvent(events.optJSONObject(i)));
                }
            }
            Collections.sort(games, (a, b) -> {
                int sa = stateRank(a.optJSONObject("status").optString("state", "pre"));
                int sb = stateRank(b.optJSONObject("status").optString("state", "pre"));
                if (sa != sb) return Integer.compare(sa, sb);
                if (sa == 0) {
                    int ca = a.optJSONObject("situation") != null && a.optJSONObject("situation").optBoolean("isCrunchTime") ? 0 : 1;
                    int cb = b.optJSONObject("situation") != null && b.optJSONObject("situation").optBoolean("isCrunchTime") ? 0 : 1;
                    if (ca != cb) return Integer.compare(ca, cb);
                }
                int ra = minTeamRank(a);
                int rb = minTeamRank(b);
                if ((ra <= 25) != (rb <= 25)) return ra <= 25 ? -1 : 1;
                if (ra != rb) return Integer.compare(ra, rb);
                return a.optString("date", "").compareTo(b.optString("date", ""));
            });

            JSONArray arr = new JSONArray();
            for (JSONObject g : games) arr.put(g);

            String dayLabel = raw.optJSONObject("day") != null ? raw.optJSONObject("day").optString("date", "LIVE") : "LIVE";
            JSONObject result = new JSONObject()
                .put("sport", "ncaab")
                .put("sportType", "basketball")
                .put("mode", "live")
                .put("season", raw.optJSONObject("season") != null ? String.valueOf(raw.optJSONObject("season").optInt("year", 0)) : "")
                .put("week", dayLabel)
                .put("updatedAt", Instant.now().toString())
                .put("games", arr);

            if (dates == null || dates.isEmpty()) {
                cachedScoreboard = result;
                cachedScoreboardAt = now;
            }
            return result;
        } catch (Exception e) {
            if ((dates == null || dates.isEmpty()) && cachedScoreboard != null) {
                return cachedScoreboard;
            }
            throw e;
        }
    }

    public JSONObject getGameSummary(String eventId, String mode) throws Exception {
        if ("demo".equals(mode) || (eventId != null && eventId.startsWith("sim-"))) {
            return getDemoSummary(eventId);
        }
        long now = System.currentTimeMillis();
        CacheEntry cached = summaryCache.get(eventId);
        if (cached != null && (now - cached.fetchedAt) < SUMMARY_TTL_MS) {
            return cached.data;
        }

        JSONObject raw = fetchJson(ESPN_BASE + "/summary?event=" + URLEncoder.encode(eventId, "UTF-8"));
        JSONObject sb = null;
        try { sb = getScoreboard("live", null); } catch (Exception ignored) {}

        JSONObject sbGame = null;
        if (sb != null && sb.optJSONArray("games") != null) {
            JSONArray gs = sb.optJSONArray("games");
            for (int i = 0; i < gs.length(); i++) {
                JSONObject g = gs.optJSONObject(i);
                if (g != null && eventId.equals(g.optString("id"))) {
                    sbGame = g;
                    break;
                }
            }
        }

        JSONObject comp = raw.optJSONObject("header") != null
            && raw.optJSONObject("header").optJSONArray("competitions") != null
            ? raw.optJSONObject("header").optJSONArray("competitions").optJSONObject(0)
            : new JSONObject();
        JSONArray competitors = comp != null ? comp.optJSONArray("competitors") : null;
        JSONObject homeComp = findCompetitor(competitors, "home", 0);
        JSONObject awayComp = findCompetitor(competitors, "away", 1);

        JSONObject home = sbGame != null ? new JSONObject(sbGame.getJSONObject("home").toString()) : normalizeTeam(homeComp);
        JSONObject away = sbGame != null ? new JSONObject(sbGame.getJSONObject("away").toString()) : normalizeTeam(awayComp);

        if (homeComp != null && homeComp.has("score")) home.put("score", parseIntSafe(homeComp.optString("score", "0"), home.optInt("score", 0)));
        if (awayComp != null && awayComp.has("score")) away.put("score", parseIntSafe(awayComp.optString("score", "0"), away.optInt("score", 0)));
        if (homeComp != null && homeComp.optJSONArray("linescores") != null && homeComp.optJSONArray("linescores").length() > 0) {
            home.put("linescores", parseLinescores(homeComp.optJSONArray("linescores")));
        }
        if (awayComp != null && awayComp.optJSONArray("linescores") != null && awayComp.optJSONArray("linescores").length() > 0) {
            away.put("linescores", parseLinescores(awayComp.optJSONArray("linescores")));
        }

        // Enrich colors/logos from boxscore
        JSONObject box = raw.optJSONObject("boxscore");
        if (box != null && box.optJSONArray("teams") != null) {
            JSONArray bts = box.optJSONArray("teams");
            for (int i = 0; i < bts.length(); i++) {
                JSONObject bt = bts.optJSONObject(i);
                JSONObject t = bt != null ? bt.optJSONObject("team") : null;
                if (t == null) continue;
                String tid = t.optString("id", "");
                if (tid.equals(home.optString("id"))) {
                    if (!t.optString("color", "").isEmpty()) home.put("color", ensureHex(t.optString("color"), home.optString("color")));
                    if (home.optString("logo", "").isEmpty() && !t.optString("logo", "").isEmpty()) home.put("logo", t.optString("logo"));
                } else if (tid.equals(away.optString("id"))) {
                    if (!t.optString("color", "").isEmpty()) away.put("color", ensureHex(t.optString("color"), away.optString("color")));
                    if (away.optString("logo", "").isEmpty() && !t.optString("logo", "").isEmpty()) away.put("logo", t.optString("logo"));
                }
            }
        }

        JSONObject st = comp != null && comp.optJSONObject("status") != null ? comp.optJSONObject("status") : new JSONObject();
        JSONObject stType = st.optJSONObject("type") != null ? st.optJSONObject("type") : new JSONObject();
        int period = st.optInt("period", sbGame != null ? sbGame.getJSONObject("status").optInt("period", 1) : 1);
        boolean isHalftime = "STATUS_HALFTIME".equals(stType.optString("name", ""));
        String state = stType.optString("state", sbGame != null ? sbGame.getJSONObject("status").optString("state", "pre") : "pre");
        String clock = st.optString("displayClock", sbGame != null ? sbGame.getJSONObject("status").optString("clock", "0:00") : "0:00");

        JSONArray rawPlays = raw.optJSONArray("plays");
        JSONArray plays = new JSONArray();
        JSONArray shots = new JSONArray();
        List<JSONObject> scoringList = new ArrayList<>();
        JSONObject latestPlay = null;

        if (rawPlays != null) {
            for (int i = 0; i < rawPlays.length(); i++) {
                JSONObject p = rawPlays.optJSONObject(i);
                if (p == null) continue;
                String tid = p.optJSONObject("team") != null ? p.optJSONObject("team").optString("id", "") : "";
                String side = tid.equals(home.optString("id")) ? "home" : (tid.equals(away.optString("id")) ? "away" : null);
                JSONObject teamObj = "home".equals(side) ? home : ("away".equals(side) ? away : null);
                JSONObject coord = normalizeCoord(p.optJSONObject("coordinate"));
                String kind = classifyPlay(p);

                JSONObject np = new JSONObject()
                    .put("id", p.optString("id", "p-" + i))
                    .put("sequence", p.optInt("sequenceNumber", i + 1))
                    .put("text", p.optString("text", "").trim())
                    .put("playKind", kind)
                    .put("typeText", p.optJSONObject("type") != null ? p.optJSONObject("type").optString("text", "") : "")
                    .put("shootingPlay", p.optBoolean("shootingPlay", false))
                    .put("scoringPlay", p.optBoolean("scoringPlay", false))
                    .put("scoreValue", p.optInt("scoreValue", 0))
                    .put("period", p.optJSONObject("period") != null ? p.optJSONObject("period").optInt("number", 1) : 1)
                    .put("clock", p.optJSONObject("clock") != null ? p.optJSONObject("clock").optString("displayValue", "") : "")
                    .put("awayScore", p.optInt("awayScore", 0))
                    .put("homeScore", p.optInt("homeScore", 0))
                    .put("teamId", tid)
                    .put("teamSide", side != null ? side : JSONObject.NULL)
                    .put("teamAbbr", teamObj != null ? teamObj.optString("abbreviation", "") : "")
                    .put("teamColor", teamObj != null ? teamObj.optString("color", "#94a3b8") : "#94a3b8")
                    .put("coordinate", coord != null ? coord : JSONObject.NULL);

                plays.put(np);
                if (np.optBoolean("shootingPlay") && coord != null) shots.put(np);
                if (np.optBoolean("scoringPlay")) scoringList.add(np);
                latestPlay = np;
            }
        }

        JSONArray scoringPlays = new JSONArray();
        int scStart = Math.max(0, scoringList.size() - 20);
        for (int i = scStart; i < scoringList.size(); i++) scoringPlays.put(scoringList.get(i));

        JSONArray wpOut = new JSONArray();
        JSONArray wpRaw = raw.optJSONArray("winprobability");
        if (wpRaw != null) {
            for (int i = 0; i < wpRaw.length(); i++) {
                JSONObject w = wpRaw.optJSONObject(i);
                if (w == null) continue;
                double hp = w.optDouble("homeWinPercentage", 0.5);
                wpOut.put(new JSONObject()
                    .put("homeWinPct", hp)
                    .put("awayWinPct", 1.0 - hp)
                    .put("playId", w.optString("playId", "")));
            }
        }

        String latestText = latestPlay != null ? latestPlay.optString("text", "") : "";
        String lastTeamId = latestPlay != null ? latestPlay.optString("teamId", "") : "";
        JSONObject situation = buildSituation(home, away, state, period, clock, isHalftime, lastTeamId, latestText);

        JSONArray broadcasts = normalizeBroadcasts(comp != null ? comp.optJSONArray("broadcasts") : null);
        if (broadcasts.length() == 0 && sbGame != null && sbGame.optJSONArray("broadcasts") != null) {
            broadcasts = sbGame.optJSONArray("broadcasts");
        }

        JSONObject game = new JSONObject()
            .put("id", eventId)
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("name", sbGame != null ? sbGame.optString("name") : (away.optString("displayName") + " at " + home.optString("displayName")))
            .put("shortName", sbGame != null ? sbGame.optString("shortName") : (away.optString("abbreviation") + " @ " + home.optString("abbreviation")))
            .put("date", comp != null ? comp.optString("date", "") : "")
            .put("status", new JSONObject()
                .put("state", state)
                .put("period", period)
                .put("clock", clock)
                .put("detail", stType.optString("detail", sbGame != null ? sbGame.getJSONObject("status").optString("detail", "") : ""))
                .put("shortDetail", stType.optString("shortDetail", sbGame != null ? sbGame.getJSONObject("status").optString("shortDetail", "") : ""))
                .put("periodLabel", formatPeriodLabel(period, isHalftime))
                .put("isHalftime", isHalftime)
                .put("isFinal", stType.optBoolean("completed", false)))
            .put("away", away)
            .put("home", home)
            .put("situation", situation)
            .put("broadcasts", broadcasts)
            .put("venue", sbGame != null && sbGame.has("venue") ? sbGame.opt("venue") : JSONObject.NULL)
            .put("odds", sbGame != null && sbGame.has("odds") ? sbGame.opt("odds") : JSONObject.NULL);

        JSONObject result = new JSONObject()
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("mode", "live")
            .put("updatedAt", Instant.now().toString())
            .put("game", game)
            .put("plays", plays)
            .put("shots", shots)
            .put("drives", new JSONObject().put("current", JSONObject.NULL).put("previous", new JSONArray()))
            .put("scoringPlays", scoringPlays)
            .put("winProbability", wpOut)
            .put("teamStats", normalizeTeamStats(box, away.optString("id"), home.optString("id")))
            .put("leaders", normalizeLeaders(raw.optJSONArray("leaders"), away.optString("id"), home.optString("id")));

        summaryCache.put(eventId, new CacheEntry(result, now));
        return result;
    }

    private JSONObject normalizeScoreboardEvent(JSONObject ev) throws JSONException {
        JSONObject comp = ev != null && ev.optJSONArray("competitions") != null ? ev.optJSONArray("competitions").optJSONObject(0) : new JSONObject();
        JSONArray competitors = comp != null ? comp.optJSONArray("competitors") : null;
        JSONObject homeComp = findCompetitor(competitors, "home", 0);
        JSONObject awayComp = findCompetitor(competitors, "away", 1);

        JSONObject home = normalizeTeam(homeComp);
        JSONObject away = normalizeTeam(awayComp);

        JSONObject st = ev != null && ev.optJSONObject("status") != null ? ev.optJSONObject("status") : new JSONObject();
        JSONObject stType = st.optJSONObject("type") != null ? st.optJSONObject("type") : new JSONObject();
        String state = stType.optString("state", "pre");
        int period = st.optInt("period", 1);
        String clock = st.optString("displayClock", "0:00");
        boolean isHalftime = "STATUS_HALFTIME".equals(stType.optString("name", ""));

        JSONObject rawSit = comp != null ? comp.optJSONObject("situation") : null;
        JSONObject lastPlay = rawSit != null ? rawSit.optJSONObject("lastPlay") : null;
        String lastTeamId = lastPlay != null && lastPlay.optJSONObject("team") != null
            ? lastPlay.optJSONObject("team").optString("id", "")
            : "";
        String lastText = lastPlay != null ? lastPlay.optString("text", "") : "";

        JSONObject venueRaw = comp != null ? comp.optJSONObject("venue") : null;
        JSONObject venue = null;
        if (venueRaw != null && !venueRaw.optString("fullName", "").isEmpty()) {
            JSONObject addr = venueRaw.optJSONObject("address");
            venue = new JSONObject()
                .put("name", venueRaw.optString("fullName", ""))
                .put("city", addr != null ? addr.optString("city", "") : "")
                .put("state", addr != null ? addr.optString("state", "") : "")
                .put("indoor", true);
        }

        return new JSONObject()
            .put("id", ev != null ? ev.optString("id", "") : "")
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("name", ev != null ? ev.optString("name", "") : "")
            .put("shortName", ev != null ? ev.optString("shortName", "") : "")
            .put("date", ev != null ? ev.optString("date", "") : "")
            .put("status", new JSONObject()
                .put("state", state)
                .put("period", period)
                .put("clock", clock)
                .put("detail", stType.optString("detail", ""))
                .put("shortDetail", stType.optString("shortDetail", stType.optString("description", "")))
                .put("periodLabel", formatPeriodLabel(period, isHalftime))
                .put("isHalftime", isHalftime)
                .put("isFinal", stType.optBoolean("completed", false)))
            .put("away", away)
            .put("home", home)
            .put("situation", buildSituation(home, away, state, period, clock, isHalftime, lastTeamId, lastText))
            .put("broadcasts", normalizeBroadcasts(comp != null ? comp.optJSONArray("broadcasts") : null))
            .put("venue", venue != null ? venue : JSONObject.NULL)
            .put("odds", JSONObject.NULL);
    }

    private JSONObject normalizeTeam(JSONObject comp) throws JSONException {
        JSONObject t = comp != null && comp.optJSONObject("team") != null ? comp.optJSONObject("team") : new JSONObject();
        boolean isHome = comp != null && "home".equals(comp.optString("homeAway"));
        String record = "";
        if (comp != null && comp.optJSONArray("records") != null) {
            JSONArray recs = comp.optJSONArray("records");
            for (int i = 0; i < recs.length(); i++) {
                JSONObject r = recs.optJSONObject(i);
                if (r != null && ("total".equals(r.optString("type")) || "overall".equals(r.optString("name")))) {
                    record = r.optString("summary", "");
                    break;
                }
            }
        }
        int rawRank = comp != null && comp.optJSONObject("curatedRank") != null
            ? comp.optJSONObject("curatedRank").optInt("current", 99) : 99;
        String logo = t.optString("logo", "");
        if (logo.isEmpty() && t.optJSONArray("logos") != null && t.optJSONArray("logos").length() > 0) {
            logo = t.optJSONArray("logos").optJSONObject(0).optString("href", "");
        }

        JSONObject out = new JSONObject()
            .put("id", comp != null ? comp.optString("id", t.optString("id", "")) : "")
            .put("name", t.optString("name", t.optString("shortDisplayName", t.optString("abbreviation", ""))))
            .put("shortDisplayName", t.optString("shortDisplayName", t.optString("name", "")))
            .put("displayName", t.optString("displayName", t.optString("name", "")))
            .put("abbreviation", t.optString("abbreviation", "TBD"))
            .put("location", t.optString("location", ""))
            .put("color", ensureHex(t.optString("color", ""), isHome ? "#1d4ed8" : "#b91c1c"))
            .put("alternateColor", ensureHex(t.optString("alternateColor", ""), "#f8fafc"))
            .put("logo", logo)
            .put("score", parseIntSafe(comp != null ? comp.optString("score", "0") : "0", 0))
            .put("record", record)
            .put("rank", (rawRank >= 1 && rawRank <= 25) ? rawRank : JSONObject.NULL)
            .put("linescores", parseLinescores(comp != null ? comp.optJSONArray("linescores") : null))
            .put("timeouts", 3)
            .put("winner", comp != null && comp.optBoolean("winner", false));
        return out;
    }

    private JSONObject buildSituation(JSONObject home, JSONObject away, String state, int period,
                                      String clock, boolean isHalftime, String lastTeamId, String lastText) throws JSONException {
        int hScore = home.optInt("score", 0);
        int aScore = away.optInt("score", 0);
        int diff = Math.abs(hScore - aScore);
        boolean isCrunch = "in".equals(state) && !isHalftime && period >= 2 && parseClockSeconds(clock) <= 300 && diff <= 8;
        String side = lastTeamId.equals(home.optString("id")) ? "home"
            : (lastTeamId.equals(away.optString("id")) ? "away" : null);

        String leadText = "";
        if ("in".equals(state)) {
            if (isHalftime) {
                leadText = hScore == aScore ? "HALFTIME · Tie Game"
                    : "HALFTIME · " + (hScore > aScore ? home.optString("abbreviation") : away.optString("abbreviation")) + " +" + diff;
            } else if (hScore == aScore) {
                leadText = isCrunch ? "CRUNCH TIME · Tie Game" : "Tie Game";
            } else {
                String ldr = hScore > aScore ? home.optString("abbreviation") : away.optString("abbreviation");
                leadText = isCrunch ? ("CRUNCH TIME · " + ldr + " by " + diff) : (ldr + " leads by " + diff);
            }
        }

        return new JSONObject()
            .put("possessionTeamId", lastTeamId.isEmpty() ? JSONObject.NULL : lastTeamId)
            .put("possessionSide", side != null ? side : JSONObject.NULL)
            .put("isCrunchTime", isCrunch)
            .put("isRedZone", isCrunch)
            .put("downDistanceText", leadText)
            .put("shortDownDistanceText", "in".equals(state)
                ? (hScore == aScore ? "TIED" : ((hScore > aScore ? home.optString("abbreviation") : away.optString("abbreviation")) + " +" + diff))
                : "")
            .put("lastPlayText", lastText)
            .put("awayTimeouts", 3)
            .put("homeTimeouts", 3);
    }

    private JSONArray normalizeTeamStats(JSONObject box, String awayId, String homeId) throws JSONException {
        JSONArray out = new JSONArray();
        if (box == null || box.optJSONArray("teams") == null || box.optJSONArray("teams").length() < 2) return out;
        JSONArray teams = box.optJSONArray("teams");
        JSONObject awayBox = teams.optJSONObject(0);
        JSONObject homeBox = teams.optJSONObject(1);
        for (int i = 0; i < teams.length(); i++) {
            JSONObject bt = teams.optJSONObject(i);
            String tid = bt != null && bt.optJSONObject("team") != null ? bt.optJSONObject("team").optString("id", "") : "";
            if (tid.equals(awayId)) awayBox = bt;
            if (tid.equals(homeId)) homeBox = bt;
        }
        Map<String, String> aMap = statsToMap(awayBox);
        Map<String, String> hMap = statsToMap(homeBox);

        addStatRow(out, "fg", "Field Goals", fmtPct(aMap, "fieldGoalsMade-fieldGoalsAttempted", "fieldGoalPct"), fmtPct(hMap, "fieldGoalsMade-fieldGoalsAttempted", "fieldGoalPct"));
        addStatRow(out, "threePt", "3-Pointers", fmtPct(aMap, "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "threePointFieldGoalPct"), fmtPct(hMap, "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "threePointFieldGoalPct"));
        addStatRow(out, "ft", "Free Throws", fmtPct(aMap, "freeThrowsMade-freeThrowsAttempted", "freeThrowPct"), fmtPct(hMap, "freeThrowsMade-freeThrowsAttempted", "freeThrowPct"));
        addStatRow(out, "reb", "Rebounds", aMap.getOrDefault("totalRebounds", "—"), hMap.getOrDefault("totalRebounds", "—"));
        addStatRow(out, "ast", "Assists", aMap.getOrDefault("assists", "—"), hMap.getOrDefault("assists", "—"));
        addStatRow(out, "tov", "Turnovers", aMap.getOrDefault("turnovers", aMap.getOrDefault("totalTurnovers", "—")), hMap.getOrDefault("turnovers", hMap.getOrDefault("totalTurnovers", "—")));
        addStatRow(out, "stl", "Steals", aMap.getOrDefault("steals", "—"), hMap.getOrDefault("steals", "—"));
        addStatRow(out, "blk", "Blocks", aMap.getOrDefault("blocks", "—"), hMap.getOrDefault("blocks", "—"));
        addStatRow(out, "paint", "Points in Paint", aMap.getOrDefault("pointsInPaint", "—"), hMap.getOrDefault("pointsInPaint", "—"));
        addStatRow(out, "fouls", "Fouls", aMap.getOrDefault("fouls", "—"), hMap.getOrDefault("fouls", "—"));
        return out;
    }

    private JSONArray normalizeLeaders(JSONArray arr, String awayId, String homeId) throws JSONException {
        JSONArray out = new JSONArray();
        if (arr == null) return out;
        JSONObject awayEntry = null;
        JSONObject homeEntry = null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject e = arr.optJSONObject(i);
            String tid = e != null && e.optJSONObject("team") != null ? e.optJSONObject("team").optString("id", "") : "";
            if (tid.equals(awayId)) awayEntry = e;
            if (tid.equals(homeId)) homeEntry = e;
        }
        String[][] cats = {{"points", "Points", "PTS"}, {"rebounds", "Rebounds", "REB"}, {"assists", "Assists", "AST"}};
        for (String[] c : cats) {
            JSONObject a = extractLeader(awayEntry, c[0], c[2]);
            JSONObject h = extractLeader(homeEntry, c[0], c[2]);
            if (a != null || h != null) {
                out.put(new JSONObject().put("category", c[1])
                    .put("away", a != null ? a : JSONObject.NULL)
                    .put("home", h != null ? h : JSONObject.NULL));
            }
        }
        return out;
    }

    private JSONObject extractLeader(JSONObject entry, String catName, String unit) throws JSONException {
        if (entry == null || entry.optJSONArray("leaders") == null) return null;
        JSONArray cats = entry.optJSONArray("leaders");
        for (int i = 0; i < cats.length(); i++) {
            JSONObject cat = cats.optJSONObject(i);
            if (cat != null && catName.equals(cat.optString("name"))) {
                JSONArray ls = cat.optJSONArray("leaders");
                if (ls != null && ls.length() > 0) {
                    JSONObject top = ls.optJSONObject(0);
                    JSONObject ath = top.optJSONObject("athlete");
                    String val = top.optString("displayValue", "");
                    String stats = val.matches("^\\d+$") ? (val + " " + unit) : val;
                    return new JSONObject()
                        .put("name", ath != null ? ath.optString("shortName", ath.optString("displayName", "—")) : "—")
                        .put("stats", stats)
                        .put("headshot", ath != null && ath.optJSONObject("headshot") != null ? ath.optJSONObject("headshot").optString("href", "") : "");
                }
            }
        }
        return null;
    }

    // Minimal ticking simulation for offline/off-hours Chromebook testing
    private JSONObject getDemoScoreboard() throws JSONException {
        int tick = (int) ((System.currentTimeMillis() - SIM_START_MS) / 7000);
        int aScore = 64 + (tick % 6) * 2;
        int hScore = 65 + (tick % 5) * 2;
        JSONObject game = new JSONObject()
            .put("id", "sim-ncaab-1")
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("name", "Duke Blue Devils at Kansas Jayhawks")
            .put("shortName", "DUKE @ KU")
            .put("date", Instant.now().toString())
            .put("status", new JSONObject().put("state", "in").put("period", 2).put("clock", "2:18").put("detail", "2:18 - 2nd Half").put("shortDetail", "2:18 - 2nd").put("periodLabel", "2ND").put("isHalftime", false).put("isFinal", false))
            .put("away", new JSONObject().put("id", "150").put("name", "Blue Devils").put("shortDisplayName", "Duke").put("displayName", "Duke Blue Devils").put("abbreviation", "DUKE").put("color", "#003087").put("alternateColor", "#ffffff").put("logo", "https://a.espncdn.com/i/teamlogos/ncaa/500/150.png").put("score", aScore).put("record", "9-1").put("rank", 2).put("linescores", new JSONArray().put(34).put(aScore - 34)).put("timeouts", 2).put("winner", false))
            .put("home", new JSONObject().put("id", "2305").put("name", "Jayhawks").put("shortDisplayName", "Kansas").put("displayName", "Kansas Jayhawks").put("abbreviation", "KU").put("color", "#0051ba").put("alternateColor", "#e8000d").put("logo", "https://a.espncdn.com/i/teamlogos/ncaa/500/2305.png").put("score", hScore).put("record", "10-0").put("rank", 1).put("linescores", new JSONArray().put(35).put(hScore - 35)).put("timeouts", 2).put("winner", false))
            .put("situation", new JSONObject().put("possessionSide", tick % 2 == 0 ? "away" : "home").put("isCrunchTime", true).put("isRedZone", true).put("downDistanceText", "CRUNCH TIME · Top-2 Showdown").put("shortDownDistanceText", "Crunch Time").put("lastPlayText", "C. Flagg drains 24-foot wing three pointer!"))
            .put("broadcasts", new JSONArray().put("ESPN"))
            .put("venue", new JSONObject().put("name", "Allen Fieldhouse").put("city", "Lawrence").put("state", "KS").put("indoor", true));

        return new JSONObject()
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("mode", "demo")
            .put("season", "2026-27")
            .put("week", "Top 25 Sim")
            .put("updatedAt", Instant.now().toString())
            .put("games", new JSONArray().put(game));
    }

    private JSONObject getDemoSummary(String eventId) throws JSONException {
        JSONObject sb = getDemoScoreboard();
        JSONObject game = sb.getJSONArray("games").getJSONObject(0);
        JSONArray plays = new JSONArray()
            .put(new JSONObject().put("id", "sim-1").put("sequence", 1).put("text", "H. Dickinson makes 6-foot hook shot").put("playKind", "two_pt").put("shootingPlay", true).put("scoringPlay", true).put("scoreValue", 2).put("period", 2).put("clock", "3:12").put("awayScore", 62).put("homeScore", 65).put("teamSide", "home").put("teamAbbr", "KU").put("teamColor", "#0051ba").put("coordinate", new JSONObject().put("x", 22).put("y", 6)))
            .put(new JSONObject().put("id", "sim-2").put("sequence", 2).put("text", "C. Flagg drains 24-foot wing three pointer!").put("playKind", "three_pt").put("shootingPlay", true).put("scoringPlay", true).put("scoreValue", 3).put("period", 2).put("clock", "2:18").put("awayScore", 65).put("homeScore", 65).put("teamSide", "away").put("teamAbbr", "DUKE").put("teamColor", "#003087").put("coordinate", new JSONObject().put("x", 12).put("y", 21)));

        return new JSONObject()
            .put("sport", "ncaab")
            .put("sportType", "basketball")
            .put("mode", "demo")
            .put("updatedAt", Instant.now().toString())
            .put("game", game)
            .put("plays", plays)
            .put("shots", plays)
            .put("drives", new JSONObject().put("current", JSONObject.NULL).put("previous", new JSONArray()))
            .put("scoringPlays", plays)
            .put("winProbability", new JSONArray().put(new JSONObject().put("homeWinPct", 0.52).put("awayWinPct", 0.48)))
            .put("teamStats", new JSONArray())
            .put("leaders", new JSONArray());
    }

    // ---- Helpers ----

    private JSONObject fetchJson(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(9000);
        conn.setRequestProperty("User-Agent", "FieldCast-Chromebook/1.1");
        conn.setRequestProperty("Accept", "application/json");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
        try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return new JSONObject(sb.toString());
        } finally {
            conn.disconnect();
        }
    }

    private static JSONObject findCompetitor(JSONArray arr, String homeAway, int fallbackIdx) {
        if (arr == null || arr.length() == 0) return null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject c = arr.optJSONObject(i);
            if (c != null && homeAway.equals(c.optString("homeAway"))) return c;
        }
        return arr.optJSONObject(Math.min(fallbackIdx, arr.length() - 1));
    }

    private static JSONArray parseLinescores(JSONArray raw) {
        JSONArray out = new JSONArray();
        if (raw == null || raw.length() == 0) {
            out.put(0).put(0);
            return out;
        }
        for (int i = 0; i < raw.length(); i++) {
            JSONObject l = raw.optJSONObject(i);
            out.put(l != null ? (int) Math.round(l.optDouble("value", 0)) : 0);
        }
        return out;
    }

    private static JSONArray normalizeBroadcasts(JSONArray raw) {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject b = raw.optJSONObject(i);
            if (b == null) continue;
            JSONArray names = b.optJSONArray("names");
            if (names != null) {
                for (int j = 0; j < names.length(); j++) {
                    String n = names.optString(j, "").trim();
                    if (!n.isEmpty() && seen.add(n)) out.put(n);
                }
            }
        }
        return out;
    }

    private static JSONObject normalizeCoord(JSONObject c) throws JSONException {
        if (c == null || !c.has("x") || !c.has("y")) return null;
        double x = c.optDouble("x", -9999);
        double y = c.optDouble("y", -9999);
        if (x < -2 || x > 52 || y < -2 || y > 55) return null;
        return new JSONObject().put("x", x).put("y", y);
    }

    private static String classifyPlay(JSONObject p) {
        String type = p.optJSONObject("type") != null ? p.optJSONObject("type").optString("text", "").toLowerCase(Locale.ROOT) : "";
        String text = p.optString("text", "").toLowerCase(Locale.ROOT);
        int pts = p.optInt("scoreValue", 0);
        if (p.optBoolean("scoringPlay", false)) {
            if (pts == 3 || text.contains("three point")) return "three_pt";
            if (text.contains("dunk") || type.contains("dunk")) return "dunk";
            if (pts == 1 || text.contains("free throw")) return "free_throw";
            return "two_pt";
        }
        if (p.optBoolean("shootingPlay", false)) return "miss";
        if (type.contains("turnover") || text.contains("turnover")) return "turnover";
        if (type.contains("foul") || text.contains("foul")) return "foul";
        if (type.contains("rebound") || text.contains("rebound")) return "rebound";
        return "other";
    }

    private static Map<String, String> statsToMap(JSONObject teamBox) {
        Map<String, String> m = new HashMap<>();
        if (teamBox == null || teamBox.optJSONArray("statistics") == null) return m;
        JSONArray arr = teamBox.optJSONArray("statistics");
        for (int i = 0; i < arr.length(); i++) {
            JSONObject s = arr.optJSONObject(i);
            if (s != null) m.put(s.optString("name", ""), s.optString("displayValue", ""));
        }
        return m;
    }

    private static String fmtPct(Map<String, String> m, String madeKey, String pctKey) {
        String made = m.getOrDefault(madeKey, "");
        String p = m.getOrDefault(pctKey, "");
        if (!made.isEmpty() && !p.isEmpty()) return made + " (" + p + "%)";
        if (!made.isEmpty()) return made;
        return !p.isEmpty() ? (p + "%") : "—";
    }

    private static void addStatRow(JSONArray out, String key, String label, String away, String home) throws JSONException {
        if ("—".equals(away) && "—".equals(home)) return;
        out.put(new JSONObject().put("key", key).put("label", label).put("away", away).put("home", home));
    }

    private static String formatPeriodLabel(int period, boolean isHalftime) {
        if (isHalftime) return "HALF";
        if (period == 1) return "1ST";
        if (period == 2) return "2ND";
        if (period == 3) return "OT";
        return (period - 2) + "OT";
    }

    private static int stateRank(String state) {
        if ("in".equals(state)) return 0;
        if ("pre".equals(state)) return 1;
        return 2;
    }

    private static int minTeamRank(JSONObject g) {
        int a = g.optJSONObject("away") != null && !g.optJSONObject("away").isNull("rank") ? g.optJSONObject("away").optInt("rank", 99) : 99;
        int b = g.optJSONObject("home") != null && !g.optJSONObject("home").isNull("rank") ? g.optJSONObject("home").optInt("rank", 99) : 99;
        return Math.min(a, b);
    }

    private static double parseClockSeconds(String clock) {
        if (clock == null || clock.isEmpty()) return 9999;
        try {
            if (clock.contains(":")) {
                String[] parts = clock.split(":");
                return Double.parseDouble(parts[0]) * 60.0 + Double.parseDouble(parts[1]);
            }
            return Double.parseDouble(clock);
        } catch (Exception e) {
            return 9999;
        }
    }

    private static int parseIntSafe(String s, int def) {
        try { return Integer.parseInt(s.trim()); } catch (Exception e) { return def; }
    }

    private static String ensureHex(String color, String fallback) {
        if (color == null || color.trim().isEmpty()) return fallback;
        String c = color.trim().replaceFirst("^#", "");
        return c.matches("^[0-9a-fA-F]{6}$") ? ("#" + c) : fallback;
    }
}
