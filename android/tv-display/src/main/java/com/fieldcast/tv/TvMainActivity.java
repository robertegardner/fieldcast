package com.fieldcast.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.UUID;

/**
 * FieldCast TV — Android TV / Google TV Leanback Activity
 * Loads the server-hosted 10-foot FieldCast TV interface (/tv.html), keeps the screen awake,
 * enables autoplay for multi-source simulcast video tiles, and forwards TV remote D-pad keys
 * cleanly into the TV interface.
 */
public class TvMainActivity extends Activity {

    private static final String PREFS_NAME = "fieldcast_tv_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_DISPLAY_NAME = "display_name";
    private static final String KEY_DISPLAY_ID = "display_id";
    private static final String DEFAULT_SERVER_URL = "http://192.168.6.111:3001";

    private WebView webView;
    private boolean setupDialogShowing = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep TV screen awake during live games and simulcasts
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#070B14"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#070B14"));
        configureWebView(webView);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));

        setContentView(root);
        enterImmersiveMode();

        applyIntentConfig(getIntent());

        String savedUrl = getPrefs().getString(KEY_SERVER_URL, "").trim();
        if (savedUrl.isEmpty()) {
            savedUrl = DEFAULT_SERVER_URL;
            getPrefs().edit().putString(KEY_SERVER_URL, savedUrl).apply();
        }
        loadFieldCastTv(savedUrl);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (applyIntentConfig(intent)) {
            String savedUrl = getPrefs().getString(KEY_SERVER_URL, "").trim();
            if (!savedUrl.isEmpty()) {
                loadFieldCastTv(savedUrl);
            }
        }
    }

    private boolean applyIntentConfig(Intent intent) {
        if (intent == null) return false;
        String extraUrl = intent.getStringExtra("server_url");
        String extraName = intent.getStringExtra("display_name");
        SharedPreferences.Editor ed = getPrefs().edit();
        boolean changed = false;
        if (extraUrl != null && !extraUrl.trim().isEmpty()) {
            ed.putString(KEY_SERVER_URL, normalizeBaseUrl(extraUrl));
            changed = true;
        }
        if (extraName != null && !extraName.trim().isEmpty()) {
            ed.putString(KEY_DISPLAY_NAME, extraName.trim());
            changed = true;
        }
        if (changed) ed.apply();
        return changed;
    }

    private SharedPreferences getPrefs() {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    }

    private String getOrCreateDisplayId() {
        SharedPreferences prefs = getPrefs();
        String id = prefs.getString(KEY_DISPLAY_ID, "");
        if (id == null || id.isEmpty()) {
            id = "gtv-" + UUID.randomUUID().toString().substring(0, 8);
            prefs.edit().putString(KEY_DISPLAY_ID, id).apply();
        }
        return id;
    }

    private String getDisplayName() {
        String name = getPrefs().getString(KEY_DISPLAY_NAME, "Google TV");
        return (name == null || name.trim().isEmpty()) ? "Google TV" : name.trim();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);

        wv.addJavascriptInterface(new TvJsBridge(), "FieldCastTv");
        wv.setWebChromeClient(new WebChromeClient());
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    showConnectionErrorHtml(getPrefs().getString(KEY_SERVER_URL, ""),
                            error != null ? String.valueOf(error.getDescription()) : "Connection error");
                }
            }
        });
    }

    private void loadFieldCastTv(String rawBaseUrl) {
        String base = normalizeBaseUrl(rawBaseUrl);
        String url = base + "/tv.html?displayId=" + Uri.encode(getOrCreateDisplayId())
                + "&name=" + Uri.encode(getDisplayName())
                + "&app=androidtv";
        webView.loadUrl(url);
    }

    private String normalizeBaseUrl(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (!s.startsWith("http://") && !s.startsWith("https://")) {
            s = "http://" + s;
        }
        while (s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }

    private void showConnectionErrorHtml(String serverUrl, String reason) {
        String safeUrl = serverUrl == null ? "" : serverUrl.replace("<", "&lt;");
        String safeReason = reason == null ? "" : reason.replace("<", "&lt;");
        String html = "<!doctype html><html><head><style>"
                + "body{background:#070b14;color:#f8fafc;font-family:sans-serif;display:flex;flex-direction:column;"
                + "align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:32px;}"
                + ".btn{padding:16px 32px;font-size:22px;font-weight:700;border-radius:12px;border:3px solid #475569;"
                + "background:#1e293b;color:#fff;margin:0 10px;cursor:pointer;}"
                + ".btn.focused{border-color:#38bdf8;background:#0284c7;box-shadow:0 0 0 4px rgba(56,189,248,0.45);transform:scale(1.05);}"
                + "</style></head><body>"
                + "<h1 style='color:#38bdf8;font-size:38px;margin-bottom:12px;'>FieldCast TV — Cannot Reach Server</h1>"
                + "<p style='font-size:22px;color:#cbd5e1;margin:6px 0;'>Server: <code>" + safeUrl + "</code></p>"
                + "<p style='font-size:17px;color:#94a3b8;margin:6px 0 32px;'>" + safeReason + "</p>"
                + "<div>"
                + "<button id='b0' class='btn focused' onclick='FieldCastTv.openSetup()'>Change Server URL</button>"
                + "<button id='b1' class='btn' onclick='FieldCastTv.reload()'>Retry</button>"
                + "</div>"
                + "<p style='font-size:15px;color:#94a3b8;margin-top:24px;'>Use Left/Right &amp; OK — or press Back/Menu to edit URL</p>"
                + "<script>"
                + "var idx=0;var btns=[document.getElementById('b0'),document.getElementById('b1')];"
                + "function upd(){btns.forEach(function(b,i){b.classList.toggle('focused',i===idx);});}"
                + "window.FieldCastTvKey=function(k){"
                + "if(k==='left'||k==='right'||k==='up'||k==='down'){idx=1-idx;upd();return true;}"
                + "if(k==='enter'){btns[idx].click();return true;}"
                + "if(k==='back'||k==='menu'){FieldCastTv.openSetup();return true;}"
                + "return false;};"
                + "</script></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void showSetupDialog(boolean isFirstRun) {
        if (setupDialogShowing) return;
        setupDialogShowing = true;

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = 44;
        layout.setPadding(pad, 28, pad, 16);

        TextView urlLabel = new TextView(this);
        urlLabel.setText("FieldCast Server URL (e.g. https://fieldcast.yourdomain or http://192.168.1.10:3001)");
        urlLabel.setTextSize(15);
        layout.addView(urlLabel);

        EditText urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setHint("http://192.168.1.10:3001");
        urlInput.setText(getPrefs().getString(KEY_SERVER_URL, ""));
        layout.addView(urlInput);

        TextView nameLabel = new TextView(this);
        nameLabel.setText("TV Display Name (shown in Web UI & Chromebook APK)");
        nameLabel.setTextSize(15);
        nameLabel.setPadding(0, 22, 0, 0);
        layout.addView(nameLabel);

        EditText nameInput = new EditText(this);
        nameInput.setSingleLine(true);
        nameInput.setHint("Living Room TV");
        nameInput.setText(getDisplayName());
        layout.addView(nameInput);

        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("FieldCast TV Setup")
                .setView(layout)
                .setCancelable(!isFirstRun)
                .setPositiveButton("Connect", (d, w) -> {
                    setupDialogShowing = false;
                    String url = normalizeBaseUrl(urlInput.getText().toString());
                    String name = nameInput.getText().toString().trim();
                    if (name.isEmpty()) name = "Google TV";
                    getPrefs().edit()
                            .putString(KEY_SERVER_URL, url)
                            .putString(KEY_DISPLAY_NAME, name)
                            .apply();
                    loadFieldCastTv(url);
                });

        if (!isFirstRun) {
            b.setNegativeButton("Cancel", (d, w) -> setupDialogShowing = false);
        }

        AlertDialog dlg = b.create();
        dlg.setOnDismissListener(d -> setupDialogShowing = false);
        dlg.show();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (setupDialogShowing) {
            return super.dispatchKeyEvent(event);
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            String mapped = mapTvKey(event.getKeyCode());
            if (mapped != null) {
                sendKeyToWeb(mapped);
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private String mapTvKey(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER: return "enter";
            case KeyEvent.KEYCODE_BACK: return "back";
            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_SETTINGS: return "menu";
            case KeyEvent.KEYCODE_CHANNEL_UP: return "channelup";
            case KeyEvent.KEYCODE_CHANNEL_DOWN: return "channeldown";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "playpause";
            case KeyEvent.KEYCODE_VOLUME_MUTE:
            case KeyEvent.KEYCODE_MUTE: return "mute";
            case KeyEvent.KEYCODE_INFO: return "info";
            default: return null;
        }
    }

    private void sendKeyToWeb(String keyName) {
        if (webView == null) return;
        webView.evaluateJavascript("window.FieldCastTvKey && window.FieldCastTvKey('" + keyName + "');", null);
    }

    private void enterImmersiveMode() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    protected void onResume() {
        super.onResume();
        enterImmersiveMode();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class TvJsBridge {
        @JavascriptInterface
        public void openSetup() {
            runOnUiThread(() -> showSetupDialog(false));
        }

        @JavascriptInterface
        public void reload() {
            runOnUiThread(() -> {
                String savedUrl = getPrefs().getString(KEY_SERVER_URL, "").trim();
                if (!savedUrl.isEmpty()) {
                    loadFieldCastTv(savedUrl);
                } else if (webView != null) {
                    webView.reload();
                }
            });
        }
    }
}
