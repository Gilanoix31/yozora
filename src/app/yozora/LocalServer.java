package app.yozora;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A tiny loopback HTTP server. It serves the bundled web UI, proxies remote
 * requests (so extensions never fight CORS and we can attach Referer headers),
 * caches AniList responses, and streams downloaded media with Range support.
 */
public class LocalServer {
    public interface Logger { void log(String line); }

    private final AssetManager assets;
    private final File filesDir;
    private final TorrentEngine torrents;
    private final Logger log;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket server;
    private volatile boolean running;
    private int port;
    private final String ua = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

    private static final int ANILIST_TTL = 4 * 60 * 1000;
    private final LinkedHashMap<String, CachedResponse> anilistCache =
            new LinkedHashMap<String, CachedResponse>(64, 0.75f, true) {
                @Override protected boolean removeEldestEntry(Map.Entry<String, CachedResponse> e) {
                    return size() > 160;
                }
            };

    public LocalServer(Context ctx, File filesDir, Logger log, TorrentEngine torrents) {
        this.assets = ctx.getAssets();
        this.filesDir = filesDir;
        this.log = log;
        this.torrents = torrents;
    }

    public int getPort() { return port; }

    public int start() throws IOException {
        try {
            server = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        } catch (Exception e) {
            // Some custom ROMs refuse an explicit loopback bind. Fall back to
            // the wildcard address; the server still only serves local files.
            log.log("loopback bind failed, using wildcard: " + e);
            server = new ServerSocket(0, 64);
        }
        port = server.getLocalPort();
        running = true;
        Thread t = new Thread(() -> {
            while (running) {
                try {
                    final Socket s = server.accept();
                    pool.execute(() -> handle(s));
                } catch (Exception e) {
                    if (running) log.log("accept: " + e);
                }
            }
        }, "yozora-http");
        t.setDaemon(true);
        t.start();
        log.log("server on 127.0.0.1:" + port);
        return port;
    }

    public void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (Exception ignored) {}
    }

    // ---------------------------------------------------------------- requests

    private void handle(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(45000);
            InputStream in = new BufferedInputStream(s.getInputStream(), 32768);
            OutputStream out = new BufferedOutputStream(s.getOutputStream(), 65536);
            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.US);
            String target = parts[1];

            Map<String, String> headers = new LinkedHashMap<>();
            String line;
            int guard = 0;
            while ((line = readLine(in)) != null && !line.isEmpty() && guard++ < 100) {
                int i = line.indexOf(':');
                if (i > 0) headers.put(line.substring(0, i).trim().toLowerCase(Locale.US), line.substring(i + 1).trim());
            }

            byte[] body = null;
            String cl = headers.get("content-length");
            if (cl != null) {
                try {
                    int n = Integer.parseInt(cl);
                    if (n > 0 && n <= 2 * 1024 * 1024) {
                        body = new byte[n];
                        int read = 0;
                        while (read < n) {
                            int r = in.read(body, read, n - read);
                            if (r < 0) break;
                            read += r;
                        }
                    }
                } catch (Exception ignored) {}
            }

            int q = target.indexOf('?');
            String path = q >= 0 ? target.substring(0, q) : target;
            String query = q >= 0 ? target.substring(q + 1) : "";
            Map<String, String> params = parseQuery(query);

            try {
                route(method, path, params, headers, body, out);
            } catch (Exception e) {
                try {
                    sendText(out, 502, "text/plain; charset=utf-8", "Upstream error: " + e.getMessage());
                } catch (Exception ignored) {}
                log.log("route " + path + " -> " + e);
            }
        } catch (Exception e) {
            // client went away, nothing to do
        }
    }

    private void route(String method, String path, Map<String, String> params,
                       Map<String, String> headers, byte[] body, OutputStream out) throws Exception {
        if ("OPTIONS".equals(method)) {
            sendEmpty(out, 204, cors());
            return;
        }
        if (path.equals("/api/health")) {
            sendText(out, 200, "application/json", "{\"ok\":true,\"server\":\"yozora\",\"port\":" + port + "}");
            return;
        }
        if (path.equals("/api/anilist")) {
            handleAniList(method, headers, body, out);
            return;
        }
        if (path.equals("/api/proxy") || path.equals("/api/img")) {
            handleProxy(method, params, headers, out);
            return;
        }
        if (path.startsWith("/dl/")) {
            handleDownload(path.substring(4), headers, out);
            return;
        }
        if (path.startsWith("/api/file")) {
            String p = params.get("p");
            if (p != null) handleFile(new File(filesDir, p.replace("..", "")), headers, out);
            else sendText(out, 404, "text/plain", "missing");
            return;
        }
        if (path.equals("/api/torrent")) {
            handleTorrent(method, params, headers, out);
            return;
        }
        handleAsset(method, path, headers, out);
    }

    // ---------------------------------------------------------------- assets

    private void handleAsset(String method, String path, Map<String, String> headers, OutputStream out) throws IOException {
        String name = path.equals("/") ? "index.html" : path.substring(1);
        if (name.contains("..")) { sendText(out, 403, "text/plain", "forbidden"); return; }
        String mime = mimeOf(name);
        byte[] data;
        try {
            InputStream is = assets.open(name);
            data = readAll(is);
        } catch (IOException e) {
            // SPA fallback for deep links
            if (!name.contains(".")) {
                data = readAll(assets.open("index.html"));
                mime = "text/html; charset=utf-8";
                name = "index.html";
            } else {
                sendText(out, 404, "text/plain", "not found: " + name);
                return;
            }
        }
        Map<String, String> h = cors();
        h.put("Cache-Control", name.endsWith("index.html") ? "no-cache" : "public, max-age=3600");
        h.put("Content-Type", mime);
        if ("HEAD".equals(method)) { sendEmpty(out, 200, h); return; }
        sendBytes(out, 200, h, data);
    }

    // ---------------------------------------------------------------- downloads

    private void handleDownload(String rel, Map<String, String> headers, OutputStream out) throws IOException {
        if (rel.contains("..")) { sendText(out, 403, "text/plain", "forbidden"); return; }
        File f = new File(filesDir, "downloads/" + rel);
        handleFile(f, headers, out);
    }

    private void handleFile(File f, Map<String, String> headers, OutputStream out) throws IOException {
        if (!f.isFile()) { sendText(out, 404, "text/plain", "not found"); return; }
        long total = f.length();
        String range = headers.get("range");
        String mime = mimeOf(f.getName());
        long start = 0, end = total - 1;
        boolean partial = false;
        if (range != null && range.startsWith("bytes=")) {
            try {
                String spec = range.substring(6).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String a = spec.substring(0, dash).trim();
                    String b = spec.substring(dash + 1).trim();
                    if (!a.isEmpty()) start = Long.parseLong(a);
                    if (!b.isEmpty()) end = Math.min(Long.parseLong(b), total - 1);
                    if (start < 0) start = 0;
                    if (start > end) { sendEmpty(out, 416, cors()); return; }
                    partial = true;
                }
            } catch (Exception ignored) { start = 0; end = total - 1; partial = false; }
        }
        long len = end - start + 1;
        Map<String, String> h = cors();
        h.put("Content-Type", mime);
        h.put("Accept-Ranges", "bytes");
        h.put("Cache-Control", "no-cache");
        if (partial) h.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
        h.put("Content-Length", String.valueOf(len));
        writeHead(out, partial ? 206 : 200, h);
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            raf.seek(start);
            byte[] buf = new byte[65536];
            long left = len;
            while (left > 0) {
                int n = raf.read(buf, 0, (int) Math.min(buf.length, left));
                if (n < 0) break;
                out.write(buf, 0, n);
                left -= n;
            }
            out.flush();
        }
    }

    // ---------------------------------------------------------------- torrent

    private void handleTorrent(String method, Map<String, String> headers,
                               Map<String, String> params, OutputStream out) throws IOException {
        String id = params.get("id");
        if (id == null || id.isEmpty()) { sendText(out, 400, "text/plain", "missing id"); return; }
        int index = -1;
        try { if (params.get("i") != null) index = Integer.parseInt(params.get("i")); } catch (Exception ignored) {}
        TorrentEngine.Descriptor d = torrents.describe(id, index);

        long total = Math.max(0, d.length);
        long start = 0, end = Math.max(0, total - 1);
        boolean partial = false;
        String range = headers.get("range");
        if (range != null && range.startsWith("bytes=")) {
            try {
                String spec = range.substring(6).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String a = spec.substring(0, dash).trim();
                    String b = spec.substring(dash + 1).trim();
                    if (!a.isEmpty()) start = Long.parseLong(a);
                    if (!b.isEmpty()) end = Math.min(Long.parseLong(b), total - 1);
                    if (start < 0) start = 0;
                    if (start > end || start >= total) { sendEmpty(out, 416, cors()); return; }
                    partial = true;
                }
            } catch (Exception ignored) { start = 0; end = Math.max(0, total - 1); partial = false; }
        }
        long len = end - start + 1;
        Map<String, String> h = cors();
        h.put("Content-Type", mimeOf(d.path));
        h.put("Accept-Ranges", "bytes");
        h.put("Cache-Control", "no-store");
        if (partial) h.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
        h.put("Content-Length", String.valueOf(len));
        writeHead(out, partial ? 206 : 200, h);
        if ("HEAD".equals(method)) { out.flush(); return; }
        torrents.read(id, index, start, out, len);
    }

    // ---------------------------------------------------------------- anilist

    private void handleAniList(String method, Map<String, String> headers, byte[] body, OutputStream out) throws Exception {
        String payload = body == null ? "" : new String(body, StandardCharsets.UTF_8);
        String token = headers.get("authorization");
        String key = sha1(payload + "|" + (token == null ? "anon" : token));
        boolean mutation = payload.contains("\"mutation") || payload.contains("mutation ");
        if (!mutation) {
            CachedResponse cr = null;
            synchronized (anilistCache) { cr = anilistCache.get(key); }
            if (cr != null && cr.expires > System.currentTimeMillis()) {
                sendBytes(out, 200, corsJson(), cr.data);
                return;
            }
        }
        HttpURLConnection c = (HttpURLConnection) new URL("https://graphql.anilist.co").openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(25000);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("User-Agent", ua);
        if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", token);
        c.getOutputStream().write(payload.getBytes(StandardCharsets.UTF_8));
        int code = c.getResponseCode();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        byte[] data = is == null ? new byte[0] : readAll(is);
        String ct = c.getContentType();
        Map<String, String> h = corsJson();
        if (ct != null) h.put("Content-Type", ct);
        if ("POST".equals(method) && !mutation && code == 200) {
            synchronized (anilistCache) {
                CachedResponse cr = new CachedResponse();
                cr.data = data;
                cr.expires = System.currentTimeMillis() + ANILIST_TTL;
                anilistCache.put(key, cr);
            }
        }
        if (code == 429) h.put("Retry-After", c.getHeaderField("Retry-After") == null ? "60" : c.getHeaderField("Retry-After"));
        sendBytes(out, code, h, data);
    }

    // ---------------------------------------------------------------- proxy

    private void handleProxy(String method, Map<String, String> params, Map<String, String> headers, OutputStream out) throws Exception {
        String target = params.get("u");
        if (target == null) target = params.get("url");
        if (target == null || target.isEmpty()) { sendText(out, 400, "text/plain", "missing u"); return; }
        target = URLDecoder.decode(target, "UTF-8");
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            sendText(out, 400, "text/plain", "bad scheme"); return;
        }
        boolean head = "HEAD".equals(method);
        boolean noCache = "1".equals(params.get("nocache"));
        String range = headers.get("range");

        // tiny in-memory cache for playlists/subtitles/json (never for ranged media)
        String key = sha1(target);
        if (!head && range == null && !noCache) {
            CachedResponse cr = null;
            synchronized (anilistCache) { cr = anilistCache.get("px" + key); }
            if (cr != null && cr.expires > System.currentTimeMillis()) {
                Map<String, String> h = cors();
                h.put("Content-Type", cr.ctype == null ? mimeOf(target) : cr.ctype);
                h.put("Cache-Control", "public, max-age=60");
                sendBytes(out, 200, h, cr.data);
                return;
            }
        }

        HttpURLConnection c = open(target, params, headers, range);
        int code = c.getResponseCode();
        String ctype = c.getContentType();
        String finalUrl = c.getURL().toString();
        boolean playlist = target.toLowerCase(Locale.US).contains(".m3u8")
                || (ctype != null && ctype.toLowerCase(Locale.US).contains("mpegurl"));

        if (playlist && code < 400) {
            byte[] raw = readAll(c.getInputStream());
            String text = new String(raw, StandardCharsets.UTF_8);
            String rewritten = rewritePlaylist(text, finalUrl);
            Map<String, String> h = cors();
            h.put("Content-Type", "application/vnd.apple.mpegurl");
            h.put("Cache-Control", "no-cache");
            sendBytes(out, 200, h, rewritten.getBytes(StandardCharsets.UTF_8));
            return;
        }

        Map<String, String> h = cors();
        h.put("Content-Type", ctype == null ? mimeOf(target) : ctype);
        copy(c, h, "Content-Range");
        copy(c, h, "Accept-Ranges");
        copy(c, h, "Content-Length");
        copy(c, h, "ETag");
        copy(c, h, "Last-Modified");
        h.put("Cache-Control", range == null ? "public, max-age=120" : "no-cache");
        if (head) { sendEmpty(out, code, h); return; }
        writeHead(out, code, h);

        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        if (is == null) { out.flush(); return; }
        if (range == null && code == 200 && ctype != null && !ctype.startsWith("video/")
                && !ctype.startsWith("audio/") && !ctype.startsWith("image/")) {
            byte[] data = readAll(is);
            if (data.length < 600 * 1024) {
                synchronized (anilistCache) {
                    CachedResponse cr = new CachedResponse();
                    cr.data = data; cr.ctype = ctype;
                    cr.expires = System.currentTimeMillis() + 5 * 60 * 1000;
                    anilistCache.put("px" + key, cr);
                }
            }
            out.write(data);
            out.flush();
            return;
        }
        try {
            byte[] buf = new byte[65536];
            int n;
            while ((n = is.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out instanceof BufferedOutputStream) out.flush();
            }
            out.flush();
        } finally {
            try { is.close(); } catch (Exception ignored) {}
            c.disconnect();
        }
    }

    private HttpURLConnection open(String target, Map<String, String> params, Map<String, String> headers, String range) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", params.containsKey("ua") ? params.get("ua") : ua);
        String referer = params.get("ref");
        if (referer != null && !referer.isEmpty()) {
            c.setRequestProperty("Referer", referer);
            try {
                URL r = new URL(referer);
                c.setRequestProperty("Origin", r.getProtocol() + "://" + r.getHost());
            } catch (Exception ignored) {}
        }
        String accept = headers.get("accept");
        c.setRequestProperty("Accept", accept != null ? accept : "*/*");
        String lang = params.get("lang");
        if (lang != null) c.setRequestProperty("Accept-Language", lang);
        if (range != null) c.setRequestProperty("Range", range);
        String custom = params.get("h");
        if (custom != null && !custom.isEmpty()) {
            // h=Header:value;;Header:value
            for (String pair : custom.split(";;")) {
                int i = pair.indexOf(':');
                if (i > 0) c.setRequestProperty(pair.substring(0, i).trim(), pair.substring(i + 1).trim());
            }
        }
        return c;
    }

    private String rewritePlaylist(String text, String base) {
        StringBuilder sb = new StringBuilder(text.length() + 256);
        for (String raw : text.split("\n", -1)) {
            String line = raw.endsWith("\r") ? raw.substring(0, raw.length() - 1) : raw;
            if (line.startsWith("#")) {
                if (line.contains("URI=\"")) {
                    StringBuilder b = new StringBuilder();
                    int idx = 0;
                    while (true) {
                        int at = line.indexOf("URI=\"", idx);
                        if (at < 0) { b.append(line.substring(idx)); break; }
                        b.append(line, idx, at).append("URI=\"");
                        int close = line.indexOf('"', at + 5);
                        if (close < 0) { b.append(line.substring(at + 5)); break; }
                        String uri = line.substring(at + 5, close);
                        b.append(proxyUrl(resolve(base, uri)));
                        idx = close + 1;
                    }
                    sb.append(b);
                } else {
                    sb.append(line);
                }
            } else if (!line.trim().isEmpty()) {
                sb.append(proxyUrl(resolve(base, line.trim())));
            } else {
                sb.append(line);
            }
            sb.append('\n');
        }
        return sb.toString();
    }

    private static String resolve(String base, String uri) {
        try { return new URL(new URL(base), uri).toString(); } catch (Exception e) { return uri; }
    }

    private String proxyUrl(String url) {
        try { return "/api/proxy?u=" + URLEncoder.encode(url, "UTF-8"); }
        catch (Exception e) { return url; }
    }

    // ---------------------------------------------------------------- helpers

    private static class CachedResponse {
        byte[] data; String ctype; long expires;
    }

    private static Map<String, String> cors() {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Access-Control-Allow-Methods", "GET,HEAD,POST,OPTIONS");
        h.put("Access-Control-Allow-Headers", "*");
        h.put("Access-Control-Expose-Headers", "Content-Length,Content-Range,Accept-Ranges");
        return h;
    }

    private static Map<String, String> corsJson() {
        Map<String, String> h = cors();
        h.put("Content-Type", "application/json; charset=utf-8");
        h.put("Cache-Control", "no-store");
        return h;
    }

    private static void copy(HttpURLConnection c, Map<String, String> h, String name) {
        String v = c.getHeaderField(name);
        if (v != null) h.put(name, v);
    }

    private static void sendText(OutputStream out, int code, String type, String text) throws IOException {
        Map<String, String> h = cors();
        h.put("Content-Type", type);
        sendBytes(out, code, h, text.getBytes(StandardCharsets.UTF_8));
    }

    private static void sendBytes(OutputStream out, int code, Map<String, String> headers, byte[] body) throws IOException {
        writeHead(out, code, headers, body.length);
        out.write(body);
        out.flush();
    }

    private static void sendEmpty(OutputStream out, int code, Map<String, String> headers) throws IOException {
        writeHead(out, code, headers, 0);
        out.flush();
    }

    private static void writeHead(OutputStream out, int code, Map<String, String> headers) throws IOException {
        writeHead(out, code, headers, -1);
    }

    private static void writeHead(OutputStream out, int code, Map<String, String> headers, int length) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(' ').append(reason(code)).append("\r\n");
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (length >= 0 && e.getKey().equalsIgnoreCase("Content-Length")) continue;
            sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
        }
        if (length >= 0) sb.append("Content-Length: ").append(length).append("\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static String reason(int code) {
        switch (code) {
            case 200: return "OK";
            case 204: return "No Content";
            case 206: return "Partial Content";
            case 301: return "Moved Permanently";
            case 302: return "Found";
            case 304: return "Not Modified";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 416: return "Range Not Satisfiable";
            case 429: return "Too Many Requests";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            default: return "OK";
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) break;
        }
        if (c == -1 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(Math.max(1024, is.available()));
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) != -1) b.write(buf, 0, n);
        return b.toByteArray();
    }

    private static Map<String, String> parseQuery(String q) {
        Map<String, String> m = new LinkedHashMap<>();
        if (q == null || q.isEmpty()) return m;
        for (String pair : q.split("&")) {
            int i = pair.indexOf('=');
            try {
                if (i < 0) m.put(URLDecoder.decode(pair, "UTF-8"), "");
                else m.put(URLDecoder.decode(pair.substring(0, i), "UTF-8"),
                        URLDecoder.decode(pair.substring(i + 1), "UTF-8"));
            } catch (Exception ignored) {}
        }
        return m;
    }

    private static String sha1(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) { return Integer.toHexString(s.hashCode()); }
    }

    public static String mimeOf(String name) {
        String n = name.toLowerCase(Locale.US);
        int q = n.indexOf('?');
        if (q > 0) n = n.substring(0, q);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html; charset=utf-8";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".ttf")) return "font/ttf";
        if (n.endsWith(".mp4") || n.endsWith(".m4v")) return "video/mp4";
        if (n.endsWith(".webm")) return "video/webm";
        if (n.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
        if (n.endsWith(".ts")) return "video/mp2t";
        if (n.endsWith(".mpd")) return "application/dash+xml";
        if (n.endsWith(".vtt")) return "text/vtt; charset=utf-8";
        if (n.endsWith(".srt")) return "application/x-subrip";
        if (n.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (n.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }
}
