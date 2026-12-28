package com.d6.remote

import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * Covers the service-disconnection side of the accessibility overlay path.
 * In a plain JVM run no accessibility service is connected, which is exactly
 * the "service disabled by the user" state on the TV: the gateway must
 * refuse honestly so delivery falls back to a notification.
 */
class AccessibilityOverlayGatewayTest {
    @Test
    fun refusesOverlayWhenServiceIsNotConnected() {
        assertFalse(RemoteAccessibilityService.isEnabled)
        assertFalse(RemoteAccessibilityService.tryShowOverlayBanner("Hi", "there"))
    }

    @Test
    fun neverReportsOverlayAvailableWhileTheServiceIsDisconnected() {
        // Even a stale probe result from a previous connection must not
        // make isOverlayAvailable true once the service is gone.
        assertFalse(RemoteAccessibilityService.isOverlayAvailable)
    }
}
