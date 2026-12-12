package com.fieldcast.chromebook;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;

/**
 * ChromeOS-optimized MainActivity for FieldCast.
 * Runs a self-contained embedded ESPN + Jellyfin/Plex/HDHomeRun/Radio proxy on 127.0.0.1,
 * with an optional one-click switch to a remote Docker FieldCast lab server.
 */
public class MainActivity extends Activity {
    private static final String PREFS_NAME = "fieldcast_chromebook_prefs";
    private static final String KEY_REMOTE_URL = "remote_server_url";
    private static final String KEY_KEEP_AWAKE = "keep_screen_awake";

    private FrameLayout rootContainer;
    private WebView webView;
    private LocalFieldCastServer localServer;
    private SharedPreferences prefs;

    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        applyKeepScreenOn(prefs.getBoolean(KEY_KEEP_AWAKE, true));

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#090D12"));
        rootContainer.setOnApplyWindowInsetsListener((v, insets) -> {
            if (customFullscreenView != null) {
                v.setPadding(0, 0, 0, 0);
            } else if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                v.setPadding(
                    insets.getSystemWindowInsetLeft(),
                    insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(),
                    insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });
        setContentView(rootContainer);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090D12"));
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);

        webView.addJavascriptInterface(new ChromebookBridge(), "FieldCastAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customFullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customFullscreenView = view;
                customViewCallback = callback;
                rootContainer.addView(view, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));
                webView.setVisibility(View.GONE);
                setImmersiveMode(true);
            }

            @Override
            public void onHideCustomView() {
                if (customFullscreenView == null) return;
                rootContainer.removeView(customFullscreenView);
                customFullscreenView = null;
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
                webView.setVisibility(View.VISIBLE);
                setImmersiveMode(false);
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                final EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("FieldCast")
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton("Save", (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton("Cancel", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
                return true;
            }
        });

        // Start embedded FieldCast server on 127.0.0.1
        localServer = new LocalFieldCastServer(this);
        try {
            localServer.start();
        } catch (Exception e) {
            Toast.makeText(this, "Failed starting built-in engine: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }

        loadConfiguredTarget();
    }

    private void loadConfiguredTarget() {
        String remote = prefs.getString(KEY_REMOTE_URL, "").trim();
        if (!remote.isEmpty() && (remote.startsWith("http://") || remote.startsWith("https://"))) {
            webView.loadUrl(remote);
        } else {
            webView.loadUrl("http://127.0.0.1:" + localServer.getPort() + "/");
        }
    }

    private void applyKeepScreenOn(boolean keepOn) {
        if (keepOn) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    @SuppressWarnings("deprecation")
    private void setImmersiveMode(boolean enable) {
        View decor = getWindow().getDecorView();
        if (enable) {
            decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    @Override
    public void onBackPressed() {
        if (customFullscreenView != null && webView.getWebChromeClient() != null) {
            webView.getWebChromeClient().onHideCustomView();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (localServer != null) localServer.stop();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    private class ChromebookBridge {
        @JavascriptInterface
        public String getRemoteServerUrl() {
            return prefs.getString(KEY_REMOTE_URL, "");
        }

        @JavascriptInterface
        public void setRemoteServerUrl(String url) {
            String clean = url == null ? "" : url.trim();
            prefs.edit().putString(KEY_REMOTE_URL, clean).apply();
            runOnUiThread(() -> {
                Toast.makeText(
                    MainActivity.this,
                    clean.isEmpty() ? "Switched to Built-In Chromebook Engine" : ("Connecting to " + clean),
                    Toast.LENGTH_SHORT
                ).show();
                loadConfiguredTarget();
            });
        }

        @JavascriptInterface
        public boolean getKeepScreenOn() {
            return prefs.getBoolean(KEY_KEEP_AWAKE, true);
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean keepOn) {
            prefs.edit().putBoolean(KEY_KEEP_AWAKE, keepOn).apply();
            runOnUiThread(() -> applyKeepScreenOn(keepOn));
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "1.10.1";
            }
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            try {
                return (int) getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
            } catch (Exception e) {
                return 20;
            }
        }

        @JavascriptInterface
        public String getStandaloneFavoritesJson() {
            try {
                return new MediaTunerService(MainActivity.this).getPreferences().toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public boolean openStreamingApp(String packageName, String webUrl) {
            runOnUiThread(() -> {
                boolean launched = false;
                if (packageName != null && !packageName.trim().isEmpty()) {
                    String pkg = packageName.trim();
                    // 1. Try opening the specific URL directly inside the target Android app
                    if (webUrl != null && !webUrl.trim().isEmpty()) {
                        try {
                            Intent appUrlIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(webUrl.trim()));
                            appUrlIntent.setPackage(pkg);
                            appUrlIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            if (appUrlIntent.resolveActivity(getPackageManager()) != null) {
                                startActivity(appUrlIntent);
                                launched = true;
                            }
                        } catch (Exception ignored) {}
                    }
                    // 2. Fallback: launch the installed Android app directly
                    if (!launched) {
                        try {
                            Intent launchIntent = getPackageManager().getLaunchIntentForPackage(pkg);
                            if (launchIntent != null) {
                                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(launchIntent);
                                launched = true;
                            }
                        } catch (Exception ignored) {}
                    }
                }
                // 3. Fallback: open web URL in Chromebook Chrome browser
                if (!launched && webUrl != null && !webUrl.trim().isEmpty()) {
                    try {
                        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(webUrl.trim()));
                        browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(browserIntent);
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "Could not open stream: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                    }
                }
            });
            return true;
        }
    }
}
