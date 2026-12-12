package com.fieldcast.adbhelper;

import android.app.job.JobParameters;
import android.app.job.JobService;

import java.util.concurrent.Executors;

/**
 * System-persisted periodic JobService safety net (survives reboots even if the foreground
 * service was delayed or killed by memory pressure).
 */
public class AdbWatchdogJobService extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                AdbSettingsManager.ensureAdbEnabled(getApplicationContext(), false, "job-watchdog");
                if (!AdbKeepAliveService.isRunning()) {
                    AdbKeepAliveService.startServiceSafe(getApplicationContext(), "job-restart");
                }
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
