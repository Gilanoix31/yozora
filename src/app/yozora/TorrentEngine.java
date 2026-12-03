package app.yozora;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import org.libtorrent4j.FileStorage;
import org.libtorrent4j.Priority;
import org.libtorrent4j.SessionManager;
import org.libtorrent4j.SessionParams;
import org.libtorrent4j.SettingsPack;
import org.libtorrent4j.Sha1Hash;
import org.libtorrent4j.TorrentFlags;
import org.libtorrent4j.TorrentHandle;
import org.libtorrent4j.TorrentInfo;
import org.libtorrent4j.TorrentStatus;
import org.libtorrent4j.swig.remove_flags_t;
import org.libtorrent4j.swig.settings_pack;
import org.libtorrent4j.swig.torrent_flags_t;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Peer-to-peer engine built on libtorrent4j.
 *
 * Two modes are supported:
 *  - stream: only the selected video file is downloaded, in sequential piece
 *            order, and the loopback server serves byte ranges as pieces arrive;
 *  - download: every file in the torrent is downloaded to the device.
 *
 * Nothing here changes network speed or bypasses a carrier. Peers and trackers
 * are limited to the openly licensed torrents exposed by the Torrents source.
 */
public final class TorrentEngine {
    public static final int QUEUED = 0, ACTIVE = 1, PAUSED = 2, DONE = 3, ERROR = 4;

    private static TorrentEngine instance;
    private final Context ctx;
    private final File root, torrentDir, saveDir, stateFile;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, Torrent> tasks = new ConcurrentHashMap<String, Torrent>();
    private volatile SessionManager session;
    private volatile String sessionError = "";
    private int seq = 0;

    public static synchronized TorrentEngine get(Context ctx) {
        if (instance == null) instance = new TorrentEngine(ctx.getApplicationContext());
        return instance;
    }

    private TorrentEngine(Context ctx) {
        this.ctx = ctx;
        root = new File(ctx.getFilesDir(), "torrents");
        torrentDir = new File(root, "meta");
        saveDir = new File(root, "data");
        stateFile = new File(root, "torrents.json");
        torrentDir.mkdirs();
        saveDir.mkdirs();
        load();
    }

    public static final class Torrent {
        public String id, url, title, series, seriesId, epLabel, rel, error;
        public String torrentPath;
        public long total = -1, done = 0, created = 0;
        public int status = QUEUED, fileIndex = -1;
        public boolean streaming;
        public double speed;
        public volatile TorrentInfo info;
        public volatile TorrentHandle handle;

        JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("id", id); o.put("url", url == null ? "" : url);
                o.put("title", title == null ? "" : title);
                o.put("series", series == null ? "" : series);
                o.put("seriesId", seriesId == null ? "" : seriesId);
                o.put("epLabel", epLabel == null ? "" : epLabel);
                o.put("rel", rel == null ? "" : rel);
                o.put("error", error == null ? "" : error);
                o.put("torrent", true);
                o.put("streaming", streaming);
                o.put("total", total); o.put("done", done);
                o.put("status", status); o.put("created", created);
                o.put("speed", speed); o.put("fileIndex", fileIndex);
                o.put("conns", 0);
                o.put("segments", new JSONArray());
            } catch (Exception ignored) {}
            return o;
        }

        static Torrent fromJson(JSONObject o) {
            Torrent t = new Torrent();
            t.id = o.optString("id");
            t.url = o.optString("url");
            t.title = o.optString("title", "Torrent");
            t.series = o.optString("series");
            t.seriesId = o.optString("seriesId");
            t.epLabel = o.optString("epLabel");
            t.rel = o.optString("rel");
            t.error = o.optString("error");
            t.torrentPath = o.optString("torrentPath");
            t.total = o.optLong("total", -1);
            t.done = o.optLong("done", 0);
            t.created = o.optLong("created", 0);
            t.status = o.optInt("status", QUEUED);
            t.fileIndex = o.optInt("fileIndex", -1);
            t.streaming = o.optBoolean("streaming", false);
            if (t.status == ACTIVE || t.status == QUEUED) t.status = PAUSED;
            return t;
        }
    }

    /** Small value object used by the loopback HTTP server. */
    public static final class Descriptor {
        public final long length;
        public final String path;
        public Descriptor(long length, String path) { this.length = length; this.path = path; }
    }

    // ------------------------------------------------------------ lifecycle

    private void load() {
        synchronized (tasks) {
            tasks.clear();
            try {
                if (!stateFile.isFile()) return;
                String text = readText(new FileInputStream(stateFile));
                JSONArray a = new JSONArray(text);
                for (int i = 0; i < a.length(); i++) {
                    JSONObject o = a.optJSONObject(i);
                    if (o == null) continue;
                    Torrent t = Torrent.fromJson(o);
                    if (t.id != null && !t.id.isEmpty()) tasks.put(t.id, t);
                }
            } catch (Exception ignored) {}
        }
    }

    private void persist() {
        try {
            JSONArray a = new JSONArray();
            synchronized (tasks) { for (Torrent t : tasks.values()) a.put(t.toJson()); }
            FileOutputStream out = new FileOutputStream(stateFile);
            out.write(a.toString().getBytes(StandardCharsets.UTF_8));
            out.close();
        } catch (Exception ignored) {}
    }

    private synchronized void ensureSession() throws IOException {
        if (session != null) return;
        if (sessionError != null && !sessionError.isEmpty()) {
            throw new IOException(sessionError);
        }
        try {
            SessionManager sm = new SessionManager(false);
            try {
                SettingsPack sp = new SettingsPack();
                sp.setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true);
                sp.setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true);
                sp.setInteger(settings_pack.int_types.connections_limit.swigValue(), 100);
                sp.setInteger(settings_pack.int_types.upload_rate_limit.swigValue(), 0);
                SessionParams params = new SessionParams(sp);
                params.setPosixDiskIO();
                sm.start(params);
            } catch (Throwable soft) {
                // Older devices may reject one of the tunables; plain defaults
                // still give us DHT, LSD and TCP peers.
                sm.start();
            }
            session = sm;
            restoreTorrents(sm);
        } catch (Throwable e) {
            sessionError = "Torrent engine unavailable: " + safeMessage(e);
            throw new IOException(sessionError, e);
        }
    }

    private void restoreTorrents(SessionManager sm) {
        synchronized (tasks) {
            for (Torrent t : tasks.values()) {
                if (t.status == DONE || t.torrentPath == null) continue;
                File f = new File(t.torrentPath);
                if (!f.isFile()) continue;
                try {
                    TorrentInfo ti = new TorrentInfo(f);
                    t.info = ti;
                    t.handle = sm.find(ti.infoHash());
                    sm.download(ti, saveDir, null, priorities(t, ti), null, TorrentFlags.PAUSED);
                    t.handle = sm.find(ti.infoHash());
                    if (t.handle != null) t.handle.pause();
                } catch (Throwable ignored) {}
            }
        }
    }

    // ------------------------------------------------------------ public API

    public String add(final JSONObject req) {
        final Torrent t = new Torrent();
        t.id = "t" + System.currentTimeMillis() + (seq++);
        String url = req.optString("url", "");
        if (url.isEmpty()) url = req.optString("torrentUrl", "");
        t.url = url;
        t.title = req.optString("title", "Torrent");
        t.series = req.optString("series", "");
        t.seriesId = req.optString("seriesId", "");
        t.epLabel = req.optString("epLabel", "");
        t.streaming = req.optBoolean("stream", false);
        t.fileIndex = req.optInt("fileIndex", -1);
        t.created = System.currentTimeMillis();
        t.status = QUEUED;
        final String finalUrl = url;
        synchronized (tasks) { tasks.put(t.id, t); }
        persist();
        DownloadService.ensure(ctx);
        pool.execute(() -> {
            try {
                if (finalUrl.startsWith("magnet:")) throw new IOException("Magnet links need metadata first. Use an Internet Archive .torrent file.");
                byte[] data = fetch(finalUrl);
                File f = new File(torrentDir, t.id + ".torrent");
                FileOutputStream out = new FileOutputStream(f);
                out.write(data);
                out.close();
                t.torrentPath = f.getAbsolutePath();

                ensureSession();
                TorrentInfo ti = new TorrentInfo(f);
                t.info = ti;
                t.fileIndex = chooseFile(t, ti);
                long size = ti.files().fileSize(t.fileIndex);
                t.total = t.streaming ? size : ti.totalSize();
                t.rel = safeName(ti.files().filePath(t.fileIndex));
                session.download(ti, saveDir, null, priorities(t, ti), null, flags(t));
                t.handle = session.find(ti.infoHash());
                if (t.handle != null && t.streaming && t.fileIndex >= 0) {
                    try {
                        long off = ti.files().fileOffset(t.fileIndex);
                        int first = (int) (off / Math.max(1, ti.pieceLength()));
                        t.handle.setSequentialRange(first);
                    } catch (Throwable ignored) {}
                }
                t.status = ACTIVE;
                t.error = "";
            } catch (Throwable e) {
                t.status = ERROR;
                t.error = safeMessage(e);
                android.util.Log.e("YozoraTorrent", "add failed", e);
            }
            persist();
        });
        return t.id;
    }

    public JSONArray list() {
        JSONArray a = new JSONArray();
        synchronized (tasks) {
            for (Torrent t : tasks.values()) {
                sync(t);
                a.put(t.toJson());
            }
        }
        return a;
    }

    public void action(String id, String action) {
        Torrent t = find(id);
        if (t == null || action == null) return;
        if ("pause".equals(action)) pause(t);
        else if ("resume".equals(action)) resume(t);
        else if ("cancel".equals(action) || "remove".equals(action)) remove(t, true);
        persist();
    }

    public void pause(String id) {
        Torrent t = find(id);
        if (t != null) { pause(t); persist(); }
    }

    public void resume(String id) {
        Torrent t = find(id);
        if (t != null) { resume(t); persist(); }
    }

    public void remove(String id, boolean deleteFiles) {
        Torrent t = find(id);
        if (t != null) { remove(t, deleteFiles); persist(); }
    }

    public boolean hasActive() {
        synchronized (tasks) {
            for (Torrent t : tasks.values()) if (t.status == ACTIVE || t.status == QUEUED) return true;
        }
        return false;
    }

    public JSONObject aggregate() {
        long total = 0, done = 0;
        int active = 0;
        synchronized (tasks) {
            for (Torrent t : tasks.values()) {
                sync(t);
                if (t.status == ACTIVE) active++;
                if (t.total > 0) { total += t.total; done += Math.min(t.done, t.total); }
            }
        }
        JSONObject o = new JSONObject();
        try { o.put("active", active); o.put("total", total); o.put("done", done); } catch (Exception ignored) {}
        return o;
    }

    /** Content length and sanitised path for the loopback Range server. */
    public Descriptor describe(String id, int fileIndex) throws IOException {
        Torrent t = find(id);
        if (t == null) throw new IOException("Torrent not found");
        TorrentInfo ti = infoOf(t);
        int idx = fileIndex >= 0 ? fileIndex : t.fileIndex;
        if (idx < 0) idx = chooseFile(t, ti);
        if (idx < 0 || idx >= ti.numFiles()) throw new IOException("Bad torrent file index");
        File f = fileOf(ti, idx);
        long len = ti.files().fileSize(idx);
        if (len <= 0 && f.isFile()) len = f.length();
        return new Descriptor(len, f.getName());
    }

    /** Write exactly len bytes starting at local file offset, waiting for pieces. */
    public void read(String id, int fileIndex, long offset, OutputStream out, long len) throws IOException {
        Torrent t = find(id);
        if (t == null) throw new IOException("Torrent not found");
        TorrentInfo ti = infoOf(t);
        int idx = fileIndex >= 0 ? fileIndex : t.fileIndex;
        if (idx < 0) idx = chooseFile(t, ti);
        if (idx < 0 || idx >= ti.numFiles()) throw new IOException("Bad torrent file index");
        File f = fileOf(ti, idx);
        long size = ti.files().fileSize(idx);
        if (offset < 0 || offset >= size) throw new IOException("Bad range");
        len = Math.min(len, size - offset);

        if (t.status != DONE) {
            ensureSession();
            if (t.status == PAUSED || t.status == QUEUED || t.handle == null) resume(t);
            waitForPieces(t, ti, idx, offset, len);
        }
        if (!f.isFile()) throw new IOException("Torrent file not on disk yet");

        byte[] buf = new byte[65536];
        long left = len;
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            raf.seek(offset);
            while (left > 0) {
                int n = raf.read(buf, 0, (int) Math.min(buf.length, left));
                if (n < 0) throw new IOException("Torrent file ended early");
                out.write(buf, 0, n);
                left -= n;
            }
            out.flush();
        }
    }

    public void stop() {
        try { if (session != null) session.stop(); } catch (Throwable ignored) {}
        session = null;
    }

    // ------------------------------------------------------------ internals

    private Torrent find(String id) {
        return id == null ? null : tasks.get(id);
    }

    private TorrentInfo infoOf(Torrent t) throws IOException {
        if (t.info != null) return t.info;
        if (t.torrentPath == null || !new File(t.torrentPath).isFile()) {
            if (t.url == null || t.url.isEmpty()) throw new IOException("Missing torrent metadata");
            byte[] data = fetch(t.url);
            File f = new File(torrentDir, t.id + ".torrent");
            FileOutputStream out = new FileOutputStream(f);
            out.write(data);
            out.close();
            t.torrentPath = f.getAbsolutePath();
        }
        t.info = new TorrentInfo(new File(t.torrentPath));
        return t.info;
    }

    private File fileOf(TorrentInfo ti, int index) throws IOException {
        String rel = safeName(ti.files().filePath(index));
        File f = new File(saveDir, rel);
        String base = saveDir.getCanonicalPath() + File.separator;
        if (!f.getCanonicalPath().startsWith(base)) throw new IOException("Unsafe torrent path");
        return f;
    }

    private static String safeName(String path) {
        String s = String.valueOf(path).replace('\\', '/');
        while (s.startsWith("/")) s = s.substring(1);
        String[] parts = s.split("/");
        List<String> ok = new ArrayList<String>();
        for (String p : parts) {
            if (p.isEmpty() || ".".equals(p) || "..".equals(p)) continue;
            ok.add(p);
        }
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < ok.size(); i++) {
            if (i > 0) b.append(File.separator);
            b.append(ok.get(i));
        }
        return b.toString();
    }

    private int chooseFile(Torrent t, TorrentInfo ti) {
        if (t.fileIndex >= 0 && t.fileIndex < ti.numFiles()) return t.fileIndex;
        FileStorage files = ti.files();
        int best = -1;
        long bestSize = -1;
        for (int i = 0; i < files.numFiles(); i++) {
            String name = files.filePath(i).toLowerCase(Locale.US);
            if (!name.endsWith(".mp4") && !name.endsWith(".m4v") && !name.endsWith(".webm")) continue;
            long size = files.fileSize(i);
            if (t.streaming && t.epLabel != null && !t.epLabel.isEmpty()) {
                // Prefer a file whose name resembles the selected episode.
                String label = t.epLabel.toLowerCase(Locale.US).replaceAll("[^a-z0-9]+", " ");
                String base = name.replaceAll("[^a-z0-9]+", " ");
                if (label.length() > 3 && base.contains(label)) return i;
            }
            if (size > bestSize) { bestSize = size; best = i; }
        }
        if (best < 0 && ti.numFiles() > 0) best = 0;
        t.fileIndex = best;
        return best;
    }

    private Priority[] priorities(Torrent t, TorrentInfo ti) {
        int n = ti.numFiles();
        Priority[] p = new Priority[n];
        if (!t.streaming) {
            for (int i = 0; i < n; i++) p[i] = Priority.DEFAULT;
            return p;
        }
        int pick = chooseFile(t, ti);
        for (int i = 0; i < n; i++) p[i] = (i == pick) ? Priority.TOP_PRIORITY : Priority.IGNORE;
        return p;
    }

    private torrent_flags_t flags(Torrent t) {
        torrent_flags_t f = new torrent_flags_t();
        if (t.streaming) f = f.or_(TorrentFlags.SEQUENTIAL_DOWNLOAD);
        return f;
    }

    private void pause(Torrent t) {
        try {
            if (t.handle != null && t.handle.isValid()) t.handle.pause();
        } catch (Throwable ignored) {}
        t.status = PAUSED;
    }

    private void resume(Torrent t) {
        try {
            ensureSession();
            if (t.handle == null || !t.handle.isValid()) {
                TorrentInfo ti = infoOf(t);
                session.download(ti, saveDir, null, priorities(t, ti), null, flags(t));
                t.handle = session.find(ti.infoHash());
            }
            if (t.handle != null) {
                t.handle.resume();
                if (t.streaming && t.fileIndex >= 0 && t.info != null) {
                    long off = t.info.files().fileOffset(t.fileIndex);
                    int first = (int) (off / Math.max(1, t.info.pieceLength()));
                    t.handle.setSequentialRange(first);
                }
            }
            t.status = ACTIVE;
            t.error = "";
        } catch (Throwable e) {
            t.status = ERROR;
            t.error = safeMessage(e);
        }
    }

    private void remove(Torrent t, boolean deleteFiles) {
        try {
            if (t.handle != null && t.handle.isValid() && session != null) {
                session.remove(t.handle, deleteFiles ? remove_flags_t.from_int(3) : remove_flags_t.from_int(0));
            }
        } catch (Throwable ignored) {}
        if (deleteFiles) {
            try {
                TorrentInfo ti = infoOf(t);
                for (int i = 0; i < ti.numFiles(); i++) fileOf(ti, i).delete();
            } catch (Throwable ignored) {}
            if (t.torrentPath != null) new File(t.torrentPath).delete();
        }
        tasks.remove(t.id);
    }

    private void sync(Torrent t) {
        if (t.status == DONE || t.handle == null) return;
        try {
            if (!t.handle.isValid()) return;
            TorrentStatus st = t.handle.status();
            t.total = t.streaming ? Math.max(1, st.totalWanted()) : Math.max(1, st.total());
            t.done = t.streaming ? st.totalWantedDone() : st.totalDone();
            t.speed = st.downloadRate();
            TorrentStatus.State state = st.state();
            if (state == TorrentStatus.State.SEEDING || state == TorrentStatus.State.FINISHED) {
                t.status = DONE;
                t.done = t.total;
            }
        } catch (Throwable ignored) {}
    }

    private void waitForPieces(Torrent t, TorrentInfo ti, int fileIndex, long offset, long len) throws IOException {
        TorrentHandle h = t.handle;
        if (h == null || !h.isValid()) throw new IOException("Torrent is not active");
        int pieceLen = Math.max(1, ti.pieceLength());
        long base = ti.files().fileOffset(fileIndex);
        int first = (int) ((base + offset) / pieceLen);
        int last = (int) ((base + offset + Math.max(1, len) - 1) / pieceLen);
        int maxPiece = Math.min(ti.numPieces() - 1, last);
        if (first < 0 || first >= ti.numPieces()) throw new IOException("Bad torrent range");
        try { h.setSequentialRange(first, maxPiece); } catch (Throwable ignored) {}

        long deadline = System.currentTimeMillis() + 30000;
        for (int piece = first; piece <= maxPiece; piece++) {
            while (!h.havePiece(piece)) {
                if (t.status == ERROR) throw new IOException(t.error == null ? "Torrent failed" : t.error);
                if (System.currentTimeMillis() > deadline) {
                    throw new IOException("Still waiting for peers — the file is not available yet");
                }
                try { Thread.sleep(120); }
                catch (InterruptedException ie) { Thread.currentThread().interrupt(); throw new IOException("Interrupted while waiting for torrent pieces"); }
            }
        }
    }

    private static byte[] fetch(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "Yozora/1.1.2 (Android; torrent catalogue)");
        c.setInstanceFollowRedirects(true);
        int code = c.getResponseCode();
        if (code < 200 || code >= 300) throw new IOException("HTTP " + code + " fetching torrent");
        InputStream is = c.getInputStream();
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) {
            if (b.size() + n > 16 * 1024 * 1024) throw new IOException("Torrent file too large");
            b.write(buf, 0, n);
        }
        is.close();
        c.disconnect();
        return b.toByteArray();
    }

    private static String readText(InputStream in) throws IOException {
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder b = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) b.append(line);
        r.close();
        return b.toString();
    }

    private static String safeMessage(Throwable e) {
        String m = e.getMessage();
        if (m == null || m.isEmpty()) m = e.getClass().getSimpleName();
        if (m.length() > 180) m = m.substring(0, 180);
        return m;
    }
}
