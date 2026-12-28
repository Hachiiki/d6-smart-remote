package com.d6.remote

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

object DeviceInfo {
    fun get(
        context: Context,
        connectionState: String,
        lastCommunicationAt: Long?,
    ): DeviceInfoPayload {
        val packageManager = context.packageManager
        val appVersion = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(0),
                ).versionName
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(context.packageName, 0).versionName
            }
        } catch (error: Exception) {
            null
        } ?: "1.0.0"

        return DeviceInfoPayload(
            model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "D6",
            manufacturer = Build.MANUFACTURER?.takeIf {
                it.isNotBlank() && !it.equals("unknown", ignoreCase = true)
            },
            androidVersion = Build.VERSION.RELEASE ?: "12",
            sdkInt = Build.VERSION.SDK_INT,
            appVersion = appVersion,
            protocolVersion = Protocol.VERSION,
            deviceId = SettingsStore(context).deviceId,
            connectionState = connectionState,
            lastCommunicationAt = lastCommunicationAt,
            canDrawOverlays = Settings.canDrawOverlays(context),
            // True only when the accessibility service is connected AND the
            // firmware actually allowed the TYPE_ACCESSIBILITY_OVERLAY probe
            // window — not merely because the service is listed as enabled.
            accessibilityOverlayAvailable = RemoteAccessibilityService.isOverlayAvailable,
        )
    }
}
