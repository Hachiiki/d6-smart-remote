package com.d6.remote

import android.graphics.PixelFormat
import android.view.Gravity
import android.view.WindowManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for the banner window rules. The constants below are Java
 * compile-time constants, so these tests run on the JVM without Android.
 */
class OverlayWindowSpecTest {

    @Test
    fun accessibilityOverlayWindowIsNonFocusableAndNonTouchable() {
        val spec = OverlayWindows.spec(
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            density = 2.75f,
        )

        assertEquals(WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, spec.windowType)
        assertTrue(
            "The banner must never steal D-pad focus",
            spec.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE != 0,
        )
        assertTrue(
            "The banner must never swallow remote-control touches",
            spec.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE != 0,
        )
    }

    @Test
    fun appOverlayWindowFollowsTheSameRules() {
        val spec = OverlayWindows.spec(
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            density = 1f,
        )

        assertEquals(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, spec.windowType)
        assertTrue(spec.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE != 0)
        assertTrue(spec.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE != 0)
    }

    @Test
    fun bannerSitsTopCenterBelowTheStatusBarArea() {
        val spec = OverlayWindows.spec(
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            density = 2.75f,
        )

        assertEquals(Gravity.TOP or Gravity.CENTER_HORIZONTAL, spec.gravity)
        assertEquals((OverlayWindows.TOP_OFFSET_DP * 2.75f).toInt(), spec.yPx)
    }

    @Test
    fun bannerWrapsContentAndStaysTranslucent() {
        val spec = OverlayWindows.spec(
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            density = 1.5f,
        )

        assertEquals(WindowManager.LayoutParams.WRAP_CONTENT, spec.width)
        assertEquals(WindowManager.LayoutParams.WRAP_CONTENT, spec.height)
        assertEquals(PixelFormat.TRANSLUCENT, spec.format)
    }
}
