package com.d6.remote

import android.content.Context

/**
 * Reads the app currently in the foreground on the TV. The package name comes
 * from the accessibility service's window-state events; the friendly label is
 * looked up in the PackageManager. When the accessibility service is off (or
 * nothing detectable is running) this reports null, never a guess.
 */
object ForegroundInspector {
    private const val MAX_LABEL = 80

    fun current(context: Context): ForegroundAppPayload? {
        val packageName = RemoteAccessibilityService.foregroundPackage ?: return null
        if (packageName.isBlank() || packageName == "android") return null
        val label = try {
            val packageManager = context.packageManager
            packageManager
                .getApplicationInfo(packageName, 0)
                .loadLabel(packageManager)
                .toString()
        } catch (error: Exception) {
            null
        } ?: packageName
        return ForegroundAppPayload(
            packageName = packageName,
            label = label.take(MAX_LABEL),
        )
    }
}
