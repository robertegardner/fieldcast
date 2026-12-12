package com.fieldcast.adbhelper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Fires automatically on Google TV Streamer boot (and app update) to re-enable
 * Wireless Debugging and start AdbKeepAliveService.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : "unknown";
        Log.i(AdbSettingsManager.TAG, "BootReceiver triggered: " + action);
        Context appCtx = context.getApplicationContext();

        AdbSettingsManager.scheduleWatchdogJob(appCtx);
        AdbSettingsManager.ensureAdbEnabled(appCtx, false, "boot:" + action);
        AdbKeepAliveService.startServiceSafe(appCtx, "boot:" + action);
    }
}
