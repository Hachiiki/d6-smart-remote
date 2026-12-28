package com.d6.remote

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Self-update from the project's public GitHub releases
 * (https://github.com/Hachiiki/d6-smart-remote/releases). Since v1.1.2 the
 * release APK is built and signed by CI with one stable in-repo key, so an
 * update installs over an already-installed version. (Releases before
 * v1.1.2 were debug builds signed with ephemeral CI keys — every APK had a
 * different signature, so Android refused updates over an old install.)
 *
 * Flow: check the latest release, compare versions, download the APK into
 * the app's own external files directory (no storage permission needed), then
 * hand it to Android's package installer. Installing still needs one user
 * confirmation on the TV ("Install unknown apps" must be allowed for D6
 * Remote once) — that is as far as any non-system app can go.
 */
object Updater {
    const val REPO_URL = "https://github.com/Hachiiki/d6-smart-remote/releases"
    const val AUTO_CHECK_INTERVAL_MS: Long = 24 * 60 * 60 * 1000L

    /** First release signed with the stable in-repo key; updates crossing
     * this boundary must be installed over a removed app (one time only). */
    const val STABLE_SIGNING_SINCE = "1.1.2"

    private const val REPO = "Hachiiki/d6-smart-remote"
    private const val LATEST_URL = "https://api.github.com/repos/$REPO/releases/latest"
    private const val MAX_NOTES_CHARS = 600

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    data class Release(
        val version: String,
        val apkUrl: String,
        val apkName: String,
        val sizeBytes: Long,
        val notes: String?,
        val pageUrl: String,
    )

    sealed class InstallStep {
        /** The package installer was opened; Android asks the user to confirm. */
        data object InstallerLaunched : InstallStep()

        /** The TV must first allow "Install unknown apps" for D6 Remote. */
        data object NeedsInstallPermission : InstallStep()
    }

    /** Parses the GitHub `GET /releases/latest` body. Pure function (unit-tested). */
    fun parseRelease(json: String): Release? {
        val root = try {
            JsonParser.parseString(json).asJsonObject
        } catch (error: Exception) {
            return null
        }
        val tagName = root.get("tag_name")?.takeIf { it.isJsonPrimitive }?.asString ?: return null
        val pageUrl = root.get("html_url")?.takeIf { it.isJsonPrimitive }?.asString ?: REPO_URL
        val notes = root.get("body")?.takeIf { it.isJsonPrimitive }?.asString
            ?.trim()
            ?.take(MAX_NOTES_CHARS)
        val assets = root.getAsJsonArray("assets") ?: return null
        for (asset in assets) {
            val entry = asset.asJsonObject
            val name = entry.get("name")?.takeIf { it.isJsonPrimitive }?.asString ?: continue
            if (!name.endsWith(".apk", ignoreCase = true)) continue
            val url = entry.get("browser_download_url")
                ?.takeIf { it.isJsonPrimitive }?.asString ?: continue
            val size = entry.get("size")?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L
            return Release(
                version = tagName.removePrefix("v").removePrefix("V"),
                apkUrl = url,
                apkName = name,
                sizeBytes = size,
                notes = notes,
                pageUrl = pageUrl,
            )
        }
        return null
    }

    /**
     * True when `candidate` is a strictly newer dotted version than `current`.
     * Non-numeric parts make the comparison conservative (returns false).
     */
    fun isNewer(current: String, candidate: String): Boolean {
        val a = numericParts(current)
        val b = numericParts(candidate)
        if (a == null || b == null) return false
        val size = maxOf(a.size, b.size)
        for (index in 0 until size) {
            val left = a.getOrElse(index) { 0 }
            val right = b.getOrElse(index) { 0 }
            if (left != right) return right > left
        }
        return false
    }

    /** Blocking network call — run it on a background thread. */
    fun fetchLatest(): Release {
        val request = Request.Builder()
            .url(LATEST_URL)
            .header("Accept", "application/vnd.github+json")
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("GitHub returned HTTP ${response.code}")
            }
            val body = response.body?.string() ?: throw IllegalStateException("Empty response")
            return parseRelease(body)
                ?: throw IllegalStateException("The latest release has no APK")
        }
    }

    /** Blocking download with progress; returns the APK file. */
    fun download(
        release: Release,
        target: File,
        onProgress: (percent: Int) -> Unit = {},
    ): File {
        target.parentFile?.mkdirs()
        if (target.exists()) target.delete()
        val request = Request.Builder().url(release.apkUrl).build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("Download failed with HTTP ${response.code}")
            }
            val body = response.body ?: throw IllegalStateException("Empty download")
            val total = if (body.contentLength() > 0) body.contentLength() else release.sizeBytes
            var read = 0L
            var lastPercent = -1
            target.outputStream().use { output ->
                val input = body.byteStream()
                val buffer = ByteArray(32 * 1024)
                while (true) {
                    val chunk = input.read(buffer)
                    if (chunk < 0) break
                    output.write(buffer, 0, chunk)
                    read += chunk
                    if (total > 0) {
                        val percent = ((read * 100) / total).toInt().coerceIn(0, 100)
                        if (percent != lastPercent) {
                            lastPercent = percent
                            onProgress(percent)
                        }
                    }
                }
            }
            if (total > 0 && read < total) {
                target.delete()
                throw IllegalStateException("Download interrupted")
            }
            return target
        }
    }

    /** Hands the downloaded APK to the system installer. */
    fun install(activity: Activity, apk: File): InstallStep {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            return InstallStep.NeedsInstallPermission
        }
        val uri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            apk,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
        return InstallStep.InstallerLaunched
    }

    /** Opens the system page that allows this app to install downloaded APKs. */
    fun openInstallPermissionSettings(activity: Activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}"),
            )
            activity.startActivity(intent)
        } catch (error: Exception) {
            try {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES))
            } catch (fallback: Exception) {
                // Device without the page; nothing sensible to do.
            }
        }
    }

    private fun numericParts(version: String): List<Int>? {
        val cleaned = version.trim().removePrefix("v").removePrefix("V")
        if (cleaned.isBlank()) return null
        val parts = cleaned.split('.')
        val numbers = mutableListOf<Int>()
        for (part in parts) {
            val token = part.filter { it.isDigit() }
            if (token.length != part.length || token.isEmpty()) return null
            numbers.add(token.toInt())
        }
        return numbers
    }
}
