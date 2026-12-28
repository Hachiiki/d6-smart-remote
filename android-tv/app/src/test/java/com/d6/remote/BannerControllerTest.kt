package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for the banner lifecycle shared by both overlay paths
 * (application overlay and accessibility overlay). All timing and window
 * operations run against deterministic fakes, so every rule below is
 * verified without Android.
 */
class BannerControllerTest {

    /** Records every attach/detach; can be told to fail like a firmware. */
    private class RecordingHost : BannerController.BannerHost {
        val attached = mutableListOf<String>()
        val detached = mutableListOf<String>()
        val attachments = mutableListOf<FakeAttachment>()
        var attachError: Exception? = null
        var detachError: Exception? = null
        var deferFadeOut = false

        override fun attach(title: String, message: String): BannerController.BannerHost.Attachment {
            attachError?.let { throw it }
            val attachment = FakeAttachment("$title/$message", deferFadeOut)
            attachments.add(attachment)
            attached.add(attachment.id)
            return attachment
        }

        override fun detach(attachment: BannerController.BannerHost.Attachment) {
            detachError?.let { throw it }
            detached.add((attachment as FakeAttachment).id)
        }

        fun attachmentFor(id: String): FakeAttachment? =
            attachments.firstOrNull { it.id == id }
    }

    private class FakeAttachment(
        val id: String,
        private val deferFadeOut: Boolean,
    ) : BannerController.BannerHost.Attachment {
        var fadedIn = false
            private set
        private var pendingFadeOut: (() -> Unit)? = null

        override fun fadeIn() {
            fadedIn = true
        }

        override fun fadeOut(onDone: () -> Unit) {
            if (deferFadeOut) {
                pendingFadeOut = onDone
            } else {
                onDone()
            }
        }

        /** Simulates the fade animation finishing later. */
        fun completeFadeOut() {
            pendingFadeOut?.invoke()
            pendingFadeOut = null
        }
    }

    /** Deterministic scheduler: delayed work runs only when time advances. */
    private class ManualScheduler(var ownerThread: Boolean = true) : BannerController.Scheduler {

        class Task(val dueAt: Long, val action: () -> Unit) {
            var cancelled = false
            var fired = false
        }

        var postCount = 0
            private set
        val delayed = mutableListOf<Task>()
        private var now = 0L

        override fun isOwnerThread(): Boolean = ownerThread

        override fun post(action: () -> Unit) {
            postCount += 1
            action()
        }

        override fun postDelayed(delayMs: Long, action: () -> Unit): BannerController.Cancelable {
            val task = Task(now + delayMs, action)
            delayed.add(task)
            return object : BannerController.Cancelable {
                override fun cancel() {
                    task.cancelled = true
                }
            }
        }

        /** Fires every non-cancelled task whose time has come, in order. */
        fun advance(ms: Long) {
            now += ms
            val due = delayed.filter { !it.cancelled && !it.fired && it.dueAt <= now }
            for (task in due) {
                task.fired = true
                task.action()
            }
        }
    }

    private val host = RecordingHost()
    private val scheduler = ManualScheduler()

    @Test
    fun attachesOneBannerWithTheDefaultDuration() {
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("Hi", "One"))

        assertEquals(listOf("Hi/One"), host.attached)
        assertTrue(host.attachmentFor("Hi/One")!!.fadedIn)
        assertEquals(1, scheduler.delayed.size)
        assertEquals(BannerController.DEFAULT_DURATION_MS, scheduler.delayed[0].dueAt)
        assertTrue(controller.isShowing)
    }

    @Test
    fun aNewMessageReplacesTheExistingBannerInsteadOfStacking() {
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("One", "first"))
        assertTrue(controller.show("Two", "second"))

        assertEquals(listOf("One/first", "Two/second"), host.attached)
        assertEquals(listOf("One/first"), host.detached)
        assertTrue(controller.isShowing)
    }

    @Test
    fun autoDismissesAfterTheDuration() {
        val controller = BannerController(host, scheduler)
        assertTrue(controller.show("Hi", "One"))

        scheduler.advance(BannerController.DEFAULT_DURATION_MS - 1)
        assertTrue("Banner must still be visible just before the duration", host.detached.isEmpty())

        scheduler.advance(1)
        assertEquals(listOf("Hi/One"), host.detached)
        assertFalse(controller.isShowing)
    }

    @Test
    fun rapidConsecutiveMessagesKeepOnlyTheLatestBanner() {
        val controller = BannerController(host, scheduler)

        for (i in 1..5) {
            assertTrue(controller.show("T$i", "M$i"))
        }

        assertEquals(5, host.attached.size)
        assertEquals(
            "Every earlier banner was replaced",
            listOf("T1/M1", "T2/M2", "T3/M3", "T4/M4"),
            host.detached,
        )
        assertTrue(controller.isShowing)

        scheduler.advance(BannerController.DEFAULT_DURATION_MS)
        assertEquals(5, host.detached.size)
        assertFalse(controller.isShowing)
    }

    @Test
    fun staleAutoDismissNeverRemovesANewerBanner() {
        val controller = BannerController(host, scheduler)
        assertTrue(controller.show("A", "a"))
        val firstTask = scheduler.delayed[0]

        assertTrue(controller.show("B", "b"))

        // Simulate the race where the first dismissal was already dequeued
        // and runs even though it was cancelled.
        firstTask.action()

        assertEquals(listOf("A/a"), host.detached)
        assertTrue("The newer banner must survive the stale dismissal", controller.isShowing)

        scheduler.advance(BannerController.DEFAULT_DURATION_MS)
        assertEquals(listOf("A/a", "B/b"), host.detached)
        assertFalse(controller.isShowing)
    }

    @Test
    fun staleFadeOutCompletionDoesNotDetachANewerBanner() {
        host.deferFadeOut = true
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("A", "a"))
        scheduler.advance(BannerController.DEFAULT_DURATION_MS) // A starts fading out
        assertTrue(controller.show("B", "b")) // B replaces A mid-fade
        host.attachmentFor("A/a")!!.completeFadeOut() // A's fade finishes late

        assertEquals(listOf("A/a"), host.detached)
        assertTrue("A late fade-out callback must not remove B", controller.isShowing)
    }

    @Test
    fun returnsFalseAndRecordsTheErrorWhenTheWindowCannotBeAdded() {
        host.attachError = IllegalStateException("window type rejected by firmware")
        val controller = BannerController(host, scheduler)

        assertFalse(controller.show("Hi", "One"))

        assertFalse(controller.isShowing)
        assertNotNull(controller.lastError)
        assertTrue(controller.lastError!!.contains("window type rejected by firmware"))
    }

    @Test
    fun survivesDetachFailures() {
        host.detachError = IllegalArgumentException("View not attached to window manager")
        val controller = BannerController(host, scheduler)
        assertTrue(controller.show("Hi", "One"))

        scheduler.advance(BannerController.DEFAULT_DURATION_MS)

        assertFalse(controller.isShowing)
        assertTrue(
            "The detach failure is recorded for diagnostics",
            controller.lastError!!.contains("window remove failed"),
        )
    }

    @Test
    fun dismissRemovesTheAttachedBanner() {
        val controller = BannerController(host, scheduler)
        assertTrue(controller.show("Hi", "One"))

        controller.dismiss()

        assertEquals(listOf("Hi/One"), host.detached)
        assertFalse(controller.isShowing)
    }

    @Test
    fun dismissWithoutABannerIsSafe() {
        val controller = BannerController(host, scheduler)

        controller.dismiss()

        assertTrue(host.detached.isEmpty())
        assertFalse(controller.isShowing)
    }

    @Test
    fun clampsExtremeDurations() {
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("A", "a", durationMs = 10))
        assertEquals(BannerController.MIN_DURATION_MS, scheduler.delayed[0].dueAt)

        assertTrue(controller.show("B", "b", durationMs = 60_000))
        assertEquals(BannerController.MAX_DURATION_MS, scheduler.delayed[1].dueAt)
    }

    @Test
    fun notifiesWhenTheBannerIsDismissedByItsTimeout() {
        val controller = BannerController(host, scheduler)
        var dismissed = 0
        controller.onDismissed = { dismissed += 1 }

        assertTrue(controller.show("A", "a"))
        assertTrue(controller.show("B", "b"))

        scheduler.advance(BannerController.DEFAULT_DURATION_MS)

        // Only B's own timeout counts; A was replaced, not dismissed.
        assertEquals(1, dismissed)
        assertFalse(controller.isShowing)
    }

    @Test
    fun showFromAnotherThreadGoesThroughTheScheduler() {
        scheduler.ownerThread = false
        val controller = BannerController(host, scheduler)

        assertTrue(controller.show("Hi", "One"))

        assertEquals("The attempt was marshalled through post()", 1, scheduler.postCount)
        assertTrue(controller.isShowing)
    }
}
