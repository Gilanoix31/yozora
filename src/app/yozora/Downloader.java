package app.yozora;

import android.content.Context;
import android.os.StatFs;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Segmented (multi-connection) download engine. Splitting a file into parallel
 * byte ranges is the practical way to squeeze more throughput out of links that
 * throttle each individual TCP connection.
 */
public class Downloader {
    public static final int QUEUED = 0, ACTIVE = 1, PAUSED = 2, DONE = 3, ERROR = 4;

    private static Downloader instance;
    private final Context ctx;
    private final File root;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final List<Task> tasks = new ArrayList<>();
    private int seq = 0;

    public static synchronized Downloader get(Context ctx) {
        if (instance == null) instance = new Downloader(ctx.getApplicationContext());
        return instance;
    }

    private Downloader(Context ctx) {
        this.ctx = ctx;
        root = new File(ctx.getFilesDir(), "downloads");
        root.mkdirs();
        load();
    }

    public static class Segment {
        long start, end, pos;
        Segment(long s, long e) { start = s; end = e; pos = 0; }
    }

    public static class Task {
        String id, url, title, series, seriesId, epLabel, referer, headers, rel, error;
        long total = -1, done = 0, created;
        int status = QUEUED, conns = 4, lastCode;
        boolean paused, cancelled, retried;
        List<Segment> segments = new ArrayList<>();
        long lastDone, lastTick;
        double speed;

        JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("id", id); o.put("url", url); o.put("title", title);
                o.put("series", series == null ? "" : series);
                o.put("seriesId", seriesId == null ? "" : seriesId);
                o.put("epLabel", epLabel == null ? "" : epLabel);
                o.put("referer", referer == null ? "" : referer);
                o.put("headers", headers == null ? "" : headers);
                o.put("rel", rel == null ? "" : rel);
                o.put("total", total); o.put("done", done);
                o.put("status", status); o.put("conns", conns);
                o.put("error", error == null ? "" : error);
                o.put("created", created);
                o.put("speed", speed);
                JSONArray segs = new JSONArray();
                for (Segment s : segments) {
                    JSONObject so = new JSONObject();
                    so.put("start", s.start); so.put("end", s.end); so.put("pos", s.pos);
                    segs.put(so);
                }
                o.put("segments", segs);
            } catch (Exception ignored) {}
            return o;
        }

        static Task fromJson(JSONObject o) {
            Task t = new Task();
            t.id = o.optString("id"); t.url = o.optString("url");
            t.title = o.optString("title"); t.series = o.optString("series");
            t.seriesId = o.optString("seriesId"); t.epLabel = o.optString("epLabel");
            t.referer = o.optString("referer"); t.headers = o.optString("headers");
            t.rel = o.optString("rel"); t.total = o.optLong("total", -1);
            t.done = o.optLong("done", 0); t.status = o.optInt("status", QUEUED);
            t.conns = o.optInt("conns", 4); t.created = o.optLong("created", 0);
            JSONArray segs = o.optJSONArray("segments");
            if (segs != null) for (int i = 0; i < segs.length(); i++) {
                JSONObject so = segs.optJSONObject(i);
                if (so == null) continue;
                Segment s = new Segment(so.optLong("start"), so.optLong("end"));
                s.pos = so.optLong("pos");
                t.segments.add(s);
            }
            if (t.status == ACTIVE || t.status == QUEUED) t.status = PAUSED;
            return t;
        }
    }

    public String start(JSONObject req) {
        Task t = new Task();
        t.id = "d" + System.currentTimeMillis() + (seq++);
        t.url = req.optString("url");
        t.title = req.optString("title", "Video");
        t.series = req.optString("series", "");
        t.seriesId = req.optString("seriesId", "");
        t.epLabel = req.optString("epLabel", "");
        t.referer = req.optString("referer", "");
        t.headers = req.optString("headers", "");
        t.conns = Math.max(1, Math.min(8, req.optInt("conns", 4)));
        t.created = System.currentTimeMillis();
        t.status = ACTIVE;
        synchronized (tasks) { tasks.add(0, t); }
        persist();
        DownloadService.ensure(ctx);
        pool.execute(() -> run(t));
        return t.id;
    }

    public void pause(String id) {
        Task t = find(id);
        if (t == null) return;
        t.paused = true;
        t.status = PAUSED;
        persist();
    }

    public void resume(String id) {
        Task t = find(id);
        if (t == null || t.status == DONE) return;
        if (t.status == ACTIVE) return;
        t.paused = false;
        t.cancelled = false;
        t.status = ACTIVE;
        t.lastDone = t.done;
        t.lastTick = System.currentTimeMillis();
        persist();
        DownloadService.ensure(ctx);
        pool.execute(() -> run(t));
    }

    public void cancel(String id) {
        Task t = find(id);
        if (t == null) return;
        t.cancelled = true;
        t.paused = true;
        t.status = ERROR;
        t.error = "Cancelled";
        deleteFiles(t);
        synchronized (tasks) { tasks.remove(t); }
        persist();
    }

    public void remove(String id, boolean deleteFile) {
        Task t = find(id);
        if (t == null) return;
        t.cancelled = true;
        if (deleteFile) deleteFiles(t);
        synchronized (tasks) { tasks.remove(t); }
        persist();
    }

    private Task find(String id) {
        synchronized (tasks) {
            for (Task t : tasks) if (t.id.equals(id)) return t;
        }
        return null;
    }

    public List<Task> snapshot() {
        synchronized (tasks) { return new ArrayList<>(tasks); }
    }

    public JSONArray listJson() {
        JSONArray a = new JSONArray();
        synchronized (tasks) { for (Task t : tasks) a.put(t.toJson()); }
        return a;
    }

    public boolean hasActive() {
        synchronized (tasks) {
            for (Task t : tasks) if (t.status == ACTIVE || t.status == QUEUED) return true;
        }
        return false;
    }

    public JSONObject aggregate() {
        JSONObject o = new JSONObject();
        long total = 0, done = 0;
        int active = 0, queued = 0;
        synchronized (tasks) {
            for (Task t : tasks) {
                if (t.status == ACTIVE) active++;
                if (t.status == QUEUED) queued++;
                if (t.total > 0) { total += t.total; done += Math.min(t.done, t.total); }
            }
        }
        try {
            o.put("active", active); o.put("queued", queued);
            o.put("total", total); o.put("done", done);
        } catch (Exception ignored) {}
        return o;
    }

    // ------------------------------------------------------------ engine

    private void run(Task t) {
        if (t.status != ACTIVE) return;
        try {
            if (t.total <= 0 || t.segments.isEmpty()) probe(t);
            if (t.cancelled) return;
            if (t.segments.isEmpty()) plan(t);
            File part = partFile(t);
            part.getParentFile().mkdirs();
            if (t.status != ACTIVE || t.paused) return;
            t.lastDone = t.done;
            t.lastTick = System.currentTimeMillis();

            List<Future<?>> futures = new ArrayList<>();
            for (Segment s : t.segments) {
                if (s.pos >= segLen(s)) continue;
                futures.add(pool.submit(() -> fetchSegment(t, s)));
            }
            while (true) {
                boolean all = true;
                for (Future<?> f : futures) if (!f.isDone()) { all = false; break; }
                tickSpeed(t);
                if (t.paused || t.cancelled) break;
                if (all) break;
                Thread.sleep(400);
            }
            if (t.cancelled) return;
            if (t.paused) { t.status = PAUSED; persist(); return; }
            for (Future<?> f : futures) {
                try { f.get(); } catch (Exception e) { throw new RuntimeException(e.getCause()); }
            }
            if (t.total > 0 && t.done < t.total) throw new RuntimeException("incomplete (" + t.done + "/" + t.total + ")");
            File out = finalFile(t);
            if (!part.renameTo(out)) {
                copy(part, out);
                part.delete();
            }
            t.done = out.length();
            t.total = t.done;
            t.status = DONE;
            t.speed = 0;
            persist();
            DownloadService.ensure(ctx);
        } catch (Exception e) {
            if (t.cancelled) return;
            if (t.paused) { t.status = PAUSED; }
            else if (!t.retried && t.segments.size() > 1 && String.valueOf(e.getMessage()).contains("range-unsupported")) {
                t.retried = true;
                t.segments.clear();
                t.done = 0;
                partFile(t).delete();
                t.status = ACTIVE;
                run(t);
            }
            else {
                t.status = ERROR;
                t.error = String.valueOf(e.getMessage());
            }
            persist();
        }
    }

    private long segLen(Segment s) {
        return s.end < 0 ? Long.MAX_VALUE : (s.end - s.start + 1);
    }

    private void probe(Task t) throws Exception {
        String finalUrl = t.url;
        long size = -1;
        boolean ranges = false;
        for (int attempt = 0; attempt < 2 && size <= 0; attempt++) {
            HttpURLConnection c = connect(finalUrl, t, attempt == 0 ? "HEAD" : "GET");
            if (attempt == 1) c.setRequestProperty("Range", "bytes=0-0");
            int code = c.getResponseCode();
            t.lastCode = code;
            String len = c.getHeaderField("Content-Length");
            String cr = c.getHeaderField("Content-Range");
            if (cr != null) {
                int slash = cr.lastIndexOf('/');
                if (slash >= 0) try { size = Long.parseLong(cr.substring(slash + 1).trim()); } catch (Exception ignored) {}
                ranges = true;
            }
            if (size <= 0 && len != null) try { size = Long.parseLong(len); } catch (Exception ignored) {}
            if (attempt == 1 && code == 206) ranges = true;
            if (code >= 400) throw new RuntimeException("HTTP " + code);
            c.disconnect();
            if (size > 0) break;
        }
        t.total = size;
        if (!ranges) {
            // Some hosts advertise ranges only on 206; give it one more chance.
            HttpURLConnection c = connect(finalUrl, t, "GET");
            c.setRequestProperty("Range", "bytes=0-1");
            if (c.getResponseCode() == 206) ranges = true;
            c.disconnect();
        }
        if (size > 0 && ranges && size > 2L * 1024 * 1024) {
            int n = Math.min(t.conns, 8);
            long chunk = (size + n - 1) / n;
            for (int i = 0; i < n; i++) {
                long s = i * chunk;
                long e = Math.min(size - 1, s + chunk - 1);
                if (s <= e) t.segments.add(new Segment(s, e));
            }
        } else {
            t.segments.add(new Segment(0, size > 0 ? size - 1 : -1));
        }
        if (size <= 0) t.total = -1;
    }

    private void plan(Task t) {
        // fallback if a previous run left nothing
        t.segments.add(new Segment(0, t.total > 0 ? t.total - 1 : -1));
    }

    private HttpURLConnection connect(String url, Task t, String method) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestMethod(method);
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36");
        if (t.referer != null && !t.referer.isEmpty()) c.setRequestProperty("Referer", t.referer);
        if (t.headers != null && !t.headers.isEmpty()) {
            for (String pair : t.headers.split(";;")) {
                int i = pair.indexOf(':');
                if (i > 0) c.setRequestProperty(pair.substring(0, i).trim(), pair.substring(i + 1).trim());
            }
        }
        return c;
    }

    private void fetchSegment(Task t, Segment s) {
        File part = partFile(t);
        int tries = 0;
        while (!t.paused && !t.cancelled && s.pos < segLen(s)) {
            HttpURLConnection c = null;
            try (RandomAccessFile raf = new RandomAccessFile(part, "rw")) {
                c = connect(t.url, t, "GET");
                long from = s.start + s.pos;
                String range = "bytes=" + from + "-" + (s.end >= 0 ? String.valueOf(s.end) : "");
                c.setRequestProperty("Range", range);
                int code = c.getResponseCode();
                t.lastCode = code;
                if (code == 200 && from > 0) {
                    // server ignored Range: only one connection can work
                    synchronized (t) {
                        if (t.conns > 1) {
                            t.conns = 1;
                            throw new RuntimeException("range-unsupported");
                        }
                    }
                }
                if (code >= 400) throw new IOException("HTTP " + code);
                InputStream is = c.getInputStream();
                byte[] buf = new byte[65536];
                raf.seek(from);
                int n;
                while (!t.paused && !t.cancelled && (n = is.read(buf)) > 0) {
                    long remain = segLen(s) - s.pos;
                    if (n > remain) n = (int) remain;
                    raf.write(buf, 0, n);
                    s.pos += n;
                    synchronized (t) { t.done += n; }
                    if (s.pos >= segLen(s)) break;
                }
                try { is.close(); } catch (Exception ignored) {}
                if (s.pos < segLen(s) && !t.paused && !t.cancelled) {
                    // server closed early, retry from where we stopped
                    if (tries++ > 6) throw new IOException("stalled");
                    Thread.sleep(500L * Math.min(tries, 4));
                }
                tries = 0;
            } catch (Exception e) {
                if (t.paused || t.cancelled) return;
                if ("range-unsupported".equals(e.getMessage())) {
                    // switch to a single stream, restart from zero
                    synchronized (t) {
                        if (t.conns == 1) {
                            // we are the only connection, continue sequentially
                            t.segments.clear();
                            t.segments.add(new Segment(0, t.total > 0 ? t.total - 1 : -1));
                            return;
                        }
                    }
                    throw new RuntimeException(e);
                }
                if (tries++ > 6) { t.error = String.valueOf(e.getMessage()); throw new RuntimeException(e); }
                try { Thread.sleep(800L * tries); } catch (InterruptedException ignored) {}
            } finally {
                if (c != null) c.disconnect();
            }
        }
    }

    private void tickSpeed(Task t) {
        long now = System.currentTimeMillis();
        if (t.lastTick > 0 && now - t.lastTick >= 500) {
            double dt = (now - t.lastTick) / 1000.0;
            t.speed = (t.done - t.lastDone) / dt;
            t.lastDone = t.done;
            t.lastTick = now;
        }
    }

    private File partFile(Task t) {
        return new File(root, safe(t.seriesId, "misc") + "/" + safe(t.title, "video") + ".part");
    }

    private File finalFile(Task t) {
        File dir = new File(root, safe(t.seriesId, "misc"));
        dir.mkdirs();
        File f = new File(dir, safe(t.title, "video"));
        t.rel = safe(t.seriesId, "misc") + "/" + f.getName();
        return f;
    }

    private void deleteFiles(Task t) {
        try { partFile(t).delete(); } catch (Exception ignored) {}
        try { if (t.rel != null && !t.rel.isEmpty()) new File(root, t.rel).delete(); } catch (Exception ignored) {}
    }

    public static String safe(String name, String fallback) {
        if (name == null || name.trim().isEmpty()) return fallback;
        String s = name.replaceAll("[\\\\/:*?\"<>|\\n\\r\\t]", " ")
                .replaceAll("\\s+", " ").trim();
        if (s.length() > 90) s = s.substring(0, 90).trim();
        if (s.isEmpty()) s = fallback;
        return s;
    }

    private static void copy(File a, File b) throws Exception {
        try (InputStream in = new java.io.FileInputStream(a);
             FileOutputStream out = new FileOutputStream(b)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    // ------------------------------------------------------------ persistence

    private File indexFile() { return new File(root, "index.json"); }

    private synchronized void persist() {
        try {
            JSONArray arr = listJson();
            try (FileOutputStream out = new FileOutputStream(indexFile())) {
                out.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {}
    }

    private void load() {
        try {
            File f = indexFile();
            if (!f.exists()) return;
            byte[] data = new byte[(int) f.length()];
            try (InputStream in = new java.io.FileInputStream(f)) {
                int off = 0, n;
                while (off < data.length && (n = in.read(data, off, data.length - off)) > 0) off += n;
            }
            JSONArray arr = new JSONArray(new String(data, StandardCharsets.UTF_8));
            synchronized (tasks) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null) tasks.add(Task.fromJson(o));
                }
            }
        } catch (Exception ignored) {}
    }

    public String storageJson() {
        JSONObject o = new JSONObject();
        try {
            StatFs st = new StatFs(root.getAbsolutePath());
            long total = st.getTotalBytes(), free = st.getAvailableBytes();
            long used = 0;
            File[] files = root.listFiles();
            if (files != null) for (File f : files) used += sizeOf(f);
            o.put("total", total); o.put("free", free); o.put("used", used);
            o.put("downloads", used);
        } catch (Exception ignored) {}
        return o.toString();
    }

    private static long sizeOf(File f) {
        if (f.isFile()) return f.length();
        long n = 0;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) n += sizeOf(k);
        return n;
    }

    public static String encodePath(String rel) {
        try {
            StringBuilder sb = new StringBuilder();
            for (String part : rel.split("/")) {
                if (sb.length() > 0) sb.append('/');
                sb.append(URLEncoder.encode(part, "UTF-8").replace("+", "%20"));
            }
            return sb.toString();
        } catch (Exception e) { return rel; }
    }
}
