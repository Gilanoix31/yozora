package eu.kanade.tachiyomi

/**
 * Info about the installed host app (Yozora acting as an Aniyomi-compatible host).
 * Extensions use this for User-Agent strings and compatibility checks.
 */
object AppInfo {
    fun getVersionCode(): Int = 1502

    fun getVersionName(): String = "0.15.2"
}
