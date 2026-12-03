# Yozora

A native-Android WebView shell around a bundled vanilla-JS anime app. Version 1.3.0, package `app.yozora`, min SDK 24.

Versioning: `MAJOR.MINOR.PATCH` — `MAJOR` is an overall/major update, `MINOR` is a look-and-feel update, `PATCH` is a feature update.

## Build

On-device / Termux-like environment, no Gradle:

```sh
./build.sh
```

Output: `Yozora.apk` (debug-signed with `debug.keystore`, alias `yozora`, password `android`). Requires `aapt`, `javac`, `d8`, `zipalign`, `apksigner` and `android.jar` (override with `ANDROID_JAR`).

## What is inside

- AniList metadata, search, seasonal/trending lists, weekly schedule and optional list/progress sync with a personal token.
- Built-in legal catalogues: Internet Archive early animation and open movies, curated classics, Blender open movies, NASA video, Wikimedia Commons and public HLS test streams.
- 180+ official anime YouTube playlists from Muse Asia, Ani-One, Crunchyroll, HIDIVE, RetroCrush, Netflix Anime, Aniplex, Gundam Channel, Nippon Animation, AsianCrush and more. Each playlist is its own Browse source; episodes play in the embedded YouTube player, so region locks and ads follow the rights holder.
- 85+ AniList-backed catalogue shelves by genre, tag, licensor, year, format and ranking. They provide artwork, synopsis and official streaming links, then hand off to a playable source with **Find sources**.
- Torrents action on every title: searches the bundled open catalogue and archive.org items with an open licence for that specific show, then offers explicit **Stream** or **Download torrent**. Native libtorrent4j downloads only the selected video for sequential streaming, serves HTTP Range through the loopback server, and records full downloads in the Downloads screen. Pirate trackers are not scraped.
- Player with hls.js, quality/subtitle/speed menus, gestures, PiP, resume, AniSkip intro/outro markers, stats and autoplay-next.
- Offline downloads via a Java segmented engine (1–8 parallel byte-range connections), persisted queue, foreground notifications and local Range streaming.
- Sandboxed JavaScript source engine: user extensions run in an opaque-origin iframe, with all network access proxied through the app.
- Extension repositories: Yuzono, Secozzi and CursedYomi indexes are bundled by URL, browsable with language/search filters, and their APKs can be downloaded and handed to Android's package installer through a local file provider.

## Repository compatibility (important)

Those three repositories publish **Aniyomi-format compiled APK extensions**. Yozora can browse and download them, but its WebView JavaScript sandbox cannot execute compiled APKs — using them requires an Aniyomi/Anikku-compatible host app. Extensions that actually run inside Yozora are JavaScript sources installed from **Settings → Sources & extensions → Add a source**. Availability of each APK is HEAD-checked before download; some index entries (notably the Secozzi repo) do not host their binary at all.

“Turbo mode” means parallel HTTP range connections, prefetch and larger client buffers. No app can defeat a carrier or Wi-Fi speed cap without a proxy/VPN you control, and Yozora does not claim otherwise.

## Legal

Yozora bundles no pirate scrapers. Built-in catalogues are public-domain or openly licensed, and playback points at the original host. Users are responsible for the legality of any third-party source or repository they add.
