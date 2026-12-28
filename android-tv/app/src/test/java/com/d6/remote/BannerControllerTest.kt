package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Lifecycle of the banner controller, with a fake host and a virtual-clock
 * scheduler — the pure-JVM half of the accessibility overlay feature.
 * These tests encode the documented behaviour: honest attach results,
 * auto-dismiss after the duration, replacement on rapid messages, and stale
 * dismissals never removing a newer banner.
 */
class BannerControllerTest {

    /** Records window operations instead of touching a WindowManager. */
    private class FakeHost(var refuseShow: Boolean = false) : BannerHost {
        var shows = 0
        var removes = 0
        var currentSpec: BannerSpec? = null

        override var lastError: String? = null
            private set

        override fun show(banner: BannerSpec): Boolean {
            return if (refuseShow) {
                lastError = "refused by firmware"
                false
            } else {
                shows += 1
                currentSpec = banner
                true
            }
        }

        override fun remove() {
            removes += 1
            currentSpec = null
        }
    }

    /** Virtual clock: post() runs inline, postDelayed fires on advance(). */
    private class FakeScheduler : BannerScheduler {
        private var now = 0L
        private val queue =
            java.util.PriorityQueue<Pair<Long, () -> Unit>>(compareBy { it.first })

        override fun post(action: () -> Unit) {
            action()
        }

        override fun postDelayed(delayMs: Long, action: () -> Unit): Cancellable {
            val task = now + delayMs to action
            queue.add(task)
            return Cancellable { queue.remove(task) }
        }

        fun advance(ms: Long) {
            val target = now + ms
            now = target
            while (true) {
                val next = queue.peek() ?: break
                if (next.first > target) break
                queue.poll().second()
            }
        }
    }

    /**
     * Hostile scheduler that ignores cancellations — proves the controller's
     * generation guard, not just the timer cancellation, protects a newer
     * banner from a stale dismissal.
     */
    private class LeakyScheduler : BannerScheduler {
        private var now = 0L
        private val tasks = mutableListOf<Pair<Long, () -> Unit>>()

        override fun post(action: () -> Unit) {
            action()
        }

        override fun postDelayed(delayMs: Long, action: () -> Unit): Cancellable {
            tasks.add(now + delayMs to action)
            return Cancellable { /* deliberately ignores cancellation */ }
        }

        fun advance(ms: Long) {
            val target = now + ms
            now = target
            val due = tasks.filter { it.first <= target }
            tasks.removeAll(due)
            due.forEach { it.second() }
        }
    }

    @Test
    fun showAttachesAndReturnsTrue() {
        val host = FakeHost()
        val controller = BannerController(host, FakeScheduler())

        assertTrue(controller.show("Title", "Body"))
        assertEquals(1, host.shows)
        assertEquals("Title", host.currentSpec?.title)
        assertNull(controller.lastError)
    }

    @Test
    fun refusedWindowReturnsFalseAndReportsLastError() {
        val host = FakeHost(refuseShow = true)
        val controller = BannerController(host, FakeScheduler())

        assertFalse(controller.show("Title", "Body"))
        assertEquals("refused by firmware", controller.lastError)
    }

    @Test
    fun hostCrashDuringShowIsHonestFailureNotCrash() {
        val host = object : BannerHost {
            override var lastError: String? = null
            override fun show(banner: BannerSpec): Boolean = throw IllegalStateException("boom")
            override fun remove() {}
        }
        val controller = BannerController(host, FakeScheduler())

        assertFalse(controller.show("Title", "Body"))
    }

    @Test
    fun bannerAutoDismissesAfterItsDuration() {
        val host = FakeHost()
        val scheduler = FakeScheduler()
        var dismissed = 0
        val controller = BannerController(host, scheduler).apply {
            onDismissed = { dismissed += 1 }
        }

        assertTrue(controller.show("Title", "Body"))
        scheduler.advance(BannerController.DEFAULT_DURATION_MS)
        assertEquals(1, host.removes)
        assertEquals(1, dismissed)
        assertNull(host.currentSpec)
    }

    @Test
    fun bannerStillShowsJustBeforeItsDuration() {
        val host = FakeHost()
        val scheduler = FakeScheduler()
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("Title", "Body"))
        scheduler.advance(BannerController.DEFAULT_DURATION_MS - 1)
        assertEquals(0, host.removes)
        assertNotNull(host.currentSpec)
    }

    @Test
    fun newMessageReplacesOldBannerAndItsTimer() {
        val host = FakeHost()
        val scheduler = FakeScheduler()
        var dismissed = 0
        val controller = BannerController(host, scheduler).apply {
            onDismissed = { dismissed += 1 }
        }

        assertTrue(controller.show("First", "Old"))
        scheduler.advance(3_000)
        assertTrue(controller.show("Second", "New"))
        // The first banner's timer was scheduled for t=7000; the second
        // banner's runs to t=10000. Advancing past the first deadline must
        // NOT remove the second banner.
        scheduler.advance(4_000) // t=7000
        assertEquals(0, host.removes)
        assertEquals(0, dismissed)
        assertEquals("Second", host.currentSpec?.title)

        // Only the second banner's own duration dismisses it.
        scheduler.advance(3_000) // t=10000
        assertEquals(1, host.removes)
        assertEquals(1, dismissed)
    }

    @Test
    fun rapidMessagesKeepOnlyTheLastTimer() {
        val host = FakeHost()
        val scheduler = FakeScheduler()
        var dismissed = 0
        val controller = BannerController(host, scheduler).apply {
            onDismissed = { dismissed += 1 }
        }

        repeat(10) { index ->
            assertTrue(controller.show("Title $index", "Body $index"))
            scheduler.advance(500) // 10 x 500 ms < one duration
        }
        assertEquals(10, host.shows)
        assertEquals(0, host.removes)
        assertEquals("Title 9", host.currentSpec?.title)

        scheduler.advance(BannerController.DEFAULT_DURATION_MS)
        assertEquals(1, host.removes)
        assertEquals(1, dismissed)
    }

    @Test
    fun staleDismissalNeverRemovesANewerBanner() {
        val host = FakeHost()
        val scheduler = LeakyScheduler()
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("First", "Old"))
        scheduler.advance(3_000)
        assertTrue(controller.show("Second", "New"))

        // The first banner's dismissal fires at t=7000 (the scheduler ignored
        // the cancellation). The generation guard must make it a no-op so the
        // newer banner survives — its own timer runs until t=10000.
        scheduler.advance(4_000) // t=7000: stale dismissal only
        assertEquals(0, host.removes)
        assertEquals("Second", host.currentSpec?.title)

        // The second banner's own dismissal still works.
        scheduler.advance(3_000) // t=10000
        assertEquals(1, host.removes)
    }

    @Test
    fun dismissRemovesImmediatelyAndCancelsTheTimer() {
        val host = FakeHost()
        val scheduler = FakeScheduler()
        var dismissed = 0
        val controller = BannerController(host, scheduler).apply {
            onDismissed = { dismissed += 1 }
        }

        assertTrue(controller.show("Title", "Body"))
        controller.dismiss()
        assertEquals(1, host.removes)

        // The auto-dismiss timer must be gone: no double remove, and the
        // duration callback is not invoked for a manual dismissal.
        scheduler.advance(BannerController.DEFAULT_DURATION_MS * 2)
        assertEquals(1, host.removes)
        assertEquals(0, dismissed)
    }

    @Test
    fun dismissWithoutBannerIsSafe() {
        val host = FakeHost()
        val controller = BannerController(host, FakeScheduler())

        // Must not throw. The controller may forward the remove to the host;
        // the host contract makes that a no-op when nothing is attached (the
        // real WindowBannerHost returns early), so no window is touched.
        controller.dismiss()

        // And the controller stays usable afterwards.
        assertTrue(controller.show("Title", "Body"))
        assertEquals(1, host.shows)
        assertNotNull(host.currentSpec)
    }

    @Test
    fun defaultDurationIsWithinTheFiveToTenSecondSpec() {
        assertTrue(OverlayWindowRules.isBannerDurationAllowed(BannerController.DEFAULT_DURATION_MS))
    }
}
