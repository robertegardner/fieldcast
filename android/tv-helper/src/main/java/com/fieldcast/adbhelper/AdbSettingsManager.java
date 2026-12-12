package com.fieldcast.adbhelper;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

import java.lang.reflect.Method;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;

/**
 * Manages Android Global settings to keep Wireless Debugging (adb_wifi_enabled)
 * permanently active across reboots, sleep cycles, and network reconnects.
 *
 * Requires WRITE_SECURE_SETTINGS granted once via ADB:
 *   adb shell pm grant com.fieldcast.adbhelper android.permission.WRITE_SECURE_SETTINGS
 */
public final class AdbSettingsManager {
    public static final String TAG = "FieldCastAdbHelper";
    public static final String APP_VERSION = "1.9.0";
    public static final int BRIDGE_PORT = 8765;
    public static final int WATCHDOG_JOB_ID = 8765;

    private static final String PREFS_NAME = "fieldcast_adb_helper_prefs";
    private static final String KEY_LAST_APPLIED_AT = "last_applied_at";
    private static final String KEY_APPLY_COUNT = "apply_count";
    private static final String KEY_LAST_REASON = "last_reason";
    private static final String KEY_LAST_ERROR = "last_error";

    private static final Object APPLY_LOCK = new Object();

    private AdbSettingsManager() {}

    public static final class ApplyResult {
        public final boolean ok;
        public final boolean needsPermission;
        public final boolean waitingForNetwork;
        public final boolean changed;
        public final String message;

        public ApplyResult(boolean ok, boolean needsPermission, boolean waitingForNetwork, boolean changed, String message) {
            this.ok = ok;
            this.needsPermission = needsPermission;
            this.waitingForNetwork = waitingForNetwork;
            this.changed = changed;
            this.message = message;
        }
    }

    public static boolean hasWriteSecureSettings(Context context) {
        try {
            return context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS)
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    public static boolean isNetworkConnected(Context context) {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return false;
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    || caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Throwable t) {
            return false;
        }
    }

    public static int getGlobalInt(Context context, String key, int defaultValue) {
        try {
            return Settings.Global.getInt(context.getContentResolver(), key, defaultValue);
        } catch (Throwable t) {
            return defaultValue;
        }
    }

    public static int readPortProperty(String propName) {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            Method get = sp.getMethod("get", String.class, String.class);
            String raw = (String) get.invoke(null, propName, "");
            if (raw != null && !raw.trim().isEmpty()) {
                int port = Integer.parseInt(raw.trim());
                if (port > 0 && port <= 65535) {
                    return port;
                }
            }
        } catch (Throwable ignored) {
            // SELinux may restrict reading some service.* properties on newer builds; safe to ignore.
        }
        return 0;
    }

    public static String getLanIpv4Address() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces == null) return "";
            while (ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (iface == null || iface.isLoopback() || !iface.isUp()) continue;
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String host = addr.getHostAddress();
                        if (host != null && !host.startsWith("169.254.")) {
                            return host;
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "";
    }

    public static ApplyResult ensureAdbEnabled(Context context, boolean forceToggle, String reason) {
        synchronized (APPLY_LOCK) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            if (!hasWriteSecureSettings(context)) {
                String msg = "Missing WRITE_SECURE_SETTINGS permission (run 1-click Install Helper in FieldCast).";
                prefs.edit().putString(KEY_LAST_ERROR, msg).apply();
                Log.w(TAG, msg);
                return new ApplyResult(false, true, false, false, msg);
            }

            ContentResolver cr = context.getContentResolver();
            boolean changed = false;
            try {
                // Keep ADB debugging enabled and disable the 7-day key authorization expiry timer
                if (getGlobalInt(context, Settings.Global.ADB_ENABLED, 0) != 1) {
                    Settings.Global.putInt(cr, Settings.Global.ADB_ENABLED, 1);
                    changed = true;
                }
                if (getGlobalInt(context, "adb_allowed_connection_time", -1) != 0) {
                    Settings.Global.putInt(cr, "adb_allowed_connection_time", 0);
                    changed = true;
                }

                boolean online = isNetworkConnected(context);
                if (!online && !forceToggle) {
                    String msg = "Waiting for Wi-Fi/Ethernet before enabling Wireless Debugging.";
                    prefs.edit().putString(KEY_LAST_REASON, reason + " (waiting-net)").apply();
                    Log.i(TAG, msg);
                    return new ApplyResult(true, false, true, changed, msg);
                }

                int currentWifiAdb = getGlobalInt(context, "adb_wifi_enabled", 0);
                if (forceToggle) {
                    if (currentWifiAdb == 1) {
                        Settings.Global.putInt(cr, "adb_wifi_enabled", 0);
                        try {
                            Thread.sleep(650);
                        } catch (InterruptedException ignored) {
                            Thread.currentThread().interrupt();
                        }
                    }
                    Settings.Global.putInt(cr, "adb_wifi_enabled", 1);
                    changed = true;
                } else if (currentWifiAdb != 1) {
                    Settings.Global.putInt(cr, "adb_wifi_enabled", 1);
                    changed = true;
                }

                if (changed || forceToggle) {
                    long now = System.currentTimeMillis();
                    int count = prefs.getInt(KEY_APPLY_COUNT, 0) + 1;
                    prefs.edit()
                            .putLong(KEY_LAST_APPLIED_AT, now)
                            .putInt(KEY_APPLY_COUNT, count)
                            .putString(KEY_LAST_REASON, reason)
                            .putString(KEY_LAST_ERROR, "")
                            .apply();
                    Log.i(TAG, "Applied adb_wifi_enabled=1 (" + reason + ", forceToggle=" + forceToggle + ", count=" + count + ")");
                } else {
                    prefs.edit().putString(KEY_LAST_ERROR, "").apply();
                }

                return new ApplyResult(true, false, false, changed,
                        changed ? "Wireless Debugging enabled (" + reason + ")." : "Wireless Debugging already active.");
            } catch (SecurityException se) {
                String msg = "SecurityException writing secure settings: " + se.getMessage();
                prefs.edit().putString(KEY_LAST_ERROR, msg).apply();
                Log.e(TAG, msg, se);
                return new ApplyResult(false, true, false, false, msg);
            } catch (Throwable t) {
                String msg = "Failed updating ADB settings: " + t.getMessage();
                prefs.edit().putString(KEY_LAST_ERROR, msg).apply();
                Log.e(TAG, msg, t);
                return new ApplyResult(false, false, false, false, msg);
            }
        }
    }

    public static void scheduleWatchdogJob(Context context) {
        try {
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            ComponentName component = new ComponentName(context, AdbWatchdogJobService.class);
            JobInfo job = new JobInfo.Builder(WATCHDOG_JOB_ID, component)
                    .setPeriodic(15L * 60L * 1000L)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .build();
            scheduler.schedule(job);
        } catch (Throwable t) {
            Log.w(TAG, "Could not schedule watchdog job: " + t.getMessage());
        }
    }

    public static JSONObject buildStatusObject(Context context) {
        JSONObject obj = new JSONObject();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean hasPerm = hasWriteSecureSettings(context);
        int adbEnabled = getGlobalInt(context, Settings.Global.ADB_ENABLED, 0);
        int adbWifiEnabled = getGlobalInt(context, "adb_wifi_enabled", 0);
        int adbAllowedTime = getGlobalInt(context, "adb_allowed_connection_time", -1);
        int tlsPort = readPortProperty("service.adb.tls.port");
        int tcpPort = readPortProperty("service.adb.tcp.port");
        long startedAt = AdbKeepAliveService.getStartedAtMs();
        long uptimeSec = (AdbKeepAliveService.isRunning() && startedAt > 0)
                ? Math.max(0L, (System.currentTimeMillis() - startedAt) / 1000L)
                : 0L;

        try {
            obj.put("ok", true);
            obj.put("app", context.getPackageName());
            obj.put("version", APP_VERSION);
            obj.put("hasWriteSecureSettings", hasPerm);
            obj.put("networkConnected", isNetworkConnected(context));
            obj.put("adbEnabled", adbEnabled);
            obj.put("adbWifiEnabled", adbWifiEnabled);
            obj.put("adbAllowedConnectionTime", adbAllowedTime);
            obj.put("adbTlsPort", tlsPort);
            obj.put("adbTcpPort", tcpPort);
            obj.put("helperPort", BRIDGE_PORT);
            obj.put("lanIp", getLanIpv4Address());
            obj.put("serviceRunning", AdbKeepAliveService.isRunning());
            obj.put("uptimeSec", uptimeSec);
            obj.put("lastAppliedAt", prefs.getLong(KEY_LAST_APPLIED_AT, 0L));
            obj.put("applyCount", prefs.getInt(KEY_APPLY_COUNT, 0));
            obj.put("lastReason", prefs.getString(KEY_LAST_REASON, ""));
            obj.put("lastError", prefs.getString(KEY_LAST_ERROR, ""));
            obj.put("model", Build.MODEL != null ? Build.MODEL : "Android TV");
            obj.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
            obj.put("sdkInt", Build.VERSION.SDK_INT);
        } catch (Throwable ignored) {}
        return obj;
    }
}
