package app.yozora;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Rational;
import java.util.Collections;
import java.util.Collections;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String VERSION = "1.3.0";
    private WebView web;
    private volatile LocalServer server;
    private volatile TorrentEngine torrents;
    private FrameLayout splash, failure;
    private TextView failureText;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private boolean playing, ready, splashHidden;
    private long lastBack;
    private String pendingExport;
    private static final int REQ_EXPORT = 9001, REQ_IMPORT = 9002;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        BootStatus.attach(getApplicationContext());
        BootStatus.mark("onCreate");
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 21) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#050508"));

        web = new WebView(this);
        BootStatus.mark("webview-created");
        web.setBackgroundColor(Color.parseColor("#050508"));
        web.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
        root.addView(web);

        splash = new FrameLayout(this);
        splash.setBackgroundColor(Color.parseColor("#050508"));
        splash.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
        ImageView logo = new ImageView(this);
        try {
            logo.setImageResource(getResources().getIdentifier("ic_launcher", "mipmap", getPackageName()));
        } catch (Exception ignored) {}
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(96), dp(96));
        lp.gravity = android.view.Gravity.CENTER;
        logo.setLayoutParams(lp);
        splash.addView(logo);
        TextView name = new TextView(this);
        name.setText("YOZORA");
        name.setTextColor(Color.parseColor("#E9E6F5"));
        name.setTextSize(15);
        name.setLetterSpacing(0.42f);
        FrameLayout.LayoutParams np = new FrameLayout.LayoutParams(-2, -2);
        np.gravity = android.view.Gravity.CENTER;
        np.topMargin = dp(150);
        name.setLayoutParams(np);
        splash.addView(name);
        root.addView(splash);

        failure = new FrameLayout(this);
        failure.setBackgroundColor(Color.parseColor("#07070c"));
        failure.setVisibility(View.GONE);
        failure.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        box.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
        TextView title = new TextView(this);
        title.setText("YOZORA");
        title.setTextColor(Color.parseColor("#FF4D7D"));
        title.setTextSize(22);
        title.setLetterSpacing(0.3f);
        title.setGravity(android.view.Gravity.CENTER);
        box.addView(title);
        failureText = new TextView(this);
        failureText.setTextColor(Color.parseColor("#9B95AE"));
        failureText.setTextSize(15);
        failureText.setGravity(android.view.Gravity.CENTER);
        LinearLayout.LayoutParams ft = new LinearLayout.LayoutParams(-1, -2);
        ft.topMargin = dp(18);
        failureText.setLayoutParams(ft);
        box.addView(failureText);
        Button retry = new Button(this);
        retry.setText("Restart");
        retry.setOnClickListener(v -> restartApp());
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-2, -2);
        rp.topMargin = dp(24);
        rp.gravity = android.view.Gravity.CENTER;
        retry.setLayoutParams(rp);
        box.addView(retry);
        failure.addView(box);
        root.addView(failure);

        setContentView(root);
        BootStatus.mark("splash-added");

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadsImagesAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " Yozora/1.0");
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);

        web.addJavascriptInterface(new Bridge(), "Android");
        BootStatus.mark("bridge-added");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Sub-frames (the YouTube embed) must load inside the WebView.
                if (request != null && !request.isForMainFrame()) return false;
                Uri u = request.getUrl();
                String host = u.getHost() == null ? "" : u.getHost();
                if (host.equals("127.0.0.1") || host.equals("localhost")) return false;
                if ("file".equals(u.getScheme())) return true;
                openExternal(u.toString());
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                BootStatus.mark("page-finished:" + url);
                if (ready) return;
                ready = true;
                hideSplash();
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                android.util.Log.e("Yozora", "WebView error " + errorCode + " " + description + " @ " + failingUrl);
                BootStatus.mark("web-error:" + errorCode + ":" + description);
                showBootFailure(description);
            }
        });

        BootStatus.mark("client-set");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreenView != null) { callback.onCustomViewHidden(); return; }
                fullscreenView = view;
                fullscreenCallback = callback;
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.addView(view, new FrameLayout.LayoutParams(-1, -1));
                hideSystemUi();
            }

            @Override
            public void onHideCustomView() {
                if (fullscreenView == null) return;
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.removeView(fullscreenView);
                fullscreenView = null;
                showSystemUi();
                if (fullscreenCallback != null) fullscreenCallback.onCustomViewHidden();
                fullscreenCallback = null;
            }
        });

        // Never let a stalled WebView leave the boot splash up forever.
        ui.postDelayed(() -> { if (!ready) showBootFailure("The interface did not finish loading."); }, 9000);
        ui.postDelayed(this::hideSplash, 4000);

        BootStatus.mark("before-server");
        io.execute(() -> {
            try {
                torrents = TorrentEngine.get(this);
                server = new LocalServer(this, getFilesDir(), line -> {
                    android.util.Log.i("YozoraServer", line);
                    BootStatus.mark("server: " + line);
                }, torrents);
                int port = server.start();
                BootStatus.mark("server-started:" + port);
                ui.post(() -> {
                    if (failure != null && failure.getVisibility() == View.VISIBLE) return;
                    web.loadUrl("http://127.0.0.1:" + port + "/index.html");
                    BootStatus.mark("loadurl");
                });
            } catch (Throwable e) {
                android.util.Log.e("Yozora", "local server failed", e);
                BootStatus.mark("server-failed:" + e);
                showBootFailure("Local server failed: " + e.getMessage());
            }
        });

        // Snapshot the rendered DOM once. This is the fastest way to tell a
        // real hang from an in-page splash that simply forgot to hide.
        ui.postDelayed(() -> {
            if (web == null) return;
            try {
                web.evaluateJavascript(
                        "(function(){var b=document.getElementById('boot');"
                                + "var v=document.getElementById('view');"
                                + "var a=document.getElementById('app');"
                                + "return JSON.stringify({href:location.href,boot:b?b.className:'none',"
                                + "style:b?b.getAttribute('style'):'',view:v?v.innerHTML.length:0,"
                                + "app:a?a.className:'none'});})()",
                        value -> BootStatus.mark("dom:" + value));
            } catch (Throwable e) {
                BootStatus.mark("dom-error:" + e);
            }
        }, 2500);

        if (Build.VERSION.SDK_INT >= 33) {
            try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 42); } catch (Exception ignored) {}
        }
    }

    private int dp(int v) { return Math.round(getResources().getDisplayMetrics().density * v); }

    private void hideSplash() {
        ui.post(() -> {
            BootStatus.mark("hide-splash");
            if (splashHidden || splash == null) return;
            splashHidden = true;
            splash.setVisibility(View.GONE);
        });
    }

    /** Last-resort native screen when WebView or the local server never comes up. */
    private void showBootFailure(String reason) {
        ui.post(() -> {
            BootStatus.mark("boot-failure:" + reason);
            if (ready) return;
            ready = true;
            if (splash != null) splash.setVisibility(View.GONE);
            splashHidden = true;
            String msg = (reason == null || reason.isEmpty()) ? "Unknown error" : reason;
            failureText.setText("Yozora " + VERSION + " could not start its interface.\n" + msg);
            failure.setVisibility(View.VISIBLE);
        });
    }

    private void restartApp() {
        ui.post(() -> {
            Intent i = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (i != null) {
                i.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            }
            finish();
        });
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void showSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    private void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            toast("No app can open that link");
        }
    }

    private void toast(String msg) {
        ui.post(() -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    public class Bridge {
        @JavascriptInterface
        public String info() {
            JSONObject o = new JSONObject();
            try {
                o.put("port", server == null ? 0 : server.getPort());
                o.put("version", VERSION);
                o.put("package", getPackageName());
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("model", Build.MODEL);
                o.put("brand", Build.BRAND);
            } catch (Exception ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public void pageReady() {
            BootStatus.mark("page-ready");
            ready = true;
            hideSplash();
        }

        @JavascriptInterface
        public void mark(String stage) {
            BootStatus.mark("js:" + stage);
        }

        @JavascriptInterface
        public void toast(String msg) { MainActivity.this.toast(msg); }

        @JavascriptInterface
        public void share(String title, String text) {
            ui.post(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_SEND);
                    i.setType("text/plain");
                    i.putExtra(Intent.EXTRA_SUBJECT, title);
                    i.putExtra(Intent.EXTRA_TEXT, text);
                    startActivity(Intent.createChooser(i, "Share"));
                } catch (Exception e) { toast("Share failed"); }
            });
        }

        @JavascriptInterface
        public void openExternalLink(String url) { ui.post(() -> openExternal(url)); }

        @JavascriptInterface
        public void copy(String text) {
            ui.post(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("Yozora", text));
                    toast("Copied");
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null) v.vibrate(Math.max(8, Math.min(ms, 120)));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void setKeepAwake(boolean on) {
            ui.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void setPlaying(boolean value) { playing = value; }

        @JavascriptInterface
        public void enterPip() {
            if (Build.VERSION.SDK_INT < 26) return;
            ui.post(() -> {
                try {
                    PictureInPictureParams.Builder b = new PictureInPictureParams.Builder();
                    b.setAspectRatio(new Rational(16, 9));
                    enterPictureInPictureMode(b.build());
                } catch (Exception e) {
                    toast("Picture-in-picture unavailable");
                }
            });
        }

        @JavascriptInterface
        public void orientation(String mode) {
            ui.post(() -> {
                if ("landscape".equals(mode)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                else if ("portrait".equals(mode)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                else setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            });
        }

        @JavascriptInterface
        public void setFullscreen(boolean on) {
            ui.post(() -> { if (on) hideSystemUi(); else showSystemUi(); });
        }

        @JavascriptInterface
        public String downloads() {
            JSONObject o = new JSONObject();
            try {
                Downloader d = Downloader.get(MainActivity.this);
                JSONArray items = d.listJson();
                TorrentEngine te = torrents != null ? torrents : TorrentEngine.get(MainActivity.this);
                JSONArray torrentItems = te.list();
                for (int i = 0; i < torrentItems.length(); i++) items.put(torrentItems.opt(i));
                JSONObject agg = d.aggregate();
                JSONObject tAgg = te.aggregate();
                agg.put("active", agg.optInt("active", 0) + tAgg.optInt("active", 0));
                agg.put("total", agg.optLong("total", 0) + tAgg.optLong("total", 0));
                agg.put("done", agg.optLong("done", 0) + tAgg.optLong("done", 0));
                o.put("items", items);
                o.put("agg", agg);
                o.put("storage", new JSONObject(d.storageJson()));
            } catch (Exception ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public String download(String json) {
            try {
                Downloader d = Downloader.get(MainActivity.this);
                return d.start(new JSONObject(json));
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void pauseDownload(String id) {
            if (isTorrentId(id)) torrent().pause(id);
            else Downloader.get(MainActivity.this).pause(id);
        }

        @JavascriptInterface
        public void resumeDownload(String id) {
            if (isTorrentId(id)) torrent().resume(id);
            else Downloader.get(MainActivity.this).resume(id);
        }

        @JavascriptInterface
        public void cancelDownload(String id) {
            if (isTorrentId(id)) torrent().remove(id, true);
            else Downloader.get(MainActivity.this).cancel(id);
        }

        @JavascriptInterface
        public void removeDownload(String id, boolean deleteFile) {
            if (isTorrentId(id)) torrent().remove(id, deleteFile);
            else Downloader.get(MainActivity.this).remove(id, deleteFile);
        }

        @JavascriptInterface
        public String playUrl(String rel) {
            try {
                return "http://127.0.0.1:" + server.getPort() + "/dl/" + Downloader.encodePath(rel);
            } catch (Exception e) { return ""; }
        }

        private boolean isTorrentId(String id) { return id != null && id.startsWith("t") && id.length() > 1 && Character.isDigit(id.charAt(1)); }

        private TorrentEngine torrent() {
            if (torrents == null) torrents = TorrentEngine.get(MainActivity.this);
            return torrents;
        }

        @JavascriptInterface
        public String torrentAdd(String json) {
            try { return torrent().add(new JSONObject(json)); }
            catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public String torrentUrl(String id, int index) {
            try {
                return "http://127.0.0.1:" + server.getPort() + "/api/torrent?id="
                        + URLEncoder.encode(id == null ? "" : id, "UTF-8") + "&i=" + index;
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public String torrents() { return torrent().list().toString(); }

        @JavascriptInterface
        public void torrentAction(String id, String action) { torrent().action(id, action); }

        @JavascriptInterface
        public void installApk(String rel) {
            try {
                if (rel == null || rel.isEmpty()) { toast("No file selected"); return; }
                File f = new File(new File(getFilesDir(), "downloads"), rel);
                if (!f.isFile()) { toast("Downloaded file is missing"); return; }
                Uri uri = Uri.parse("content://" + ApkProvider.AUTHORITY + "/apk/" + Uri.encode(rel));
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception e) {
                toast("No package installer is available");
            }
        }

        @JavascriptInterface
        public String network() {
            JSONObject o = new JSONObject();
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
                NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
                boolean wifi = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
                boolean cell = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
                boolean metered = cm.isActiveNetworkMetered();
                o.put("wifi", wifi); o.put("cellular", cell); o.put("metered", metered);
                o.put("online", caps != null);
                o.put("down", caps == null ? 0 : caps.getLinkDownstreamBandwidthKbps());
                o.put("up", caps == null ? 0 : caps.getLinkUpstreamBandwidthKbps());
            } catch (Exception ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public void clearWebCache() {
            ui.post(() -> {
                web.clearCache(true);
                web.clearHistory();
                toast("Cache cleared");
            });
        }

        @JavascriptInterface
        public void exportFile(String name, String text) {
            pendingExport = text;
            ui.post(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("application/json");
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_EXPORT);
                } catch (Exception e) { toast("Export unavailable"); }
            });
        }

        @JavascriptInterface
        public void importFile() {
            ui.post(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(i, REQ_IMPORT);
                } catch (Exception e) { toast("Import unavailable"); }
            });
        }

        @JavascriptInterface
        public void restart() { restartApp(); }

        @JavascriptInterface
        public void exitApp() {
            ui.post(() -> finishAffinity());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        if (requestCode == REQ_EXPORT && pendingExport != null) {
            final String text = pendingExport;
            pendingExport = null;
            io.execute(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                    toast("Saved");
                } catch (Exception e) { toast("Save failed: " + e.getMessage()); }
            });
        } else if (requestCode == REQ_IMPORT) {
            io.execute(() -> {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                    String text = b.toString("UTF-8");
                    String name = "import.json";
                    android.database.Cursor c = getContentResolver().query(uri, null, null, null, null);
                    if (c != null) {
                        int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                        if (c.moveToFirst() && idx >= 0) name = c.getString(idx);
                        c.close();
                    }
                    JSONObject o = new JSONObject();
                    o.put("name", name);
                    o.put("text", text);
                    final String payload = o.toString();
                    ui.post(() -> web.evaluateJavascript(
                            "window.__nativeEvent && window.__nativeEvent('import'," + JSONObject.quote(payload) + ")", null));
                } catch (Exception e) { toast("Import failed"); }
            });
        }
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (playing && fullscreenView != null && Build.VERSION.SDK_INT >= 26) {
            try {
                enterPictureInPictureMode(new PictureInPictureParams.Builder()
                        .setAspectRatio(new Rational(16, 9)).build());
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration config) {
        super.onPictureInPictureModeChanged(inPip, config);
        if (inPip) hideSystemUi(); else showSystemUi();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.__back && window.__back()) ? 'handled' : 'root'", value -> {
            if (value != null && value.contains("handled")) return;
            if (web.canGoBack()) { web.goBack(); return; }
            long now = System.currentTimeMillis();
            if (now - lastBack < 2000) { finishAffinity(); return; }
            lastBack = now;
            toast("Press back again to exit");
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        BootStatus.mark("destroy");
        if (server != null) server.stop();
        if (torrents != null) torrents.stop();
        if (web != null) { web.loadUrl("about:blank"); web.destroy(); }
        super.onDestroy();
    }        /** APK extension info held by the JS bridge. */
}
