package com.fieldcast.adbhelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.database.ContentObserver;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.provider.Settings;
import android.util.Log;

/**
 * Persistent lightweight Foreground Service that:
 * 1. Keeps Wireless Debugging (adb_wifi_enabled=1) active on boot, network reconnects,
 *    Settings.Global drops (via ContentObserver), and a 3-minute periodic check.
 * 2. Runs the tiny LAN HTTP status & trigger bridge on port 8765.
 */
public class AdbKeepAliveService extends Service {
    private static final String TAG = AdbSettingsManager.TAG;
    private static final String CHANNEL_ID = "fieldcast_adb_keepalive";
    private static final int NOTIFICATION_ID = 8765;
    private static final long PERIODIC_CHECK_MS = 3L * 60L * 1000L;

    private static volatile boolean running = false;
    private static volatile long startedAtMs = 0L;

    private HandlerThread workerThread;
    private Handler workerHandler;
    private LocalBridgeServer bridgeServer;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private ContentObserver adbWifiObserver;

    private final Runnable periodicCheckRunnable = new Runnable() {
        @Override
        public void run() {
            AdbSettingsManager.ensureAdbEnabled(AdbKeepAliveService.this, false, "periodic-check");
            if (workerHandler != null) {
                workerHandler.postDelayed(this, PERIODIC_CHECK_MS);
            }
        }
    };

    private final Runnable observerRestoreRunnable = () ->
            AdbSettingsManager.ensureAdbEnabled(AdbKeepAliveService.this, false, "observer-restore");

    public static boolean isRunning() {
        return running;
    }

    public static long getStartedAtMs() {
        return startedAtMs;
    }

    public static void startServiceSafe(Context context, String reason) {
        Intent intent = new Intent(context, AdbKeepAliveService.class);
        intent.putExtra("reason", reason);
        try {
            context.startForegroundService(intent);
        } catch (Throwable t) {
            Log.w(TAG, "startForegroundService fallback (" + reason + "): " + t.getMessage());
            try {
                context.startService(intent);
            } catch (Throwable t2) {
                Log.w(TAG, "startService failed (" + reason + "): " + t2.getMessage());
            }
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        startedAtMs = System.currentTimeMillis();

        startForegroundNotification();

        workerThread = new HandlerThread("FieldCastAdbWorker");
        workerThread.start();
        workerHandler = new Handler(workerThread.getLooper());

        bridgeServer = new LocalBridgeServer(this, AdbSettingsManager.BRIDGE_PORT);
        bridgeServer.start();

        registerNetworkWatcher();
        registerSettingsObserver();
        AdbSettingsManager.scheduleWatchdogJob(this);

        workerHandler.postDelayed(periodicCheckRunnable, PERIODIC_CHECK_MS);
        Log.i(TAG, "AdbKeepAliveService started");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String reason = (intent != null && intent.getStringExtra("reason") != null)
                ? intent.getStringExtra("reason")
                : "service-start";
        if (workerHandler != null) {
            workerHandler.post(() -> AdbSettingsManager.ensureAdbEnabled(this, false, reason));
            // Staggered post-boot retries in case Ethernet/Wi-Fi finishes associating after BOOT_COMPLETED
            workerHandler.postDelayed(() -> AdbSettingsManager.ensureAdbEnabled(this, false, reason + "+8s"), 8000L);
            workerHandler.postDelayed(() -> AdbSettingsManager.ensureAdbEnabled(this, false, reason + "+25s"), 25000L);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            if (adbWifiObserver != null) {
                getContentResolver().unregisterContentObserver(adbWifiObserver);
            }
        } catch (Throwable ignored) {}
        try {
            if (connectivityManager != null && networkCallback != null) {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            }
        } catch (Throwable ignored) {}
        if (bridgeServer != null) {
            bridgeServer.stop();
        }
        if (workerHandler != null) {
            workerHandler.removeCallbacksAndMessages(null);
        }
        if (workerThread != null) {
            workerThread.quitSafely();
        }
        Log.i(TAG, "AdbKeepAliveService stopped");
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startForegroundNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "FieldCast ADB Keep-Alive",
                    NotificationManager.IMPORTANCE_MIN
            );
            ch.setDescription("Keeps Wireless Debugging active for FieldCast remote control");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notif = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("FieldCast ADB Helper")
                .setContentText("Keeping Wireless Debugging active (port " + AdbSettingsManager.BRIDGE_PORT + ")")
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentIntent(pi)
                .setOngoing(true)
                .build();

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notif);
        }
    }

    private void registerNetworkWatcher() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    if (workerHandler == null) return;
                    workerHandler.postDelayed(() ->
                            AdbSettingsManager.ensureAdbEnabled(AdbKeepAliveService.this, false, "network-available"), 2500L);
                    workerHandler.postDelayed(() ->
                            AdbSettingsManager.ensureAdbEnabled(AdbKeepAliveService.this, false, "network-settle"), 9000L);
                }
            };
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Throwable t) {
            Log.w(TAG, "NetworkCallback registration warning: " + t.getMessage());
        }
    }

    private void registerSettingsObserver() {
        try {
            Uri uri = Settings.Global.getUriFor("adb_wifi_enabled");
            if (uri == null) return;
            adbWifiObserver = new ContentObserver(workerHandler) {
                @Override
                public void onChange(boolean selfChange) {
                    int val = AdbSettingsManager.getGlobalInt(AdbKeepAliveService.this, "adb_wifi_enabled", 0);
                    if (val == 0 && workerHandler != null) {
                        workerHandler.removeCallbacks(observerRestoreRunnable);
                        workerHandler.postDelayed(observerRestoreRunnable, 3000L);
                        workerHandler.postDelayed(observerRestoreRunnable, 12000L);
                    }
                }
            };
            getContentResolver().registerContentObserver(uri, false, adbWifiObserver);
        } catch (Throwable t) {
            Log.w(TAG, "ContentObserver registration warning: " + t.getMessage());
        }
    }
}
