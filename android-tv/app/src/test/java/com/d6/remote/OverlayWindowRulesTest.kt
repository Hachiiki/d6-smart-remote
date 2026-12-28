package com.d6.remote

import android.view.WindowManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The rules every banner window follows. The banner is drawn over other
 * apps, so the one thing it must never do is interfere: the window is not
 * focusable and not touchable. The type must match the path — the app
 * overlay uses the "Display over other apps" permission, the accessibility
 * overlay needs none beyond the enabled service. These constants are
 * compile-time inlined from android.jar, so the test runs on the JVM.
 */
class OverlayWindowRulesTest {

    @Test
    fun bannerWindowIsNeverFocusable() {
        val flags = OverlayWindowRules.BANNER_FLAGS
        assertTrue(
            "the banner must never take input focus",
            flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE != 0,
        )
    }

    @Test
    fun bannerWindowIsNeverTouchable() {
        val flags = OverlayWindowRules.BANNER_FLAGS
        assertTrue(
            "the banner must never intercept touches",
            flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE != 0,
        )
    }

    @Test
    fun appOverlayUsesTheApplicationOverlayWindowType() {
        assertEquals(
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            OverlayWindowRules.windowTypeFor(DeliveryPath.APP_OVERLAY),
        )
    }

    @Test
    fun accessibilityOverlayUsesTheAccessibilityWindowType() {
        assertEquals(
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            OverlayWindowRules.windowTypeFor(DeliveryPath.ACCESSIBILITY_OVERLAY),
        )
    }

    @Test(expected = IllegalStateException::class)
    fun notificationsAreNotWindowOverlays() {
        OverlayWindowRules.windowTypeFor(DeliveryPath.NOTIFICATION)
    }

    @Test
    fun bannerDurationIsConstrainedToFiveToTenSeconds() {
        assertFalse(OverlayWindowRules.isBannerDurationAllowed(4_999))
        assertTrue(OverlayWindowRules.isBannerDurationAllowed(5_000))
        assertTrue(OverlayWindowRules.isBannerDurationAllowed(7_000))
        assertTrue(OverlayWindowRules.isBannerDurationAllowed(10_000))
        assertFalse(OverlayWindowRules.isBannerDurationAllowed(10_001))
    }
}
