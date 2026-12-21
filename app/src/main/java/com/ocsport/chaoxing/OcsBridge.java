package com.ocsport.chaoxing;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * JS bridge exposed to chaoxing WebView pages as window.OCSNative.
 * Provides read-only access to the bundled OCS userscript assets and a Java HTTP
 * relay for GM_xmlhttpRequest (avoids WebView CORS restrictions).
 */
public final class OcsBridge {
    private static final String TAG = "OcsLsposed";

    private final WebView webView;
    private final String apkPath;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private volatile String ocsScript;
    private volatile String polyfill;
    private volatile String meta;
    private volatile String compatScript;

    OcsBridge(WebView webView, String apkPath) {
        this.webView = webView;
        this.apkPath = apkPath;
    }

    private String readAsset(String name) {
        try (ZipFile zip = new ZipFile(apkPath)) {
            ZipEntry entry = zip.getEntry("assets/" + name);
            if (entry == null) {
                Log.w(TAG, "asset not found: " + name);
                return "";
            }
            try (InputStream in = zip.getInputStream(entry)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Throwable t) {
            Log.e(TAG, "failed to read asset " + name, t);
            return "";
        }
    }

    @JavascriptInterface
    public String getOcsScript() {
        if (ocsScript == null) {
            synchronized (this) {
                if (ocsScript == null) ocsScript = readAsset("ocs.user.js");
            }
        }
        return ocsScript;
    }

    @JavascriptInterface
    public String getPolyfill() {
        if (polyfill == null) {
            synchronized (this) {
                if (polyfill == null) polyfill = readAsset("ocs_polyfill.js");
            }
        }
        return polyfill;
    }

    @JavascriptInterface
    public String getMeta() {
        if (meta == null) {
            synchronized (this) {
                if (meta == null) meta = readAsset("ocs.meta.js");
            }
        }
        return meta;
    }

    /** Compatibility shim for the self-test / preview DOM that OCS cannot parse itself. */
    @JavascriptInterface
    public String getCompatScript() {
        if (compatScript == null) {
            synchronized (this) {
                if (compatScript == null) compatScript = readAsset("ocs_compat.js");
            }
        }
        return compatScript;
    }

    /** Diagnostic hook for the injected script; writes only the module's own log tag. */
    @JavascriptInterface
    public void logFromJs(final String message) {
        try {
            Log.i(TAG, "JS: " + (message == null ? "" : message));
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void notifyUser(final String title, final String text) {
        try {
            Context ctx = webView.getContext().getApplicationContext();
            mainHandler.post(() -> {
                try {
                    Toast.makeText(ctx, title + ": " + text, Toast.LENGTH_SHORT).show();
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "notifyUser failed", t);
        }
    }

    @JavascriptInterface
    public void request(final String id, final String method, final String url,
                        final String headersJson, final String data, final String timeoutStr) {
        try {
            executor.execute(() -> {
                int status = 0;
                String statusText = "";
                String responseText = "";
                String finalUrl = url;
                String error = null;
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    int timeout = 30000;
                    if (timeoutStr != null && !timeoutStr.isEmpty()) {
                        try {
                            timeout = Integer.parseInt(timeoutStr);
                        } catch (NumberFormatException ignored) {
                        }
                    }
                    conn.setConnectTimeout(Math.min(timeout, 60000));
                    conn.setReadTimeout(Math.max(timeout, 15000));
                    conn.setRequestMethod(method == null || method.isEmpty() ? "GET" : method.toUpperCase());
                    conn.setInstanceFollowRedirects(true);
                    if (headersJson != null && !headersJson.isEmpty()) {
                        try {
                            JSONObject headers = new JSONObject(headersJson);
                            Iterator<String> it = headers.keys();
                            while (it.hasNext()) {
                                String key = it.next();
                                conn.setRequestProperty(key, headers.optString(key));
                            }
                        } catch (Throwable ignored) {
                        }
                    }
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null && !cookie.isEmpty()) {
                        conn.setRequestProperty("Cookie", cookie);
                    }
                    if (data != null && !data.isEmpty()
                            && !"GET".equalsIgnoreCase(conn.getRequestMethod())
                            && !"HEAD".equalsIgnoreCase(conn.getRequestMethod())) {
                        conn.setDoOutput(true);
                        byte[] payload = data.getBytes(StandardCharsets.UTF_8);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(payload);
                        }
                    }
                    status = conn.getResponseCode();
                    statusText = conn.getResponseMessage() == null ? "" : conn.getResponseMessage();
                    InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    if (in != null) {
                        try (InputStream is = in) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = is.read(buf)) > 0) {
                                out.write(buf, 0, n);
                            }
                        }
                    }
                    responseText = new String(out.toByteArray(), StandardCharsets.UTF_8);
                } catch (Throwable t) {
                    error = String.valueOf(t);
                } finally {
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                        }
                    }
                }
                dispatchToJs(id, status, statusText, responseText, finalUrl, error);
            });
        } catch (Throwable t) {
            Log.e(TAG, "request bridge failed", t);
            dispatchToJs(id, 0, "", "", url, String.valueOf(t));
        }
    }

    private void dispatchToJs(String id, int status, String statusText, String responseText,
                              String finalUrl, String error) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("status", status);
            payload.put("statusText", statusText == null ? "" : statusText);
            payload.put("responseText", responseText == null ? "" : responseText);
            payload.put("finalUrl", finalUrl == null ? "" : finalUrl);
            if (error != null) payload.put("error", error);
            String encoded = JSONObject.quote(payload.toString());
            String encodedId = JSONObject.quote(id);
            final String js = "try{if(window.__OCS_LSP_GM_CB){window.__OCS_LSP_GM_CB("
                    + encodedId + ", JSON.parse(" + encoded + "));}}catch(e){}";
            mainHandler.post(() -> {
                try {
                    webView.evaluateJavascript(js, null);
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable t) {
            Log.e(TAG, "dispatchToJs failed", t);
        }
    }
}
