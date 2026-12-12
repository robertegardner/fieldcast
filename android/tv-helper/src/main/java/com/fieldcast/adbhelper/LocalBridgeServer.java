package com.fieldcast.adbhelper;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Tiny LAN HTTP bridge on fixed port 8765 so the FieldCast server can:
 *  - GET  /status     -> verify helper health, WRITE_SECURE_SETTINGS, adb_wifi_enabled, and live ADB port
 *  - POST /enable-adb -> immediately re-enable (or force-toggle via ?toggle=1) Wireless Debugging on demand
 *  - GET  /ping       -> lightweight liveness check
 */
public final class LocalBridgeServer {
    private static final String TAG = AdbSettingsManager.TAG;

    private final Context appContext;
    private final int port;
    private volatile boolean running = false;
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private ExecutorService workers;

    public LocalBridgeServer(Context context, int port) {
        this.appContext = context.getApplicationContext();
        this.port = port;
    }

    public synchronized void start() {
        if (running) return;
        running = true;
        workers = Executors.newFixedThreadPool(4);
        acceptThread = new Thread(this::acceptLoop, "FieldCastBridge-" + port);
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public synchronized void stop() {
        running = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {}
            serverSocket = null;
        }
        if (workers != null) {
            workers.shutdownNow();
            workers = null;
        }
    }

    private void acceptLoop() {
        try {
            ServerSocket ss = new ServerSocket();
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress("0.0.0.0", port), 16);
            serverSocket = ss;
            Log.i(TAG, "LocalBridgeServer listening on 0.0.0.0:" + port);

            while (running && !ss.isClosed()) {
                try {
                    final Socket client = ss.accept();
                    ExecutorService pool = workers;
                    if (pool != null && !pool.isShutdown()) {
                        pool.execute(() -> handleClient(client));
                    } else {
                        client.close();
                    }
                } catch (IOException e) {
                    if (running) {
                        Log.w(TAG, "Bridge accept warning: " + e.getMessage());
                    }
                }
            }
        } catch (Throwable t) {
            Log.e(TAG, "LocalBridgeServer failed to bind port " + port + ": " + t.getMessage(), t);
        } finally {
            running = false;
        }
    }

    private void handleClient(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(3000);
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.trim().isEmpty()) return;

            // Drain headers cleanly
            String line;
            int headerCount = 0;
            while ((line = reader.readLine()) != null && !line.isEmpty() && headerCount < 40) {
                headerCount++;
            }

            String[] parts = requestLine.trim().split("\\s+");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.US) : "GET";
            String rawTarget = parts.length > 1 ? parts[1] : "/";
            String path = rawTarget;
            String query = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                path = rawTarget.substring(0, qIdx);
                query = rawTarget.substring(qIdx + 1);
            }

            if ("OPTIONS".equals(method)) {
                writeJson(sock.getOutputStream(), 204, "No Content", "");
                return;
            }

            if ("/ping".equals(path)) {
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("app", appContext.getPackageName());
                res.put("version", AdbSettingsManager.APP_VERSION);
                writeJson(sock.getOutputStream(), 200, "OK", res.toString());
                return;
            }

            if ("/".equals(path) || "/status".equals(path)) {
                JSONObject status = AdbSettingsManager.buildStatusObject(appContext);
                writeJson(sock.getOutputStream(), 200, "OK", status.toString());
                return;
            }

            if ("/enable-adb".equals(path)) {
                boolean forceToggle = query.contains("toggle=1") || query.contains("toggle=true");
                AdbSettingsManager.ApplyResult apply =
                        AdbSettingsManager.ensureAdbEnabled(appContext, forceToggle, "http-bridge");
                if (apply.ok && (apply.changed || forceToggle)) {
                    try {
                        Thread.sleep(700);
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                }
                JSONObject status = AdbSettingsManager.buildStatusObject(appContext);
                status.put("ok", apply.ok);
                status.put("needsPermission", apply.needsPermission);
                status.put("waitingForNetwork", apply.waitingForNetwork);
                status.put("changed", apply.changed);
                status.put("message", apply.message);
                writeJson(sock.getOutputStream(), apply.ok ? 200 : 403, apply.ok ? "OK" : "Forbidden", status.toString());
                return;
            }

            JSONObject notFound = new JSONObject();
            notFound.put("ok", false);
            notFound.put("error", "Not found: " + path);
            writeJson(sock.getOutputStream(), 404, "Not Found", notFound.toString());
        } catch (Throwable ignored) {
            // Client closed or timed out
        }
    }

    private void writeJson(OutputStream out, int code, String statusText, String body) throws IOException {
        byte[] payload = body.getBytes(StandardCharsets.UTF_8);
        String header = "HTTP/1.1 " + code + " " + statusText + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + payload.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        if (payload.length > 0) {
            out.write(payload);
        }
        out.flush();
    }
}
