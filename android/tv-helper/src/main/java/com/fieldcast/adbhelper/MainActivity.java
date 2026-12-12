package com.fieldcast.adbhelper;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.Executors;

/**
 * TV-friendly Leanback status & diagnostics screen for FieldCast ADB Helper.
 * Fully navigable with a Google TV D-pad remote.
 */
public class MainActivity extends Activity {
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private TextView badgeView;
    private TextView statusBodyView;
    private TextView feedbackView;

    private final Runnable refreshTick = new Runnable() {
        @Override
        public void run() {
            refreshStatus();
            uiHandler.postDelayed(this, 3000L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        AdbSettingsManager.scheduleWatchdogJob(getApplicationContext());
        AdbKeepAliveService.startServiceSafe(getApplicationContext(), "activity-open");

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#0B1220"));
        scroll.setFillViewport(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int padH = dp(48);
        int padV = dp(36);
        root.setPadding(padH, padV, padH, padV);
        scroll.addView(root);

        // Header
        TextView title = new TextView(this);
        title.setText("FieldCast ADB Keep-Alive Helper");
        title.setTextColor(Color.parseColor("#F8FAFC"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("v" + AdbSettingsManager.APP_VERSION + " · Keeps Wireless Debugging ON across Google TV Streamer reboots");
        subtitle.setTextColor(Color.parseColor("#94A3B8"));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        subtitle.setPadding(0, dp(4), 0, dp(16));
        root.addView(subtitle);

        // Status Pill
        badgeView = new TextView(this);
        badgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        badgeView.setTypeface(Typeface.DEFAULT_BOLD);
        badgeView.setPadding(dp(14), dp(8), dp(14), dp(8));
        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        badgeLp.bottomMargin = dp(16);
        badgeView.setLayoutParams(badgeLp);
        root.addView(badgeView);

        // Info Card
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(16), dp(20), dp(16));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#131F33"));
        cardBg.setCornerRadius(dp(12));
        cardBg.setStroke(dp(1), Color.parseColor("#24354F"));
        card.setBackground(cardBg);

        statusBodyView = new TextView(this);
        statusBodyView.setTextColor(Color.parseColor("#E2E8F0"));
        statusBodyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        statusBodyView.setTypeface(Typeface.MONOSPACE);
        statusBodyView.setLineSpacing(dp(4), 1.0f);
        card.addView(statusBodyView);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.bottomMargin = dp(18);
        card.setLayoutParams(cardLp);
        root.addView(card);

        // Buttons Row
        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.START);

        Button enableBtn = makeTvButton("Enable Wireless ADB Now", "#16A34A", "#22C55E");
        enableBtn.setOnClickListener(v -> triggerEnable(false));
        btnRow.addView(enableBtn);

        Button toggleBtn = makeTvButton("Reset & Re-Enable ADB", "#0284C7", "#38BDF8");
        toggleBtn.setOnClickListener(v -> triggerEnable(true));
        btnRow.addView(toggleBtn);

        Button refreshBtn = makeTvButton("Refresh", "#334155", "#64748B");
        refreshBtn.setOnClickListener(v -> refreshStatus());
        btnRow.addView(refreshBtn);

        root.addView(btnRow);

        feedbackView = new TextView(this);
        feedbackView.setTextColor(Color.parseColor("#94A3B8"));
        feedbackView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        feedbackView.setPadding(0, dp(14), 0, 0);
        root.addView(feedbackView);

        setContentView(scroll);
        enableBtn.requestFocus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshStatus();
        uiHandler.removeCallbacks(refreshTick);
        uiHandler.postDelayed(refreshTick, 3000L);
    }

    @Override
    protected void onPause() {
        uiHandler.removeCallbacks(refreshTick);
        super.onPause();
    }

    private void triggerEnable(boolean forceToggle) {
        feedbackView.setText(forceToggle ? "Resetting & re-enabling Wireless Debugging..." : "Enabling Wireless Debugging...");
        Executors.newSingleThreadExecutor().execute(() -> {
            AdbSettingsManager.ApplyResult res =
                    AdbSettingsManager.ensureAdbEnabled(getApplicationContext(), forceToggle, "tv-ui");
            uiHandler.post(() -> {
                feedbackView.setText((res.ok ? "✓ " : "✕ ") + res.message);
                feedbackView.setTextColor(Color.parseColor(res.ok ? "#4ADE80" : "#F87171"));
                refreshStatus();
            });
        });
    }

    private void refreshStatus() {
        JSONObject st = AdbSettingsManager.buildStatusObject(getApplicationContext());
        boolean hasPerm = st.optBoolean("hasWriteSecureSettings", false);
        int adbWifi = st.optInt("adbWifiEnabled", 0);
        int adbEnabled = st.optInt("adbEnabled", 0);
        int allowedTime = st.optInt("adbAllowedConnectionTime", -1);
        int tlsPort = st.optInt("adbTlsPort", 0);
        int tcpPort = st.optInt("adbTcpPort", 0);
        boolean svcRunning = st.optBoolean("serviceRunning", false);
        String lanIp = st.optString("lanIp", "");
        long lastAt = st.optLong("lastAppliedAt", 0L);
        int applyCount = st.optInt("applyCount", 0);
        String lastReason = st.optString("lastReason", "");
        String lastError = st.optString("lastError", "");

        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setCornerRadius(dp(20));
        if (hasPerm && adbWifi == 1) {
            badgeView.setText("● ACTIVE · Wireless Debugging Auto-Keep-Alive Running");
            badgeView.setTextColor(Color.parseColor("#052E16"));
            badgeBg.setColor(Color.parseColor("#4ADE80"));
        } else if (!hasPerm) {
            badgeView.setText("▲ SETUP NEEDED · Grant WRITE_SECURE_SETTINGS via FieldCast (1-Click)");
            badgeView.setTextColor(Color.parseColor("#451A03"));
            badgeBg.setColor(Color.parseColor("#FBBF24"));
        } else {
            badgeView.setText("● READY · Waiting for Wireless Debugging / Network");
            badgeView.setTextColor(Color.parseColor("#082F49"));
            badgeBg.setColor(Color.parseColor("#38BDF8"));
        }
        badgeView.setBackground(badgeBg);

        String lastTimeStr = lastAt > 0
                ? new SimpleDateFormat("MMM d, h:mm:ss a", Locale.US).format(new Date(lastAt))
                : "Not triggered yet";
        String portStr = tlsPort > 0
                ? ":" + tlsPort + " (TLS)"
                : (tcpPort > 0 ? ":" + tcpPort + " (TCP)" : "Auto-discovered by FieldCast");
        String bridgeUrl = (!lanIp.isEmpty() ? "http://" + lanIp : "http://<streamer-ip>")
                + ":" + AdbSettingsManager.BRIDGE_PORT + "/status";

        StringBuilder sb = new StringBuilder();
        sb.append("WRITE_SECURE_SETTINGS : ").append(hasPerm ? "GRANTED ✓" : "MISSING ✕").append("\n");
        sb.append("Wireless Debugging    : ").append(adbWifi == 1 ? "ON ✓" : "OFF ✕").append("\n");
        sb.append("ADB Debugging         : ").append(adbEnabled == 1 ? "ON ✓" : "OFF").append("\n");
        sb.append("7-Day Auth Expiry     : ").append(allowedTime == 0 ? "DISABLED (Permanent) ✓" : "Default (" + allowedTime + ")").append("\n");
        sb.append("Detected ADB Port     : ").append(portStr).append("\n");
        sb.append("Keep-Alive Service    : ").append(svcRunning ? "RUNNING ✓" : "STARTING...").append("\n");
        sb.append("FieldCast Bridge URL  : ").append(bridgeUrl).append("\n");
        sb.append("Auto-Restore Count    : ").append(applyCount)
                .append(lastReason.isEmpty() ? "" : " (" + lastReason + " · " + lastTimeStr + ")");
        if (!lastError.isEmpty()) {
            sb.append("\nLast Error            : ").append(lastError);
        }
        if (!hasPerm) {
            sb.append("\n\nIn FieldCast -> Tuners & Lab -> Google TV Streamer (ADB), click\n\"Install / Update ADB Helper\" to grant WRITE_SECURE_SETTINGS automatically.");
        }
        statusBodyView.setText(sb.toString());
    }

    private Button makeTvButton(String label, String normalHex, String focusedHex) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setPadding(dp(20), dp(12), dp(20), dp(12));
        btn.setFocusable(true);
        btn.setFocusableInTouchMode(true);

        GradientDrawable normal = new GradientDrawable();
        normal.setColor(Color.parseColor(normalHex));
        normal.setCornerRadius(dp(8));

        GradientDrawable focused = new GradientDrawable();
        focused.setColor(Color.parseColor(focusedHex));
        focused.setCornerRadius(dp(8));
        focused.setStroke(dp(3), Color.WHITE);

        StateListDrawable bg = new StateListDrawable();
        bg.addState(new int[]{android.R.attr.state_focused}, focused);
        bg.addState(new int[]{android.R.attr.state_pressed}, focused);
        bg.addState(new int[]{}, normal);
        btn.setBackground(bg);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.rightMargin = dp(14);
        btn.setLayoutParams(lp);
        return btn;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
