package com.d6.remote

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.text.Collator
import java.util.Locale

class AppLauncher(private val context: Context) {
    data class AppEntry(
        val packageName: String,
        val label: String,
        val icon: String? = null,
    )

    fun list(): List<AppEntry> {
        val packageManager = context.packageManager
        val resolved = LinkedHashMap<String, ResolveInfo>()
        val intents = listOf(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER),
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),
        )
        for (intent in intents) {
            for (info in packageManager.queryIntentActivities(intent, 0)) {
                val packageName = info.activityInfo?.packageName ?: continue
                if (packageName == context.packageName) continue
                resolved.putIfAbsent(packageName, info)
            }
        }

        val collator = Collator.getInstance()
        return resolved
            .map { (packageName, info) ->
                val label = try {
                    info.loadLabel(packageManager).toString()
                } catch (error: Exception) {
                    packageName
                }
                AppEntry(
                    packageName = packageName,
                    label = label.ifBlank { packageName },
                    icon = iconDataUri(packageManager, info),
                )
            }
            .sortedWith(compareBy(collator) { it.label.lowercase(Locale.getDefault()) })
    }

    fun launch(packageName: String): String {
        val packageManager = context.packageManager
        val intent = packageManager.getLaunchIntentForPackage(packageName)
            ?: throw CommandException(
                "APP_NOT_FOUND",
                "App $packageName is not installed or has no launcher",
            )
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        val wasForeground = AppForeground.isForeground
        val canVerify = RemoteAccessibilityService.isEnabled

        try {
            context.startActivity(intent)
        } catch (error: ActivityNotFoundException) {
            throw CommandException("APP_NOT_FOUND", "App $packageName could not be opened")
        } catch (error: SecurityException) {
            throw CommandException(
                "LAUNCH_BLOCKED",
                "Android blocked the launch: ${error.message}",
            )
        }

        if (!wasForeground && !canVerify && !Settings.canDrawOverlays(context)) {
            throw CommandException(
                "LAUNCH_NOT_CONFIRMED",
                "Launch requested, but Android may block background launches. " +
                    "Enable the D6 Remote accessibility service, then try again.",
            )
        }
        if (canVerify && !waitForForeground(packageName, 2_000)) {
            throw CommandException(
                "LAUNCH_NOT_CONFIRMED",
                "Launch requested, but the app did not come to the foreground. " +
                    "It may be blocked or still starting.",
            )
        }
        return "Launch requested for $packageName"
    }

    private fun waitForForeground(packageName: String, timeoutMs: Long): Boolean {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            if (RemoteAccessibilityService.foregroundPackage == packageName) return true
            SystemClock.sleep(100)
        }
        return false
    }

    private fun iconDataUri(packageManager: PackageManager, info: ResolveInfo): String? {
        return try {
            val drawable = info.loadIcon(packageManager) ?: return null
            val bitmap = drawableToBitmap(drawable, 96) ?: return null
            val output = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.WEBP, 80, output)
            "data:image/webp;base64," + Base64.encodeToString(
                output.toByteArray(),
                Base64.NO_WRAP,
            )
        } catch (error: Exception) {
            null
        }
    }

    private fun drawableToBitmap(drawable: Drawable, size: Int): Bitmap? {
        val width = if (drawable.intrinsicWidth > 0) drawable.intrinsicWidth else size
        val height = if (drawable.intrinsicHeight > 0) drawable.intrinsicHeight else size
        if (width <= 0 || height <= 0) return null
        if (drawable is BitmapDrawable && drawable.bitmap != null) {
            return if (drawable.bitmap.width == size && drawable.bitmap.height == size) {
                drawable.bitmap
            } else {
                Bitmap.createScaledBitmap(drawable.bitmap, size, size, true)
            }
        }
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, width, height)
        drawable.draw(canvas)
        return if (width == size && height == size) {
            bitmap
        } else {
            Bitmap.createScaledBitmap(bitmap, size, size, true)
        }
    }
}
