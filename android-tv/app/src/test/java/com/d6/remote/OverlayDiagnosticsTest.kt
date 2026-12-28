package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Unit tests for the in-memory diagnostics shown in the TV app's
 * "Message delivery" card.
 */
class OverlayDiagnosticsTest {

    @Before
    fun reset() {
        OverlayDiagnostics.reset()
    }

    @Test
    fun tracksAccessibilityServiceAndOverlayState() {
        assertFalse(OverlayDiagnostics.accessibilityServiceConnected)
        assertFalse(OverlayDiagnostics.accessibilityOverlayReady)

        OverlayDiagnostics.onAccessibilityServiceChanged(connected = true, overlayReady = true)
        assertTrue(OverlayDiagnostics.accessibilityServiceConnected)
        assertTrue(OverlayDiagnostics.accessibilityOverlayReady)

        // Service disabled: both flags must drop so the card never claims
        // an overlay is available through a dead service.
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = false, overlayReady = false)
        assertFalse(OverlayDiagnostics.accessibilityServiceConnected)
        assertFalse(OverlayDiagnostics.accessibilityOverlayReady)
    }

    @Test
    fun recordsTheLastDeliveryMethodAndTime() {
        assertNull(OverlayDiagnostics.lastDeliveryMethod)

        OverlayDiagnostics.onDelivered(OverlayDiagnostics.METHOD_ACCESSIBILITY_OVERLAY)

        assertEquals(
            OverlayDiagnostics.METHOD_ACCESSIBILITY_OVERLAY,
            OverlayDiagnostics.lastDeliveryMethod,
        )
        assertTrue(
            "The delivery time is close to now",
            System.currentTimeMillis() - OverlayDiagnostics.lastDeliveredAtMs < 5_000,
        )
    }

    @Test
    fun recordsOverlayErrorsAndClampsThem() {
        OverlayDiagnostics.onOverlayError("x".repeat(500))
        assertEquals("Errors are clamped to stay readable", 200, OverlayDiagnostics.lastOverlayError!!.length)

        OverlayDiagnostics.onOverlayError(null)
        OverlayDiagnostics.onOverlayError("   ")
        assertEquals(
            "Blank errors never overwrite the previous one",
            200,
            OverlayDiagnostics.lastOverlayError!!.length,
        )
    }
}
