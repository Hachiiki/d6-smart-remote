package com.d6.remote

/**
 * Pure delivery policy for web-remote messages, unit tested in
 * MessageDeliveryTest. Priority:
 *
 *   1. regular application overlay - TYPE_APPLICATION_OVERLAY, needs the
 *      "Display over other apps" grant; unavailable on D6 firmware whose
 *      overlay settings screen does not exist
 *   2. accessibility overlay - TYPE_ACCESSIBILITY_OVERLAY through the
 *      enabled RemoteAccessibilityService; needs no extra permission
 *   3. system notification - works everywhere, but uncertified firmware
 *      may never render it
 *
 * Overlays are only attempted while the screen is on (a banner over a dark
 * screen would be invisible). A success at any step stops the chain, so a
 * successfully displayed overlay never also posts a duplicate notification.
 * A notification step may throw (for example NOTIFICATION_BLOCKED); the
 * exception propagates so the command result stays honest.
 */
class MessageDelivery(
    private val screenOn: () -> Boolean,
    private val appOverlayPermitted: () -> Boolean,
    private val tryAppOverlay: (title: String, message: String) -> Boolean,
    private val accessibilityOverlayAvailable: () -> Boolean,
    private val tryAccessibilityOverlay: (title: String, message: String) -> Boolean,
    private val postNotification: (title: String, message: String) -> Unit,
    private val onEvent: (Event) -> Unit = {},
) {
    /** Which path actually delivered the message. */
    enum class Method { APP_OVERLAY, ACCESSIBILITY_OVERLAY, NOTIFICATION }

    /** Observability hooks for logging and the TV app's diagnostics card. */
    sealed class Event {
        data class Delivered(val method: Method, val screenOn: Boolean) : Event()
        data class Skipped(val method: Method, val reason: String) : Event()
        data class Failed(val method: Method, val reason: String) : Event()
    }

    /** Honest description of what happened, used for the command result. */
    data class Outcome(
        val method: Method,
        val screenOn: Boolean,
        val appOverlayPermitted: Boolean,
    )

    fun deliver(title: String, message: String): Outcome {
        val interactive = screenOn()
        val appPermitted = appOverlayPermitted()

        // 1. Regular application overlay.
        if (interactive && appPermitted) {
            if (tryAppOverlay(title, message)) {
                onEvent(Event.Delivered(Method.APP_OVERLAY, interactive))
                return Outcome(Method.APP_OVERLAY, interactive, appPermitted)
            }
            onEvent(Event.Failed(Method.APP_OVERLAY, "the window could not be added"))
        } else {
            val reason = if (!interactive) {
                "the screen is off"
            } else {
                "overlay permission not granted"
            }
            onEvent(Event.Skipped(Method.APP_OVERLAY, reason))
        }

        // 2. Accessibility overlay (TYPE_ACCESSIBILITY_OVERLAY).
        if (interactive) {
            if (accessibilityOverlayAvailable()) {
                if (tryAccessibilityOverlay(title, message)) {
                    onEvent(Event.Delivered(Method.ACCESSIBILITY_OVERLAY, interactive))
                    return Outcome(Method.ACCESSIBILITY_OVERLAY, interactive, appPermitted)
                }
                onEvent(
                    Event.Failed(Method.ACCESSIBILITY_OVERLAY, "the window could not be added"),
                )
            } else {
                onEvent(
                    Event.Skipped(
                        Method.ACCESSIBILITY_OVERLAY,
                        "the accessibility service is not connected",
                    ),
                )
            }
        } else {
            onEvent(Event.Skipped(Method.ACCESSIBILITY_OVERLAY, "the screen is off"))
        }

        // 3. System notification fallback.
        postNotification(title, message)
        onEvent(Event.Delivered(Method.NOTIFICATION, interactive))
        return Outcome(Method.NOTIFICATION, interactive, appPermitted)
    }
}
