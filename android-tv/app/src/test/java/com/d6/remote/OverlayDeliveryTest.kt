package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * Verifies the delivery priority chain for messages from the web remote:
 * application overlay first, accessibility overlay second, system
 * notification last — including that a successful overlay NEVER also posts
 * a duplicate notification.
 */
class OverlayDeliveryTest {
    private lateinit var logs: MutableList<String>

    @Before
    fun setUp() {
        OverlayDiagnostics.clear()
        logs = mutableListOf()
    }

    private fun log(text: String) {
        logs.add(text)
    }

    private fun appOverlay(
        available: Boolean = true,
        succeed: Boolean = true,
        failWith: Exception? = null,
    ): FakeOverlay = FakeOverlay("app", available, succeed, failWith)

    private fun a11yOverlay(
        available: Boolean = true,
        succeed: Boolean = true,
        failWith: Exception? = null,
    ): FakeOverlay = FakeOverlay("a11y", available, succeed, failWith)

    // ------------------------------------------------------------------
    // Priority 1: application overlay
    // ------------------------------------------------------------------

    @Test
    fun usesAppOverlayWhenAvailableAndDoesNotPostNotification() {
        val app = appOverlay()
        val a11y = a11yOverlay()
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        assertEquals(DeliveryMethod.APP_OVERLAY, outcome.method)
        assertEquals("Message shown on the TV", outcome.message)
        assertEquals(0, notifications)
        assertEquals(1, app.showAttempts)
        // The accessibility path was never touched.
        assertEquals(0, a11y.showAttempts)
        assertEquals(DeliveryMethod.APP_OVERLAY, OverlayDiagnostics.lastDeliveryMethod)
    }

    // ------------------------------------------------------------------
    // Priority 2: accessibility overlay
    // ------------------------------------------------------------------

    @Test
    fun fallsBackToAccessibilityOverlayWhenAppOverlayUnavailable() {
        val app = appOverlay(available = false)
        val a11y = a11yOverlay()
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        assertEquals(DeliveryMethod.ACCESSIBILITY_OVERLAY, outcome.method)
        assertEquals(
            "Message shown on the TV (accessibility overlay)",
            outcome.message,
        )
        assertEquals(0, notifications)
        assertEquals(0, app.showAttempts)
        assertEquals(1, a11y.showAttempts)
    }

    @Test
    fun fallsBackToAccessibilityOverlayWhenAppOverlayAttachFails() {
        val app = appOverlay(succeed = false)
        val a11y = a11yOverlay()
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        assertEquals(DeliveryMethod.ACCESSIBILITY_OVERLAY, outcome.method)
        assertEquals(0, notifications)
        assertEquals(1, app.showAttempts)
        assertEquals(1, a11y.showAttempts)
    }

    @Test
    fun treatsThrowingOverlayAsAFailureAndContinuesToNextPath() {
        val app = appOverlay(failWith = RuntimeException("window exploded"))
        val a11y = a11yOverlay()
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        // An overlay crash must never swallow the message.
        assertEquals(DeliveryMethod.ACCESSIBILITY_OVERLAY, outcome.method)
        assertEquals(0, notifications)
        assertTrue(
            logs.any { it.contains("threw") || it.contains("failed") },
        )
    }

    // ------------------------------------------------------------------
    // Priority 3: notification fallback
    // ------------------------------------------------------------------

    @Test
    fun fallsBackToNotificationWhenBothOverlaysFail() {
        val app = appOverlay(succeed = false)
        val a11y = a11yOverlay(succeed = false)
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        assertEquals(DeliveryMethod.NOTIFICATION, outcome.method)
        assertEquals("OVERLAY_ATTACH_FAILED", outcome.fallbackReason)
        assertEquals(
            "The on-screen banner could not open; posted as a system notification instead",
            outcome.message,
        )
        assertEquals(1, notifications)
        assertEquals(DeliveryMethod.NOTIFICATION, OverlayDiagnostics.lastDeliveryMethod)
    }

    @Test
    fun postsNotificationWhenAccessibilityServiceIsNotConnected() {
        val app = appOverlay(available = false)
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = true,
            appOverlay = app,
            accessibilityOverlay = null, // service not connected
            postNotification = { notifications += 1 },
            log = ::log,
        )

        assertEquals(DeliveryMethod.NOTIFICATION, outcome.method)
        assertEquals("NO_OVERLAY_PATH", outcome.fallbackReason)
        assertEquals(1, notifications)
        assertTrue(outcome.message.contains("Accessibility settings"))
    }

    @Test
    fun postsNotificationOnceWhenScreenIsOff() {
        val app = appOverlay()
        val a11y = a11yOverlay()
        var notifications = 0

        val outcome = OverlayDelivery.deliver(
            title = "Hi",
            message = "there",
            screenOn = false,
            appOverlay = app,
            accessibilityOverlay = a11y,
            postNotification = { notifications += 1 },
            log = ::log,
        )

        // Screen off: overlays would be invisible; skip them entirely.
        assertEquals(0, app.showAttempts)
        assertEquals(0, a11y.showAttempts)
        assertEquals(DeliveryMethod.NOTIFICATION, outcome.method)
        assertEquals("SCREEN_OFF", outcome.fallbackReason)
        assertEquals(1, notifications)
    }

    @Test
    fun propagatesNotificationFailureInsteadOfPretendingSuccess() {
        val app = appOverlay(available = false)

        try {
            OverlayDelivery.deliver(
                title = "Hi",
                message = "there",
                screenOn = true,
                appOverlay = app,
                accessibilityOverlay = null,
                postNotification = {
                    throw CommandException(
                        "NOTIFICATION_BLOCKED",
                        "Notifications are turned off",
                    )
                },
                log = ::log,
            )
            fail("Expected the notification failure to propagate")
        } catch (error: CommandException) {
            assertEquals("NOTIFICATION_BLOCKED", error.code)
        }
    }

    // ------------------------------------------------------------------
    // Fakes
    // ------------------------------------------------------------------

    /** Scriptable overlay path used as both delivery candidates. */
    private class FakeOverlay(
        private val name: String,
        override val isAvailable: Boolean,
        private val succeed: Boolean,
        private val failWith: Exception?,
    ) : OverlayCandidate {
        var showAttempts = 0

        override fun tryShow(title: String, message: String): Boolean {
            showAttempts += 1
            failWith?.let { throw it }
            return succeed
        }
    }
}
