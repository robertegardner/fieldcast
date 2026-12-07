package com.fieldcast.chromebook;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;

/**
 * Ticking NFL Live Simulation Engine for standalone testing & off-day sync calibration.
 * Produces the exact same JSON schema as FieldCast's Node.js server.
 */
public class NflDemoService {
    private static final long SIM_STARTED_AT = System.currentTimeMillis();

    private static class PlaySpec {
        final String clock;
        final int start, end, down, dist, nextDown, nextDist, yards;
        final String kind, text;
        final boolean scoring;
        final int awayDelta, homeDelta;

        PlaySpec(String clock, int start, int end, int down, int dist, int nextDown, int nextDist,
                 String kind, int yards, boolean scoring, int awayDelta, int homeDelta, String text) {
            this.clock = clock;
            this.start = start;
            this.end = end;
            this.down = down;
            this.dist = dist;
            this.nextDown = nextDown;
            this.nextDist = nextDist;
            this.kind = kind;
            this.yards = yards;
            this.scoring = scoring;
            this.awayDelta = awayDelta;
            this.homeDelta = homeDelta;
            this.text = text;
        }
    }

    private static class TeamSpec {
        final String id, name, displayName, abbr, color, altColor, logo, record;

        TeamSpec(String id, String name, String displayName, String abbr, String color, String altColor, String logo, String record) {
            this.id = id;
            this.name = name;
            this.displayName = displayName;
            this.abbr = abbr;
            this.color = color;
            this.altColor = altColor;
            this.logo = logo;
            this.record = record;
        }
    }

    private static class GameSpec {
        final String id, broadcast, venueName, weather, odds, possSide;
        final TeamSpec away, home;
        final int baseAway, baseHome, period;
        final int[] awayQ, homeQ;
        final PlaySpec[] plays;

        GameSpec(String id, TeamSpec away, TeamSpec home, String broadcast, String venueName, String weather,
                 String odds, int baseAway, int baseHome, int[] awayQ, int[] homeQ, int period,
                 String possSide, PlaySpec[] plays) {
            this.id = id;
            this.away = away;
            this.home = home;
            this.broadcast = broadcast;
            this.venueName = venueName;
            this.weather = weather;
            this.odds = odds;
            this.baseAway = baseAway;
            this.baseHome = baseHome;
            this.awayQ = awayQ;
            this.homeQ = homeQ;
            this.period = period;
            this.possSide = possSide;
            this.plays = plays;
        }
    }

    private static final TeamSpec KC = new TeamSpec("12", "Chiefs", "Kansas City Chiefs", "KC", "#e31837", "#ffb612", "https://a.espncdn.com/i/teamlogos/nfl/500/kc.png", "11-2");
    private static final TeamSpec BUF = new TeamSpec("2", "Bills", "Buffalo Bills", "BUF", "#00338d", "#c60c30", "https://a.espncdn.com/i/teamlogos/nfl/500/buf.png", "10-3");
    private static final TeamSpec SF = new TeamSpec("25", "49ers", "San Francisco 49ers", "SF", "#aa0000", "#b3995d", "https://a.espncdn.com/i/teamlogos/nfl/500/sf.png", "9-4");
    private static final TeamSpec DET = new TeamSpec("8", "Lions", "Detroit Lions", "DET", "#0076b6", "#b0b7bc", "https://a.espncdn.com/i/teamlogos/nfl/500/det.png", "11-2");
    private static final TeamSpec BAL = new TeamSpec("33", "Ravens", "Baltimore Ravens", "BAL", "#241773", "#9e7c0c", "https://a.espncdn.com/i/teamlogos/nfl/500/bal.png", "9-4");
    private static final TeamSpec CIN = new TeamSpec("4", "Bengals", "Cincinnati Bengals", "CIN", "#fb4f14", "#000000", "https://a.espncdn.com/i/teamlogos/nfl/500/cin.png", "8-5");
    private static final TeamSpec PHI = new TeamSpec("21", "Eagles", "Philadelphia Eagles", "PHI", "#004c54", "#a5acaf", "https://a.espncdn.com/i/teamlogos/nfl/500/phi.png", "10-3");
    private static final TeamSpec DAL = new TeamSpec("6", "Cowboys", "Dallas Cowboys", "DAL", "#002244", "#869397", "https://a.espncdn.com/i/teamlogos/nfl/500/dal.png", "7-6");

    private static final GameSpec[] GAMES = new GameSpec[]{
        new GameSpec("sim-kc-buf", KC, BUF, "CBS", "Highmark Stadium", "29°F · Snow Squall", "BUF -2.5",
            24, 21, new int[]{7, 10, 7, 0}, new int[]{7, 7, 7, 0}, 4, "home", new PlaySpec[]{
                new PlaySpec("3:42", 25, 34, 1, 10, 2, 1, "rush", 9, false, 0, 0, "(Shotgun) J.Cook left guard to BUF 34 for 9 yards."),
                new PlaySpec("3:08", 34, 42, 2, 1, 1, 10, "rush", 8, false, 0, 0, "J.Allen scrambles right end to BUF 42 for 8 yards, 1ST DOWN."),
                new PlaySpec("2:31", 42, 64, 1, 10, 1, 10, "pass", 22, false, 0, 0, "(Shotgun) J.Allen pass deep middle to K.Shakir to KC 36 for 22 yards."),
                new PlaySpec("1:52", 64, 81, 1, 10, 1, 10, "pass", 17, false, 0, 0, "(Shotgun) J.Allen pass short left to D.Kincaid to KC 19 for 17 yards. RED ZONE."),
                new PlaySpec("1:18", 81, 88, 1, 10, 2, 3, "rush", 7, false, 0, 0, "J.Cook up the middle to KC 12 for 7 yards."),
                new PlaySpec("0:34", 88, 100, 2, 3, 1, 10, "touchdown", 12, true, 0, 7, "TOUCHDOWN! J.Allen pass short middle to D.Kincaid for 12 yards, TOUCHDOWN!")
            }),
        new GameSpec("sim-sf-det", SF, DET, "FOX", "Ford Field", "Indoors · 70°F", "DET -3.5",
            20, 24, new int[]{7, 6, 7, 0}, new int[]{7, 10, 7, 0}, 4, "away", new PlaySpec[]{
                new PlaySpec("6:15", 70, 58, 1, 10, 1, 10, "pass", 12, false, 0, 0, "B.Purdy pass short middle to G.Kittle to SF 42 for 12 yards."),
                new PlaySpec("5:40", 58, 43, 1, 10, 1, 10, "rush", 15, false, 0, 0, "C.McCaffrey left tackle to DET 43 for 15 yards."),
                new PlaySpec("4:50", 43, 22, 1, 10, 1, 10, "pass", 21, false, 0, 0, "(Shotgun) B.Purdy pass deep right to B.Aiyuk to DET 22 for 21 yards."),
                new PlaySpec("4:10", 22, 11, 1, 10, 1, 10, "rush", 11, false, 0, 0, "C.McCaffrey right end to DET 11 for 11 yards. RED ZONE."),
                new PlaySpec("3:18", 11, 0, 1, 10, 1, 10, "touchdown", 11, true, 7, 0, "TOUCHDOWN! C.McCaffrey up the middle for 11 yards, TOUCHDOWN!")
            }),
        new GameSpec("sim-bal-cin", BAL, CIN, "CBS", "Paycor Stadium", "38°F · Storm Warning", "BAL -1.5",
            17, 17, new int[]{3, 7, 7, 0}, new int[]{7, 7, 3, 0}, 3, "home", new PlaySpec[]{
                new PlaySpec("4:50", 30, 46, 1, 10, 1, 10, "pass", 16, false, 0, 0, "J.Burrow pass short right to J.Chase to CIN 46 for 16 yards."),
                new PlaySpec("4:05", 46, 72, 1, 10, 1, 10, "pass", 26, false, 0, 0, "J.Burrow pass deep left to T.Higgins to BAL 28 for 26 yards."),
                new PlaySpec("3:22", 72, 84, 1, 10, 1, 10, "pass", 12, false, 0, 0, "J.Burrow pass short middle to J.Chase to BAL 16 for 12 yards. RED ZONE."),
                new PlaySpec("2:41", 84, 91, 1, 10, 2, 3, "rush", 7, false, 0, 0, "C.Brown left tackle to BAL 9 for 7 yards.")
            }),
        new GameSpec("sim-phi-dal", PHI, DAL, "FOX", "AT&T Stadium", "Indoors · 72°F", "PHI -4.0",
            27, 13, new int[]{7, 10, 10, 0}, new int[]{3, 7, 3, 0}, 4, "away", new PlaySpec[]{
                new PlaySpec("8:10", 68, 52, 1, 10, 1, 10, "rush", 16, false, 0, 0, "S.Barkley left end to PHI 48 for 16 yards."),
                new PlaySpec("7:25", 52, 34, 1, 10, 1, 10, "pass", 18, false, 0, 0, "J.Hurts pass short right to A.Brown to DAL 34 for 18 yards."),
                new PlaySpec("6:35", 34, 18, 1, 10, 1, 10, "pass", 16, false, 0, 0, "J.Hurts pass short left to D.Smith to DAL 18 for 16 yards. RED ZONE."),
                new PlaySpec("5:50", 18, 10, 1, 10, 2, 2, "rush", 8, false, 0, 0, "S.Barkley up the middle to DAL 10 for 8 yards.")
            })
    };

    private static String ord(int d) {
        if (d == 1) return "1st";
        if (d == 2) return "2nd";
        if (d == 3) return "3rd";
        if (d == 4) return "4th";
        return d + "th";
    }

    private static String yardText(int yardLine, String homeAbbr, String awayAbbr) {
        if (yardLine == 50) return "50";
        if (yardLine < 50) return homeAbbr + " " + Math.max(1, yardLine);
        return awayAbbr + " " + Math.max(1, 100 - yardLine);
    }

    private static JSONObject teamJson(TeamSpec t, int score, int[] linescores) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", t.id);
        o.put("name", t.name);
        o.put("shortDisplayName", t.name);
        o.put("displayName", t.displayName);
        o.put("abbreviation", t.abbr);
        o.put("color", t.color);
        o.put("alternateColor", t.altColor);
        o.put("logo", t.logo);
        o.put("score", score);
        o.put("record", t.record);
        o.put("timeouts", 2);
        o.put("winner", false);
        JSONArray ls = new JSONArray();
        for (int v : linescores) ls.put(v);
        o.put("linescores", ls);
        return o;
    }

    private static JSONObject buildState(GameSpec spec) throws JSONException {
        long elapsedSec = (System.currentTimeMillis() - SIM_STARTED_AT) / 1000L;
        int step = (int) ((elapsedSec / 9L) % spec.plays.length);
        PlaySpec cur = spec.plays[step];

        int awayScore = spec.baseAway;
        int homeScore = spec.baseHome;
        int[] awayQ = spec.awayQ.clone();
        int[] homeQ = spec.homeQ.clone();

        for (int i = 0; i <= step; i++) {
            awayScore += spec.plays[i].awayDelta;
            homeScore += spec.plays[i].homeDelta;
            awayQ[3] += spec.plays[i].awayDelta;
            homeQ[3] += spec.plays[i].homeDelta;
        }

        TeamSpec poss = "home".equals(spec.possSide) ? spec.home : spec.away;
        int ballSpot = cur.end;
        int yte = "home".equals(spec.possSide) ? (100 - ballSpot) : ballSpot;
        boolean isRz = !cur.scoring && yte <= 20 && yte > 0;
        boolean goalToGo = !cur.scoring && yte <= cur.nextDist;
        String posText = yardText(ballSpot, spec.home.abbr, spec.away.abbr);
        String shortDd = cur.scoring ? "TOUCHDOWN" : (ord(cur.nextDown) + " & " + (goalToGo ? "Goal" : cur.nextDist));
        String fullDd = cur.scoring ? ("TOUCHDOWN " + poss.abbr) : (shortDd + " at " + posText);
        String periodSuffix = spec.period == 3 ? "3rd" : "4th";

        JSONObject status = new JSONObject();
        status.put("state", "in");
        status.put("detail", cur.clock + " - " + periodSuffix);
        status.put("shortDetail", cur.clock + " - " + periodSuffix);
        status.put("clock", cur.clock);
        status.put("period", spec.period);
        status.put("isHalftime", false);
        status.put("isFinal", false);

        JSONObject sit = new JSONObject();
        sit.put("down", cur.scoring ? 0 : cur.nextDown);
        sit.put("distance", cur.scoring ? 0 : cur.nextDist);
        sit.put("yardLine", ballSpot);
        sit.put("yardsToEndzone", yte);
        sit.put("downDistanceText", fullDd);
        sit.put("shortDownDistanceText", shortDd);
        sit.put("possessionText", posText);
        sit.put("possessionTeamId", poss.id);
        sit.put("possessionSide", spec.possSide);
        sit.put("isRedZone", isRz);
        sit.put("homeTimeouts", 2);
        sit.put("awayTimeouts", 2);
        sit.put("lastPlayText", cur.text);

        JSONObject game = new JSONObject();
        game.put("id", spec.id);
        game.put("sport", "nfl");
        game.put("isDemo", true);
        game.put("shortName", spec.away.abbr + " @ " + spec.home.abbr);
        game.put("name", spec.away.displayName + " at " + spec.home.displayName);
        game.put("date", Instant.now().toString());
        game.put("week", "Week 14 · SIM");
        game.put("status", status);
        game.put("away", teamJson(spec.away, awayScore, awayQ));
        game.put("home", teamJson(spec.home, homeScore, homeQ));
        game.put("situation", sit);
        game.put("broadcasts", new JSONArray().put(spec.broadcast));
        game.put("venue", new JSONObject().put("name", spec.venueName));
        game.put("weather", new JSONObject().put("displayValue", spec.weather));
        game.put("odds", new JSONObject().put("details", spec.odds));

        JSONArray playsArr = new JSONArray();
        JSONArray scoringArr = new JSONArray();
        for (int i = 0; i <= step; i++) {
            PlaySpec p = spec.plays[i];
            JSONObject po = new JSONObject();
            po.put("id", spec.id + "-p-" + i);
            po.put("sequence", i + 1);
            po.put("text", p.text);
            po.put("playKind", p.kind);
            po.put("typeText", p.kind.toUpperCase());
            po.put("statYardage", p.yards);
            po.put("scoringPlay", p.scoring);
            po.put("period", spec.period);
            po.put("clock", p.clock);
            po.put("awayScore", awayScore);
            po.put("homeScore", homeScore);
            po.put("possessionTeamId", poss.id);
            po.put("possessionSide", spec.possSide);
            po.put("startYardLine", p.start);
            po.put("endYardLine", p.end);
            po.put("down", p.down);
            po.put("distance", p.dist);
            po.put("downDistanceText", ord(p.down) + " & " + p.dist + " at " + yardText(p.start, spec.home.abbr, spec.away.abbr));
            playsArr.put(po);

            if (p.scoring) {
                scoringArr.put(new JSONObject()
                    .put("id", spec.id + "-sp-" + i)
                    .put("text", p.text)
                    .put("clock", p.clock)
                    .put("period", spec.period)
                    .put("teamAbbr", poss.abbr)
                    .put("teamColor", poss.color)
                    .put("awayScore", awayScore)
                    .put("homeScore", homeScore));
            }
        }

        JSONObject curDrive = new JSONObject();
        curDrive.put("id", spec.id + "-drive-cur");
        curDrive.put("description", (step + 1) + " plays, " + Math.abs(ballSpot - spec.plays[0].start) + " yards");
        curDrive.put("teamId", poss.id);
        curDrive.put("teamAbbr", poss.abbr);
        curDrive.put("result", cur.scoring ? "TD" : "IN PROGRESS");
        curDrive.put("plays", playsArr);

        JSONArray wpArr = new JSONArray();
        double baseWp = "home".equals(spec.possSide) ? 0.38 : 0.62;
        for (int i = 0; i < 12; i++) {
            double shift = "home".equals(spec.possSide) ? ((double) step / spec.plays.length) * 0.4 : -((double) step / spec.plays.length) * 0.35;
            double hwp = Math.max(0.06, Math.min(0.94, baseWp + Math.sin(i * 0.7) * 0.07 + ((double) i / 11.0) * shift));
            wpArr.put(new JSONObject().put("playId", "wp-" + i).put("homeWinPct", hwp).put("awayWinPct", 1.0 - hwp));
        }

        JSONArray statsArr = new JSONArray()
            .put(new JSONObject().put("label", "Total Yards").put("away", String.valueOf(312 + step * 5)).put("home", String.valueOf(328 + step * 8)))
            .put(new JSONObject().put("label", "Passing Yards").put("away", String.valueOf(224 + step * 4)).put("home", String.valueOf(239 + step * 6)))
            .put(new JSONObject().put("label", "Rushing Yards").put("away", String.valueOf(88 + step)).put("home", String.valueOf(89 + step * 2)))
            .put(new JSONObject().put("label", "First Downs").put("away", "19").put("home", String.valueOf(20 + step / 2)))
            .put(new JSONObject().put("label", "3rd Down Eff").put("away", "6-11").put("home", "7-12"))
            .put(new JSONObject().put("label", "Turnovers").put("away", "1").put("home", "1"));

        JSONObject result = new JSONObject();
        result.put("game", game);
        result.put("drives", new JSONObject().put("current", curDrive).put("previous", new JSONArray()));
        result.put("scoringPlays", scoringArr);
        result.put("winProbability", wpArr);
        result.put("teamStats", statsArr);
        result.put("leaders", new JSONArray());
        return result;
    }

    public static JSONObject getScoreboard() throws JSONException {
        JSONArray gamesArr = new JSONArray();
        for (GameSpec spec : GAMES) {
            gamesArr.put(buildState(spec).getJSONObject("game"));
        }
        JSONObject out = new JSONObject();
        out.put("sport", "nfl");
        out.put("mode", "demo");
        out.put("week", "Week 14 (Live Simulation)");
        out.put("updatedAt", Instant.now().toString());
        out.put("games", gamesArr);
        return out;
    }

    public static JSONObject getSummary(String eventId) throws JSONException {
        GameSpec target = GAMES[0];
        for (GameSpec spec : GAMES) {
            if (spec.id.equals(eventId)) {
                target = spec;
                break;
            }
        }
        JSONObject state = buildState(target);
        state.put("mode", "demo");
        state.put("updatedAt", Instant.now().toString());
        return state;
    }
}
