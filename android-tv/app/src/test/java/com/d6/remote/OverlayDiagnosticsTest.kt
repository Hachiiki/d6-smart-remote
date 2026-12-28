package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * The in-memory diagnostics behind the app's "Message delivery" card:
 * service connect/disconnect, overlay errors, and which path delivered the
 * last message.
 */
class OverlayDiagnosticsTest {

    @Before
    fun resetState() {
        OverlayDiagnostics.reset()
    }

    @Test
    fun startsEmpty() {
        val snapshot = OverlayDiagnostics.snapshot()
        assertEquals(false, snapshot.accessibilityServiceConnected)
        assertEquals(false, snapshot.accessibilityOverlayReady)
        assertNull(snapshot.lastDeliveryPath)
        assertNull(snapshot.lastDeliveryAt)
        assertNull(snapshot.lastError)
    }

    @Test
    fun serviceConnectionStateIsTracked() {
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = true, overlayReady = true)
        val up = OverlayDiagnostics.snapshot()
        assertEquals(true, up.accessibilityServiceConnected)
        assertEquals(true, up.accessibilityOverlayReady)

        OverlayDiagnostics.onAccessibilityServiceChanged(connected = false, overlayReady = false)
        val down = OverlayDiagnostics.snapshot()
        assertEquals(false, down.accessibilityServiceConnected)
        assertEquals(false, down.accessibilityOverlayReady)
    }

    @Test
    fun overlayErrorsAreRecordedAndKeptLatest() {
        OverlayDiagnostics.onOverlayError("accessibility overlay: BadTokenException")
        OverlayDiagnostics.onOverlayError("app overlay: window refused")

        val snapshot = OverlayDiagnostics.snapshot()
        assertEquals("app overlay: window refused", snapshot.lastError)
    }

    @Test
    fun successfulDeliveryClearsNoErrorsButRecordsThePath() {
        OverlayDiagnostics.onOverlayError("app overlay: window refused")
        OverlayDiagnostics.onBannerShown(DeliveryPath.ACCESSIBILITY_OVERLAY)

        val snapshot = OverlayDiagnostics.snapshot()
        assertEquals(DeliveryPath.ACCESSIBILITY_OVERLAY, snapshot.lastDeliveryPath)
        assertNotNull(snapshot.lastDeliveryAt)
        // The error is history, not erased: the card can still explain why
        // an earlier attempt fell back.
        assertEquals("app overlay: window refused", snapshot.lastError)
    }

    @Test
    fun everyDeliveryPathIsRecorded() {
        OverlayDiagnostics.onBannerShown(DeliveryPath.APP_OVERLAY)
        assertEquals(DeliveryPath.APP_OVERLAY, OverlayDiagnostics.snapshot().lastDeliveryPath)

        OverlayDiagnostics.onBannerShown(DeliveryPath.ACCESSIBILITY_OVERLAY)
        assertEquals(
            DeliveryPath.ACCESSIBILITY_OVERLAY,
            OverlayDiagnostics.snapshot().lastDeliveryPath,
        )

        OverlayDiagnostics.onBannerShown(DeliveryPath.NOTIFICATION)
        assertEquals(DeliveryPath.NOTIFICATION, OverlayDiagnostics.snapshot().lastDeliveryPath)
    }

    @Test
    fun resetClearsEverything() {
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = true, overlayReady = true)
        OverlayDiagnostics.onOverlayError("boom")
        OverlayDiagnostics.onBannerShown(DeliveryPath.NOTIFICATION)

        OverlayDiagnostics.reset()

        val snapshot = OverlayDiagnostics.snapshot()
        assertEquals(false, snapshot.accessibilityServiceConnected)
        assertNull(snapshot.lastDeliveryPath)
        assertNull(snapshot.lastDeliveryAt)
        assertNull(snapshot.lastError)
    }
}
