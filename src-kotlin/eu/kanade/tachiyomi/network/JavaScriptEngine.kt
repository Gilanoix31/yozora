package eu.kanade.tachiyomi.network

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Best-effort JavaScript evaluator for extensions that deobfuscate URLs.
 *
 * Android has no Rhino, so this runs the script in a headless WebView on the
 * main thread. It is intentionally lazy: no WebView is created until an
 * extension actually calls [evaluate].
 */
class JavaScriptEngine(private val context: Context) {

    @SuppressLint("SetJavaScriptEnabled")
    suspend fun <T> evaluate(script: String): T = suspendCancellableCoroutine { cont ->
        val main = Handler(Looper.getMainLooper())
        main.post {
            try {
                val web = WebView(context)
                web.settings.javaScriptEnabled = true
                web.settings.domStorageEnabled = true
                web.evaluateJavascript(script) { result ->
                    try {
                        @Suppress("UNCHECKED_CAST")
                        cont.resume(decode(result) as T)
                    } catch (t: Throwable) {
                        cont.resumeWithException(t)
                    } finally {
                        try { web.destroy() } catch (ignored: Throwable) {}
                    }
                }
            } catch (t: Throwable) {
                cont.resumeWithException(t)
            }
        }
    }

    private fun decode(raw: String?): Any? {
        if (raw == null || raw == "null") return null
        val s = raw.trim()
        if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
            return s.substring(1, s.length - 1)
                .replace("\\\"", "\"")
                .replace("\\\\", "\\")
                .replace("\\n", "\n")
                .replace("\\r", "\r")
                .replace("\\t", "\t")
        }
        if (s == "true") return true
        if (s == "false") return false
        s.toLongOrNull()?.let { return it }
        s.toDoubleOrNull()?.let { return it }
        return s
    }
}
