package eu.kanade.tachiyomi.network

import android.content.Context
import android.webkit.CookieManager
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Shares cookies with the app's WebView so sources that need a signed-in
 * browser session (Google Drive, Jellyfin dashboards, etc.) keep working.
 */
class AndroidCookieJar : CookieJar {
    private fun manager(): CookieManager? = try {
        CookieManager.getInstance()
    } catch (e: Throwable) {
        null
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val m = manager() ?: return
        for (cookie in cookies) {
            try { m.setCookie(url.toString(), cookie.toString()) } catch (ignored: Throwable) {}
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val m = manager() ?: return emptyList()
        val raw = try { m.getCookie(url.toString()) } catch (e: Throwable) { null } ?: return emptyList()
        return raw.split(';').mapNotNull { part ->
            try { Cookie.parse(url, part.trim()) } catch (e: Throwable) { null }
        }
    }
}

class NetworkHelper(private val context: Context) {

    val cookieJar = AndroidCookieJar()

    val client: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(2, TimeUnit.MINUTES)
        .retryOnConnectionFailure(true)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    @Deprecated("The regular client handles Cloudflare by default")
    @Suppress("UNUSED")
    val cloudflareClient: OkHttpClient = client

    fun defaultUserAgentProvider(): String =
        "Mozilla/5.0 (Linux; Android ${android.os.Build.VERSION.RELEASE}; ${android.os.Build.MODEL}) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
}
