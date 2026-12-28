package com.d6.remote

import androidx.annotation.VisibleForTesting

/**
 * Process-wide, in-memory delivery diagnostics, shown in the TV app's
 * settings ("Message delivery" card) and used for logcat reporting. Holds
 * only states, delivery methods and error strings - never message titles,
 * message content, or anything about the paired remote.
 */
object OverlayDiagnostics {
    const val METHOD_APP_OVERLAY = "app overlay"
    const val METHOD_ACCESSIBILITY_OVERLAY = "accessibility overlay"
    const val METHOD_NOTIFICATION = "system notification"

    private const val MAX_ERROR_LENGTH = 200

    @Volatile
    var accessibilityServiceConnected: Boolean = false
        private set

    @Volatile
    var accessibilityOverlayReady: Boolean = false
        private set

    @Volatile
    var lastDeliveryMethod: String? = null
        private set

    @Volatile
    var lastDeliveredAtMs: Long = 0L
        private set

    @Volatile
    var lastOverlayError: String? = null
        private set

    /** Called by RemoteAccessibilityService on connect/disconnect. */
    fun onAccessibilityServiceChanged(connected: Boolean, overlayReady: Boolean) {
        accessibilityServiceConnected = connected
        accessibilityOverlayReady = overlayReady
    }

    /** Called after a message was actually displayed or notified. */
    fun onDelivered(method: String) {
        lastDeliveryMethod = method
        lastDeliveredAtMs = System.currentTimeMillis()
    }

    /** Records the latest overlay failure; blank errors are ignored. */
    fun onOverlayError(error: String?) {
        if (!error.isNullOrBlank()) {
            lastOverlayError = error.take(MAX_ERROR_LENGTH)
        }
    }

    @VisibleForTesting
    fun reset() {
        accessibilityServiceConnected = false
        accessibilityOverlayReady = false
        lastDeliveryMethod = null
        lastDeliveredAtMs = 0L
        lastOverlayError = null
    }
}
