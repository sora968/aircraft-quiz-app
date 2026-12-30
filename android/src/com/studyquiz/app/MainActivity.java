package com.studyquiz.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_INDEX_URL = "https://" + APP_HOST + "/assets/www/index.html";
    private static final String LEGACY_EXPORT_URL = "file:///android_asset/www/index.html?legacyExport=1";
    private static final String[] HOT_UPDATE_MANIFEST_URLS = {
            "https://raw.githubusercontent.com/sora968/aircraft-quiz-app/main/hot-update.json",
            "https://sora968.github.io/aircraft-quiz-app/hot-update.json"
    };
    private static final String PREFS_NAME = "sora_hot_update";
    private static final String PREF_MIGRATED = "storage_migrated_to_https";
    private static final String PREF_LEGACY_DATA = "pending_legacy_storage";
    private static final String PREF_HOT_VERSION = "hot_version";
    private static final String PREF_LAST_APK = "last_apk_version";
    private static final Object HOT_LOCK = new Object();

    private WebView webView;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> filePathCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private long lastBackTime = 0L;
    private boolean currentAppLoaded = false;
    private boolean hotUpdateChecked = false;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prepareHotUpdateState();

        webView = new WebView(this);
        webView.setFitsSystemWindows(true);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("file".equalsIgnoreCase(scheme) ||
                        ("https".equalsIgnoreCase(scheme) && APP_HOST.equalsIgnoreCase(uri.getHost()))) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException ignored) {
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || !"https".equalsIgnoreCase(uri.getScheme()) ||
                        !APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return null;
                }
                String path = uri.getPath();
                if (path == null || !path.startsWith("/assets/www/")) {
                    return null;
                }
                return serveLocalAsset(path.substring("/assets/www/".length()));
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] mimeTypes = {"application/json", "text/plain", "application/octet-stream"};
                intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes);

                try {
                    startActivityForResult(Intent.createChooser(intent, "选择题库 JSON 文件"), FILE_CHOOSER_REQUEST_CODE);
                } catch (ActivityNotFoundException e) {
                    MainActivity.this.filePathCallback = null;
                    Toast.makeText(MainActivity.this, "未找到文件管理器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("确认操作")
                        .setMessage(message)
                        .setPositiveButton("确定", (dialog, which) -> result.confirm())
                        .setNegativeButton("取消", (dialog, which) -> result.cancel())
                        .setOnCancelListener(dialog -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("提示")
                        .setMessage(message)
                        .setPositiveButton("确定", (dialog, which) -> result.confirm())
                        .setOnCancelListener(dialog -> result.confirm())
                        .show();
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                return true;
            }
        });

        if (savedInstanceState == null) {
            if (prefs.getBoolean(PREF_MIGRATED, false)) {
                loadCurrentApp();
            } else {
                webView.loadUrl(LEGACY_EXPORT_URL);
                mainHandler.postDelayed(() -> {
                    if (!currentAppLoaded) {
                        prefs.edit().putBoolean(PREF_MIGRATED, true).apply();
                        loadCurrentApp();
                    }
                }, 3000);
            }
        }
    }

    private void prepareHotUpdateState() {
        String apkVersion = "";
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            apkVersion = info.versionName == null ? "" : info.versionName;
        } catch (Exception ignored) {
        }

        SharedPreferences.Editor editor = prefs.edit();
        if (!apkVersion.equals(prefs.getString(PREF_LAST_APK, ""))) {
            deleteRecursive(getHotRoot());
            editor.putString(PREF_LAST_APK, apkVersion).remove(PREF_HOT_VERSION);
        }
        editor.apply();
    }

    private File getHotRoot() {
        return new File(getFilesDir(), "hot_www");
    }

    private void loadCurrentApp() {
        if (currentAppLoaded) return;
        currentAppLoaded = true;
        webView.loadUrl(APP_INDEX_URL);
        checkForHotUpdate();
    }

    private WebResourceResponse serveLocalAsset(String relativePath) {
        if (!isSafeRelativePath(relativePath)) {
            return textResponse(400, "Bad Request", "Invalid asset path");
        }

        InputStream input = null;
        synchronized (HOT_LOCK) {
            File hotFile = new File(getHotRoot(), relativePath);
            if (hotFile.isFile()) {
                try {
                    input = new FileInputStream(hotFile);
                } catch (Exception ignored) {
                }
            }
            if (input == null) {
                try {
                    input = getAssets().open("www/" + relativePath);
                } catch (Exception ignored) {
                }
            }
        }
        if (input == null) {
            return textResponse(404, "Not Found", "Asset not found");
        }

        String mime = mimeTypeFor(relativePath);
        String encoding = isTextMime(mime) ? "UTF-8" : null;
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(mime, encoding, 200, "OK", headers, input);
    }

    private WebResourceResponse textResponse(int status, String reason, String message) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                status,
                reason,
                headers,
                new ByteArrayInputStream(message.getBytes(StandardCharsets.UTF_8))
        );
    }

    private static String mimeTypeFor(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/") ||
                "application/javascript".equals(mime) ||
                "application/json".equals(mime) ||
                "image/svg+xml".equals(mime);
    }

    private void checkForHotUpdate() {
        if (hotUpdateChecked) return;
        hotUpdateChecked = true;
        new Thread(() -> {
            try {
                JSONObject manifest = null;
                String manifestBase = null;
                for (String baseUrl : HOT_UPDATE_MANIFEST_URLS) {
                    try {
                        String urlWithBust = baseUrl + "?t=" + System.currentTimeMillis();
                        manifest = new JSONObject(downloadText(urlWithBust));
                        manifestBase = baseUrl;
                        break;
                    } catch (Exception ignored) {
                    }
                }
                if (manifest == null || manifestBase == null) return;

                String version = manifest.optString("version", "").trim();
                JSONArray files = manifest.optJSONArray("files");
                if (version.isEmpty() || files == null || files.length() == 0) return;

                File hotRoot = getHotRoot();
                String currentVersion = prefs.getString(PREF_HOT_VERSION, "");
                if (version.equals(currentVersion) && new File(hotRoot, "index.html").isFile()) {
                    return;
                }

                File staging = new File(getFilesDir(), "hot_www_tmp");
                deleteRecursive(staging);
                if (!staging.mkdirs()) return;

                URL manifestUrl = new URL(manifestBase);
                boolean hasIndex = false;
                try {
                    for (int i = 0; i < files.length(); i++) {
                        String relative = files.optString(i, "").trim();
                        if (!isSafeRelativePath(relative)) {
                            throw new IOException("Unsafe update path: " + relative);
                        }
                        if ("index.html".equals(relative)) hasIndex = true;
                        URL fileUrl = new URL(manifestUrl, relative + "?v=" + Uri.encode(version));
                        if (!"https".equalsIgnoreCase(fileUrl.getProtocol())) {
                            throw new IOException("Hot update must use HTTPS");
                        }
                        File target = new File(staging, relative);
                        File parent = target.getParentFile();
                        if (parent != null && !parent.exists() && !parent.mkdirs()) {
                            throw new IOException("Cannot create update directory");
                        }
                        downloadFile(fileUrl, target);
                    }
                    if (!hasIndex || !new File(staging, "index.html").isFile()) {
                        throw new IOException("Update manifest is missing index.html");
                    }
                } catch (Exception e) {
                    deleteRecursive(staging);
                    return;
                }

                synchronized (HOT_LOCK) {
                    deleteRecursive(hotRoot);
                    if (!staging.renameTo(hotRoot)) {
                        deleteRecursive(staging);
                        return;
                    }
                }
                prefs.edit().putString(PREF_HOT_VERSION, version).apply();
                final String versionLabel = version;
                mainHandler.post(() -> {
                    if (!isFinishing()) {
                        Toast.makeText(
                                MainActivity.this,
                                "热更新 " + versionLabel + " 已下载，下次启动生效",
                                Toast.LENGTH_LONG
                        ).show();
                    }
                });
            } catch (Exception ignored) {
            }
        }, "sora-hot-update").start();
    }

    private static String downloadText(String urlString) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(urlString).openConnection();
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(8000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("Cache-Control", "no-cache");
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status != 200) {
                throw new IOException("HTTP " + status);
            }
            try (InputStream input = connection.getInputStream()) {
                return readText(input);
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readText(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void downloadFile(URL url, File destination) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(20000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("Cache-Control", "no-cache");
            int status = connection.getResponseCode();
            if (status != 200) {
                throw new IOException("HTTP " + status + " for " + url);
            }
            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(destination)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                }
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static boolean isSafeRelativePath(String relative) {
        if (relative == null || relative.isEmpty() ||
                relative.startsWith("/") || relative.startsWith("\\") ||
                relative.contains("\\") || relative.contains(":")) {
            return false;
        }
        String[] parts = relative.split("/");
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                return false;
            }
        }
        return true;
    }

    private static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        file.delete();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                Uri dataUri = data.getData();
                if (dataUri != null) {
                    results = new Uri[]{dataUri};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        webView.evaluateJavascript(
                "(function(){var lb=document.getElementById('lightbox');if(lb&&lb.classList.contains('open')){lb.classList.remove('open');return 'closed';}var home=document.getElementById('view-home');if(home&&!home.classList.contains('active')){var b=document.querySelector('.nav-btn[data-tab=\"home\"]');if(b){b.click();return 'home';}}return 'exit';})()",
                value -> {
                    if (value != null && (value.contains("closed") || value.contains("home"))) {
                        return;
                    }
                    long now = System.currentTimeMillis();
                    if (now - lastBackTime < 1800) {
                        finish();
                    } else {
                        lastBackTime = now;
                        Toast.makeText(MainActivity.this, "再按一次返回退出", Toast.LENGTH_SHORT).show();
                    }
                }
        );
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void saveLegacyStorage(final String json) {
            prefs.edit()
                    .putString(PREF_LEGACY_DATA, json == null ? "{}" : json)
                    .putBoolean(PREF_MIGRATED, true)
                    .apply();
            mainHandler.post(() -> loadCurrentApp());
        }

        @JavascriptInterface
        public String consumeLegacyStorage() {
            String data = prefs.getString(PREF_LEGACY_DATA, null);
            if (data != null) {
                prefs.edit().remove(PREF_LEGACY_DATA).apply();
            }
            return data;
        }

        @JavascriptInterface
        public String getClipboardText() {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null || !cm.hasPrimaryClip()) return "";
                ClipData clip = cm.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return "";
                CharSequence cs = clip.getItemAt(0).coerceToText(MainActivity.this);
                return cs == null ? "" : cs.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void shareText(final String filename, final String content) {
            mainHandler.post(() -> {
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_SUBJECT, filename);
                share.putExtra(Intent.EXTRA_TEXT, content);
                try {
                    startActivity(Intent.createChooser(share, "导出 / 分享题库：" + filename));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "未找到可用的分享应用", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void postJson(final String callbackId, final String urlStr, final String authHeader, final String bodyJson, final int timeoutMs) {
            new Thread(() -> {
                int status = 0;
                String respText = "";
                String errorMsg = "";
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlStr);
                    String protocol = url.getProtocol();
                    if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
                        throw new IllegalArgumentException("仅支持 http/https 接口地址");
                    }
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(Math.max(5000, Math.min(timeoutMs, 90000)));
                    conn.setReadTimeout(Math.max(5000, Math.min(timeoutMs, 90000)));
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                    if (authHeader != null && !authHeader.isEmpty()) {
                        conn.setRequestProperty("Authorization", authHeader);
                    }
                    byte[] payload = bodyJson.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                        os.flush();
                    }
                    status = conn.getResponseCode();
                    InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    if (is != null) {
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            baos.write(buf, 0, n);
                        }
                        respText = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                        is.close();
                    }
                } catch (Exception e) {
                    errorMsg = e.getClass().getSimpleName() + ": " + (e.getMessage() == null ? "网络异常" : e.getMessage());
                } finally {
                    if (conn != null) conn.disconnect();
                }

                final String cbJson = JSONObject.quote(callbackId);
                final int finalStatus = status;
                final String bodyQuoted = JSONObject.quote(respText);
                final String errQuoted = JSONObject.quote(errorMsg);
                mainHandler.post(() -> {
                    String js = "window.__nativeHttpCallback && window.__nativeHttpCallback("
                            + cbJson + "," + finalStatus + "," + bodyQuoted + "," + errQuoted + ");";
                    webView.evaluateJavascript(js, null);
                });
            }).start();
        }
    }
}
