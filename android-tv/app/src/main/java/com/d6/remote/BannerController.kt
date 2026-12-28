package com.d6.remote

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Single-slot banner lifecycle, deliberately free of Android types so the
 * replacement / auto-dismiss / rapid-message logic can be unit tested.
 * One controller drives both overlay delivery paths:
 *
 *  - the regular application overlay (TYPE_APPLICATION_OVERLAY via TvBanner)
 *  - the accessibility overlay (TYPE_ACCESSIBILITY_OVERLAY via
 *    RemoteAccessibilityService)
 *
 * Guarantees:
 *  - at most one banner is attached at any time; a new message replaces it
 *    instead of stacking windows;
 *  - auto-dismiss and fade-out completions are token-guarded, so a stale
 *    dismissal can never remove a newer banner (rapid consecutive messages
 *    are safe);
 *  - show() is synchronous (bounded wait) from any thread, so the command
 *    result can honestly say whether the message is on screen;
 *  - every window operation runs on the scheduler's thread (the main thread
 *    in production), so attachments never race each other.
 */
class BannerController(
    private val host: BannerHost,
    private val scheduler: Scheduler,
    private val defaultDurationMs: Long = DEFAULT_DURATION_MS,
) {
    /** Abstraction over the main-thread handler; faked in unit tests. */
    interface Scheduler {
        /** True when the current thread is the one that owns the windows. */
        fun isOwnerThread(): Boolean

        /** Runs [action] on the owner thread, or inline when already there. */
        fun post(action: () -> Unit)

        /** Schedules [action] after [delayMs]; the handle cancels it. */
        fun postDelayed(delayMs: Long, action: () -> Unit): Cancelable
    }

    interface Cancelable {
        fun cancel()
    }

    /** Abstraction over WindowManager plus the banner view. */
    interface BannerHost {
        /**
         * Builds and attaches a banner window. Throws when the window cannot
         * be added (overlay permission refused, window type unsupported by
         * the firmware, ...); it never fails silently.
         */
        fun attach(title: String, message: String): Attachment

        /** Removes the window; must tolerate being called twice. */
        fun detach(attachment: Attachment)

        /** An attached banner window that can animate. */
        interface Attachment {
            /** Fade-in; must not block. */
            fun fadeIn()

            /**
             * Fade-out, then [onDone] exactly once - including when the
             * animation is cancelled because the view was removed.
             */
            fun fadeOut(onDone: () -> Unit)
        }
    }

    companion object {
        /** Sensible default for TV viewing distance: 8 seconds on screen. */
        const val DEFAULT_DURATION_MS = 8_000L

        /** Clamps so one bad duration can never wedge the banner. */
        const val MIN_DURATION_MS = 1_000L
        const val MAX_DURATION_MS = 30_000L

        /** Upper bound for how long show() may block a calling thread. */
        const val ATTACH_TIMEOUT_MS = 2_000L

        /** Diagnostics strings are clamped so they stay readable. */
        private const val MAX_ERROR_LENGTH = 200
    }

    // Owner-thread-confined state; `current` is volatile so isShowing can be
    // read from the settings screen thread.
    @Volatile
    private var current: BannerHost.Attachment? = null

    private var token = 0L
    private var autoDismiss: Cancelable? = null

    /** Last attach/detach failure, for diagnostics. Never message content. */
    @Volatile
    var lastError: String? = null
        private set

    /**
     * Invoked (on the owner thread) when the banner is dismissed by its
     * own timeout — not when it is replaced by a newer message or torn
     * down with [dismiss]. Used for "message dismissed" diagnostics.
     */
    @Volatile
    var onDismissed: (() -> Unit)? = null

    /** Whether a banner is attached right now (approximate across threads). */
    val isShowing: Boolean
        get() = current != null

    /**
     * Attempts to show [title] / [message], replacing any banner already on
     * screen. Returns true only when the window was actually attached.
     */
    fun show(
        title: String,
        message: String,
        durationMs: Long = defaultDurationMs,
    ): Boolean {
        val duration = durationMs.coerceIn(MIN_DURATION_MS, MAX_DURATION_MS)
        val latch = CountDownLatch(1)
        var attached = false
        val attempt = {
            attached = try {
                attachOnOwner(title, message, duration)
            } catch (error: Exception) {
                record("attach crashed: ${describe(error)}")
                false
            }
            latch.countDown()
        }
        return if (scheduler.isOwnerThread()) {
            attempt()
            attached
        } else {
            scheduler.post(attempt)
            try {
                latch.await(ATTACH_TIMEOUT_MS, TimeUnit.MILLISECONDS) && attached
            } catch (error: InterruptedException) {
                Thread.currentThread().interrupt()
                false
            }
        }
    }

    /** Removes the banner immediately, if any. Safe to call repeatedly. */
    fun dismiss() {
        if (scheduler.isOwnerThread()) {
            detachOnOwner()
        } else {
            scheduler.post { detachOnOwner() }
        }
    }

    // ------------------------------------------------------------------
    // Owner-thread internals
    // ------------------------------------------------------------------

    private fun attachOnOwner(title: String, message: String, durationMs: Long): Boolean {
        detachOnOwner()

        val attachment = try {
            host.attach(title, message)
        } catch (error: Exception) {
            record("window add failed: ${describe(error)}")
            return false
        }

        current = attachment
        token += 1
        val myToken = token
        try {
            attachment.fadeIn()
        } catch (error: Exception) {
            // A firmware that cannot animate still gets a static banner.
        }

        autoDismiss = scheduler.postDelayed(durationMs) {
            // Token guard: if a newer message arrived meanwhile, this
            // delayed dismissal must do nothing at all.
            if (token == myToken) beginFadeOut(attachment, myToken)
        }
        return true
    }

    private fun beginFadeOut(attachment: BannerHost.Attachment, myToken: Long) {
        attachment.fadeOut {
            scheduler.post {
                // Second token guard: the fade may finish after a newer
                // message already replaced this banner.
                if (token == myToken) {
                    detachQuietly(attachment)
                    if (current === attachment) current = null
                    try {
                        onDismissed?.invoke()
                    } catch (error: Exception) {
                        // Diagnostics must never break the state machine.
                    }
                }
            }
        }
    }

    private fun detachOnOwner() {
        autoDismiss?.cancel()
        autoDismiss = null
        current?.let { detachQuietly(it) }
        current = null
        // Invalidate every in-flight dismissal callback.
        token += 1
    }

    private fun detachQuietly(attachment: BannerHost.Attachment) {
        try {
            host.detach(attachment)
        } catch (error: Exception) {
            record("window remove failed: ${describe(error)}")
        }
    }

    private fun record(error: String) {
        lastError = error.take(MAX_ERROR_LENGTH)
    }

    private fun describe(error: Exception): String =
        "${error.javaClass.simpleName}: ${error.message ?: "no message"}"
}
