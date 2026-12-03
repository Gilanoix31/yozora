package eu.kanade.tachiyomi.network.interceptor

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import java.util.concurrent.TimeUnit
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

internal class SimpleHostRateLimitInterceptor(
    private val host: String,
    private val permits: Int,
    private val periodMs: Long,
) : Interceptor {
    private val timestamps = ArrayDeque<Long>()

    override fun intercept(chain: Interceptor.Chain): Response {
        if (!chain.request().url.host.equals(host, ignoreCase = true)) {
            return chain.proceed(chain.request())
        }
        val now = System.currentTimeMillis()
        synchronized(timestamps) {
            while (timestamps.isNotEmpty() && now - timestamps.first() >= periodMs) {
                timestamps.removeFirst()
            }
            if (timestamps.size >= permits) {
                val wait = periodMs - (now - timestamps.first())
                if (wait > 0) {
                    try { Thread.sleep(wait) } catch (ignored: InterruptedException) {}
                }
                val after = System.currentTimeMillis()
                while (timestamps.isNotEmpty() && after - timestamps.first() >= periodMs) {
                    timestamps.removeFirst()
                }
            }
            timestamps.addLast(System.currentTimeMillis())
        }
        return chain.proceed(chain.request())
    }
}

@Deprecated("Use the version with kotlin.time APIs instead.")
fun OkHttpClient.Builder.rateLimitHost(
    httpUrl: HttpUrl,
    permits: Int,
    period: Long = 1,
    unit: TimeUnit = TimeUnit.SECONDS,
): OkHttpClient.Builder =
    addInterceptor(SimpleHostRateLimitInterceptor(httpUrl.host, permits, unit.toMillis(period)))

fun OkHttpClient.Builder.rateLimitHost(
    httpUrl: HttpUrl,
    permits: Int,
    period: Duration = 1.seconds,
): OkHttpClient.Builder =
    addInterceptor(SimpleHostRateLimitInterceptor(httpUrl.host, permits, period.inWholeMilliseconds))

fun OkHttpClient.Builder.rateLimitHost(
    url: String,
    permits: Int,
    period: Duration = 1.seconds,
): OkHttpClient.Builder =
    addInterceptor(SimpleHostRateLimitInterceptor(url.toHttpUrlOrNull()?.host ?: url, permits, period.inWholeMilliseconds))
