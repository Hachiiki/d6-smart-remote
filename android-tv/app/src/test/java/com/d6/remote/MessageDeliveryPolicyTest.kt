package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The fallback chain for web-remote messages: app overlay first (the
 * standard mechanism), accessibility overlay second (no extra permission,
 * the only way on firmware without an overlay settings screen), system
 * notification always last. Encodes the promises made in
 * docs/ACCESSIBILITY-OVERLAY.md.
 */
class MessageDeliveryPolicyTest {

    @Test
    fun allPathsAvailablePrefersTheStandardAppOverlay() {
        assertEquals(
            listOf(
                DeliveryPath.APP_OVERLAY,
                DeliveryPath.ACCESSIBILITY_OVERLAY,
                DeliveryPath.NOTIFICATION,
            ),
            MessageDeliveryPolicy.orderedPaths(
                screenOn = true,
                appOverlayAllowed = true,
                accessibilityOverlayReady = true,
            ),
        )
    }

    @Test
    fun onlyAccessibilityReadySkipsTheAppOverlay() {
        assertEquals(
            listOf(DeliveryPath.ACCESSIBILITY_OVERLAY, DeliveryPath.NOTIFICATION),
            MessageDeliveryPolicy.orderedPaths(
                screenOn = true,
                appOverlayAllowed = false,
                accessibilityOverlayReady = true,
            ),
        )
    }

    @Test
    fun onlyAppOverlayAllowedSkipsTheAccessibilityOverlay() {
        assertEquals(
            listOf(DeliveryPath.APP_OVERLAY, DeliveryPath.NOTIFICATION),
            MessageDeliveryPolicy.orderedPaths(
                screenOn = true,
                appOverlayAllowed = true,
                accessibilityOverlayReady = false,
            ),
        )
    }

    @Test
    fun noBannerAvailableFallsBackToTheNotification() {
        assertEquals(
            listOf(DeliveryPath.NOTIFICATION),
            MessageDeliveryPolicy.orderedPaths(
                screenOn = true,
                appOverlayAllowed = false,
                accessibilityOverlayReady = false,
            ),
        )
    }

    @Test
    fun screenOffSkipsBannersEntirely() {
        // A banner over a dark screen cannot be seen; the notification is
        // the only sensible delivery while the screen is off.
        assertEquals(
            listOf(DeliveryPath.NOTIFICATION),
            MessageDeliveryPolicy.orderedPaths(
                screenOn = false,
                appOverlayAllowed = true,
                accessibilityOverlayReady = true,
            ),
        )
    }

    @Test
    fun everyOrderingEndsWithTheNotificationAndHasNoDuplicates() {
        for (screenOn in listOf(true, false)) {
            for (appOverlay in listOf(true, false)) {
                for (accessibility in listOf(true, false)) {
                    val paths = MessageDeliveryPolicy.orderedPaths(
                        screenOn = screenOn,
                        appOverlayAllowed = appOverlay,
                        accessibilityOverlayReady = accessibility,
                    )
                    assertEquals(
                        "notification must always be the last resort",
                        DeliveryPath.NOTIFICATION,
                        paths.last(),
                    )
                    assertEquals(
                        "no path may appear twice",
                        paths.size,
                        paths.toSet().size,
                    )
                    assertTrue("at least one path must exist", paths.isNotEmpty())
                }
            }
        }
    }

    @Test
    fun availableBannerPathsListAppOverlayBeforeAccessibility() {
        assertEquals(
            listOf(DeliveryPath.APP_OVERLAY, DeliveryPath.ACCESSIBILITY_OVERLAY),
            OverlayWindowRules.bannerPathsAvailable(
                appOverlayAllowed = true,
                accessibilityOverlayReady = true,
            ),
        )
    }
}
