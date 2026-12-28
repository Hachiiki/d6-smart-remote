package com.d6.remote

import android.view.View
import android.view.WindowManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * JVM tests for the banner window lifecycle shared by the application
 * overlay (TYPE_APPLICATION_OVERLAY) and the accessibility overlay
 * (TYPE_ACCESSIBILITY_OVERLAY). Window operations and time are faked, so
 * attachment, replacement, dismissal and teardown can be verified exactly.
 */
class OverlayBannerControllerTest {
    private lateinit var host: FakeHost
    private lateinit var scheduler: ManualScheduler
    private lateinit var events: MutableList<BannerEvent>
    private lateinit var controller: OverlayBannerController

    private val topOffset = 96

    @Before
    fun setUp() {
        host = FakeHost()
        scheduler = ManualScheduler()
        events = mutableListOf()
        controller = OverlayBannerController(
            windowType = WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            host = host,
            scheduler = scheduler,
            presenter = PlainPresenter(),
            topOffsetPx = topOffset,
            defaultDurationMs = 8_000L,
            onEvent = { event -> events.add(event) },
        )
    }

    // ------------------------------------------------------------------
    // Overlay creation
    // ------------------------------------------------------------------

    @Test
    fun createsWindowWithAccessibilityOverlayTypeAndSafeFlags() {
        assertTrue(controller.tryShow("Hello", "World"))

        assertEquals(1, host.attached.size)
        val params = host.attachedParams[0]
        assertEquals(
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            params.type,
        )
        // Non-focusable and non-touchable: the banner must never steal
        // D-pad focus, eat touches, or disturb the app underneath.
        assertEquals(
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            params.flags and (
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                ),
        )
        assertEquals(topOffset, params.y)
        assertTrue(controller.isShowing)
    }

    @Test
    fun reportsHonestFailureWhenWindowAttachIsRefused() {
        host.failAddWith = RuntimeException("permission denied for window type")

        val shown = controller.tryShow("Hello", "World")

        assertFalse(shown)
        assertFalse(controller.isShowing)
        assertEquals(1, events.size)
        val failure = events[0] as BannerEvent.AttachFailed
        assertEquals("permission denied for window type", failure.error)
    }

    @Test
    fun honoursCustomDurationButKeepsItSaneByDefault() {
        // Configurable duration with a sensible 5-10 s default.
        assertTrue(
            OverlayBannerController.DEFAULT_DURATION_MS in 5_000..10_000,
        )
        assertTrue(controller.tryShow("Hello", "World", durationMs = 3_000))

        scheduler.advance(2_999)
        assertTrue(controller.isShowing)
        scheduler.advance(1)
        assertFalse(controller.isShowing)
        assertEquals(0, host.attached.size)
    }

    // ------------------------------------------------------------------
    // Replacement and rapid consecutive messages
    // ------------------------------------------------------------------

    @Test
    fun newMessageReplacesTheCurrentBannerInsteadOfStacking() {
        val first = controller.tryShow("First", "One")
        val second = controller.tryShow("Second", "Two")

        assertTrue(first)
        assertTrue(second)
        assertEquals(1, host.attached.size)
        assertEquals("Second", PlainPresenter.lastTitle)
    }

    @Test
    fun rapidConsecutiveMessagesKeepOnlyTheLatestBanner() {
        controller.tryShow("A", "a")
        controller.tryShow("B", "b")
        controller.tryShow("C", "c")

        assertEquals(1, host.attached.size)
        assertEquals("C", PlainPresenter.lastTitle)
        assertTrue(controller.isShowing)

        scheduler.advance(8_000)
        assertFalse(controller.isShowing)
        assertEquals(0, host.attached.size)
    }

    @Test
    fun staleDismissalCallbackNeverRemovesANewerBanner() {
        controller.tryShow("First", "One") // dismissal due at t = 8 s
        scheduler.advance(4_000) // still on screen
        controller.tryShow("Second", "Two") // replacement at t = 4 s
        val secondView = host.attached[0]

        scheduler.advance(4_000) // t = 8 s: the FIRST banner's timer fires
        // The stale callback must leave the newer banner alone.
        assertSame(secondView, host.attached[0])
        assertTrue(controller.isShowing)

        scheduler.advance(4_000) // t = 12 s: the second banner's own timer
        assertEquals(0, host.attached.size)
        assertFalse(controller.isShowing)
    }

    // ------------------------------------------------------------------
    // Automatic dismissal and teardown
    // ------------------------------------------------------------------

    @Test
    fun dismissesAutomaticallyAfterTheDuration() {
        assertTrue(controller.tryShow("Hello", "World"))

        scheduler.advance(7_999)
        assertTrue(controller.isShowing)

        scheduler.advance(1)
        assertFalse(controller.isShowing)
        assertEquals(0, host.attached.size)
        assertTrue(events.any { it is BannerEvent.Dismissed })
    }

    @Test
    fun dismissAllRemovesTheAttachedBannerAndIsIdempotent() {
        controller.tryShow("Hello", "World")
        assertTrue(controller.isShowing)

        controller.dismissAll()

        assertFalse(controller.isShowing)
        assertEquals(0, host.attached.size)
        // Service teardown may call this twice (onUnbind + onDestroy).
        controller.dismissAll()
        assertEquals(0, host.attached.size)
    }

    @Test
    fun dismissAllInvalidatesPendingAutoDismissTimers() {
        controller.tryShow("Hello", "World")
        controller.dismissAll()

        // A timer scheduled before teardown must not resurrect anything.
        scheduler.advance(60_000)
        assertEquals(0, host.attached.size)
        assertFalse(controller.isShowing)
    }

    // ------------------------------------------------------------------
    // Fakes
    // ------------------------------------------------------------------

    /** Mimics the WindowManager: remembers attachments, can be told to fail. */
    private class FakeHost : BannerWindowHost {
        val attached = mutableListOf<View>()
        val attachedParams = mutableListOf<WindowManager.LayoutParams>()
        var failAddWith: Exception? = null

        override fun addView(view: View, params: WindowManager.LayoutParams) {
            failAddWith?.let { throw it }
            attached.add(view)
            attachedParams.add(params)
        }

        override fun removeView(view: View) {
            if (!attached.remove(view)) {
                throw IllegalArgumentException("View not attached")
            }
        }
    }

    /** Immediate post() + manual clock for postDelayed(). */
    private class ManualScheduler : BannerScheduler {
        var now = 0L
        private val queue = mutableListOf<Pair<Long, () -> Unit>>()

        override fun post(action: () -> Unit) {
            action()
        }

        override fun postDelayed(delayMs: Long, action: () -> Unit) {
            queue.add(now + delayMs to action)
        }

        fun advance(ms: Long) {
            now += ms
            while (true) {
                val next = queue.minByOrNull { it.first } ?: break
                if (next.first > now) break
                queue.remove(next)
                next.second()
            }
        }
    }

    /** Minimal presenter: fresh identity per banner, immediate dismissal. */
    private class PlainPresenter : BannerPresenter {
        override fun buildView(title: String, message: String): View {
            lastTitle = title
            return View(null)
        }

        override fun onDismiss(view: View, onGone: () -> Unit) {
            onGone()
        }

        companion object {
            var lastTitle: String? = null
        }
    }
}
