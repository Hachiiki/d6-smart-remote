package com.d6.remote

import android.util.Log

/** How a message from the web remote actually reached the viewer. */
enum class DeliveryMethod(val wireName: String) {
    APP_OVERLAY("app_overlay"),
    ACCESSIBILITY_OVERLAY("accessibility_overlay"),
    NOTIFICATION("notification"),
}

/**
 * One candidate on-screen banner path. Production has two: the regular
 * application overlay ([TvBanner]) and the accessibility overlay
 * ([RemoteAccessibilityService]); unit tests substitute fakes.
 */
interface OverlayCandidate {
    /** Whether the path is currently usable (permission granted / service connected). */
    val isAvailable: Boolean

    /** Attaches the banner. Returns false when the message could not be displayed. */
    fun tryShow(title: String, message: String): Boolean
}

/** Outcome of one delivery, including the honest user-facing text. */
data class DeliveryOutcome(
    val method: DeliveryMethod,
    val message: String,
    val fallbackReason: String? = null,
)

/**
 * Process-wide overlay diagnostics, shown in the TV settings screen and
 * reported to the web dashboard. Never stores message content.
 */
object OverlayDiagnostics {
    @Volatile
    var lastDeliveryMethod: DeliveryMethod? = null
        private set

    @Volatile
    var lastDeliveryAt: Long = 0
        private set

    @Volatile
    var lastFallbackReason: String? = null
        private set

    @Volatile
    var lastOverlayError: String? = null
        private set

    fun recordDelivery(method: DeliveryMethod, reason: String? = null) {
        lastDeliveryMethod = method
        lastDeliveryAt = System.currentTimeMillis()
        lastFallbackReason = reason
    }

    fun recordOverlayError(error: String?) {
        lastOverlayError = error
    }

    /** Test hook: reset the singleton state between tests. */
    fun clear() {
        lastDeliveryMethod = null
        lastDeliveryAt = 0
        lastFallbackReason = null
        lastOverlayError = null
    }
}

/**
 * All overlay/banner logging goes through this tag so a single
 * `adb logcat -s D6Overlay` shows the full delivery story on the TV.
 * Message CONTENT is never logged — only lengths, paths and errors.
 */
object OverlayLog {
    private const val TAG = "D6Overlay"

    fun i(text: String) {
        Log.i(TAG, text)
    }

    fun w(text: String, error: String? = null) {
        Log.w(TAG, if (error.isNullOrBlank()) text else "$text: $error")
    }
}

/**
 * The delivery priority chain for messages from the web remote:
 *
 * 1. Regular application overlay (when "Display over other apps" is allowed)
 * 2. Accessibility overlay (TYPE_ACCESSIBILITY_OVERLAY, via the enabled
 *    D6 Remote Control accessibility service — needs no extra permission)
 * 3. System notification fallback
 *
 * Pure logic, fully unit-testable on the JVM. [TvNotifier] wires the real
 * Android candidates and the notification call into it. A candidate whose
 * tryShow throws is treated as a failure so delivery always continues to
 * the next path — an overlay problem must never swallow the message.
 */
object OverlayDelivery {
    fun deliver(
        title: String,
        message: String,
        screenOn: Boolean,
        appOverlay: OverlayCandidate?,
        accessibilityOverlay: OverlayCandidate?,
        postNotification: () -> Unit,
        log: (String) -> Unit = {},
    ): DeliveryOutcome {
        if (screenOn) {
            // 1. Regular application overlay.
            if (appOverlay != null && appOverlay.isAvailable) {
                if (tryBanner(appOverlay, title, message, "app_overlay", log)) {
                    return shown(
                        DeliveryMethod.APP_OVERLAY,
                        "Message shown on the TV",
                    )
                }
                log("Fallback: application overlay path failed")
            }

            // 2. Accessibility overlay — works on firmware where the
            //    "Display over other apps" screen does not even exist.
            if (accessibilityOverlay != null && accessibilityOverlay.isAvailable) {
                if (tryBanner(accessibilityOverlay, title, message, "accessibility_overlay", log)) {
                    return shown(
                        DeliveryMethod.ACCESSIBILITY_OVERLAY,
                        "Message shown on the TV (accessibility overlay)",
                    )
                }
                log("Fallback: accessibility overlay path failed")
            }

            // 3. Notification fallback, with a message that says exactly
            //    which setup step is missing so the user can fix it.
            postNotification()
            return notified(
                screenOn = true,
                appOverlay = appOverlay,
                accessibilityOverlay = accessibilityOverlay,
                log = log,
            )
        }

        // Screen off: an overlay would be invisible; notify instead.
        postNotification()
        return notified(
            screenOn = false,
            appOverlay = appOverlay,
            accessibilityOverlay = accessibilityOverlay,
            log = log,
        )
    }

    /** Runs a candidate's tryShow, treating any exception as failure. */
    private fun tryBanner(
        candidate: OverlayCandidate,
        title: String,
        message: String,
        name: String,
        log: (String) -> Unit,
    ): Boolean = try {
        candidate.tryShow(title, message)
    } catch (error: Exception) {
        log("Banner path '$name' threw ${error.javaClass.simpleName}; continuing to next fallback")
        false
    }

    private fun shown(method: DeliveryMethod, message: String): DeliveryOutcome {
        OverlayDiagnostics.recordDelivery(method)
        return DeliveryOutcome(method = method, message = message)
    }

    private fun notified(
        screenOn: Boolean,
        appOverlay: OverlayCandidate?,
        accessibilityOverlay: OverlayCandidate?,
        log: (String) -> Unit,
    ): DeliveryOutcome {
        val reason: String
        val message: String
        if (!screenOn) {
            reason = "SCREEN_OFF"
            message = "The TV screen is off; the message was posted as a notification"
        } else if (appOverlay?.isAvailable == true || accessibilityOverlay?.isAvailable == true) {
            reason = "OVERLAY_ATTACH_FAILED"
            message =
                "The on-screen banner could not open; posted as a system notification instead"
        } else {
            reason = "NO_OVERLAY_PATH"
            message =
                "Sent as a system notification — on the TV, open D6 Remote and allow " +
                    "'Display over other apps', or turn on D6 Remote Control in " +
                    "Accessibility settings, so messages pop up on screen"
        }
        log("Fallback: notification posted (reason=$reason)")
        OverlayDiagnostics.recordDelivery(DeliveryMethod.NOTIFICATION, reason)
        return DeliveryOutcome(
            method = DeliveryMethod.NOTIFICATION,
            message = message,
            fallbackReason = reason,
        )
    }
}
