package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Unit tests for the message delivery policy: app overlay first,
 * accessibility overlay second, system notification last.
 */
class MessageDeliveryTest {

    private class Harness {
        var screenOn = true
        var appPermitted = false
        var appOverlayResult = false
        var accessibilityAvailable = false
        var accessibilityResult = false
        var notificationCount = 0
        var notificationError: Exception? = null
        val events = mutableListOf<MessageDelivery.Event>()
        val appOverlayAttempts = mutableListOf<String>()
        val accessibilityAttempts = mutableListOf<String>()

        fun delivery() = MessageDelivery(
            screenOn = { screenOn },
            appOverlayPermitted = { appPermitted },
            tryAppOverlay = { title, message ->
                appOverlayAttempts.add("$title/$message")
                appOverlayResult
            },
            accessibilityOverlayAvailable = { accessibilityAvailable },
            tryAccessibilityOverlay = { title, message ->
                accessibilityAttempts.add("$title/$message")
                accessibilityResult
            },
            postNotification = { _, _ ->
                notificationError?.let { throw it }
                notificationCount += 1
            },
            onEvent = { events.add(it) },
        )
    }

    @Test
    fun prefersTheAppOverlayWhenPermittedAndTheScreenIsOn() {
        val h = Harness().apply {
            appPermitted = true
            appOverlayResult = true
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.APP_OVERLAY, outcome.method)
        assertEquals(0, h.notificationCount)
        assertTrue(h.events.any {
            it is MessageDelivery.Event.Delivered && it.method == MessageDelivery.Method.APP_OVERLAY
        })
    }

    @Test
    fun fallsBackToTheAccessibilityOverlayWhenAppOverlaysAreNotPermitted() {
        // The D6 case: no overlay settings screen, accessibility enabled.
        val h = Harness().apply {
            appPermitted = false
            accessibilityAvailable = true
            accessibilityResult = true
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.ACCESSIBILITY_OVERLAY, outcome.method)
        assertTrue(
            "The app overlay must not even be attempted without permission",
            h.appOverlayAttempts.isEmpty(),
        )
        assertEquals(1, h.accessibilityAttempts.size)
        assertEquals("A successful overlay never posts a notification", 0, h.notificationCount)
        val skip = h.events.filterIsInstance<MessageDelivery.Event.Skipped>()
            .single { it.method == MessageDelivery.Method.APP_OVERLAY }
        assertEquals("overlay permission not granted", skip.reason)
    }

    @Test
    fun fallsBackToTheNotificationWhenTheAccessibilityServiceIsOff() {
        val h = Harness()

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.NOTIFICATION, outcome.method)
        assertEquals(1, h.notificationCount)
        assertTrue(h.events.filterIsInstance<MessageDelivery.Event.Skipped>().any {
            it.method == MessageDelivery.Method.ACCESSIBILITY_OVERLAY &&
                it.reason == "the accessibility service is not connected"
        })
    }

    @Test
    fun screenOffSkipsBothOverlaysAndNotifies() {
        val h = Harness().apply {
            screenOn = false
            appPermitted = true
            accessibilityAvailable = true
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.NOTIFICATION, outcome.method)
        assertEquals(1, h.notificationCount)
        assertTrue(h.appOverlayAttempts.isEmpty())
        assertTrue(h.accessibilityAttempts.isEmpty())
        val reasons = h.events.filterIsInstance<MessageDelivery.Event.Skipped>()
            .map { it.method to it.reason }
        assertEquals(
            listOf(
                MessageDelivery.Method.APP_OVERLAY to "the screen is off",
                MessageDelivery.Method.ACCESSIBILITY_OVERLAY to "the screen is off",
            ),
            reasons,
        )
    }

    @Test
    fun aFailedAppOverlayAttemptFallsThroughToTheAccessibilityOverlay() {
        val h = Harness().apply {
            appPermitted = true
            appOverlayResult = false
            accessibilityAvailable = true
            accessibilityResult = true
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.ACCESSIBILITY_OVERLAY, outcome.method)
        assertEquals(1, h.appOverlayAttempts.size)
        assertEquals(1, h.accessibilityAttempts.size)
        assertEquals(0, h.notificationCount)
        assertTrue(h.events.any {
            it is MessageDelivery.Event.Failed && it.method == MessageDelivery.Method.APP_OVERLAY
        })
    }

    @Test
    fun aFailedAccessibilityOverlayFallsBackToTheNotification() {
        val h = Harness().apply {
            accessibilityAvailable = true
            accessibilityResult = false
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.NOTIFICATION, outcome.method)
        assertEquals(1, h.notificationCount)
        assertTrue(h.events.any {
            it is MessageDelivery.Event.Failed &&
                it.method == MessageDelivery.Method.ACCESSIBILITY_OVERLAY
        })
    }

    @Test
    fun notificationFailuresPropagateSoResultsStayHonest() {
        val h = Harness().apply {
            notificationError = CommandException("NOTIFICATION_BLOCKED", "Notifications are off")
        }

        try {
            h.delivery().deliver("Dinner", "Ready")
            fail("Expected the notification exception to propagate")
        } catch (error: CommandException) {
            assertEquals("NOTIFICATION_BLOCKED", error.code)
        }
    }

    @Test
    fun outcomeReportsTheHonestDeviceState() {
        val h = Harness().apply {
            screenOn = false
            appPermitted = true
        }

        val outcome = h.delivery().deliver("Dinner", "Ready")

        assertEquals(MessageDelivery.Method.NOTIFICATION, outcome.method)
        assertFalse(outcome.screenOn)
        assertTrue(outcome.appOverlayPermitted)
    }
}
