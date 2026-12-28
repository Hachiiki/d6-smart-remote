package com.d6.remote

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.MainThread
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The two window operations a banner needs. The real WindowManager is
 * wrapped by [WindowManagerHost]; unit tests provide a fake so the window
 * lifecycle logic runs on the JVM.
 */
interface BannerWindowHost {
    fun addView(view: View, params: WindowManager.LayoutParams)

    fun removeView(view: View)
}

/** Production adapter over the real WindowManager. */
class WindowManagerHost(private val manager: WindowManager) : BannerWindowHost {
    override fun addView(view: View, params: WindowManager.LayoutParams) {
        manager.addView(view, params)
    }

    override fun removeView(view: View) {
        manager.removeView(view)
    }
}

/**
 * Runs banner actions on the thread that owns the windows (the main thread
 * in production). Unit tests substitute a manual clock.
 */
interface BannerScheduler {
    fun post(action: () -> Unit)

    fun postDelayed(delayMs: Long, action: () -> Unit)
}

/** Production adapter over a main-thread Handler. */
class HandlerScheduler(private val handler: Handler) : BannerScheduler {
    override fun post(action: () -> Unit) {
        handler.post(action)
    }

    override fun postDelayed(delayMs: Long, action: () -> Unit) {
        handler.postDelayed(action, delayMs)
    }
}

/**
 * Builds and transitions the banner view. [TvBannerPresenter] draws the dark
 * glass card; unit tests provide a plain view factory so the controller's
 * lifecycle logic can be verified without Android rendering.
 */
interface BannerPresenter {
    fun buildView(title: String, message: String): View

    /** Called after the window was attached. */
    fun onShown(view: View) {}

    /**
     * Called when the banner should disappear. MUST call [onGone] once the
     * view can be removed from its window (after the fade in production).
     */
    fun onDismiss(view: View, onGone: () -> Unit) {
        onGone()
    }
}

/** Controller events, wired to logging and diagnostics by the caller. */
sealed class BannerEvent {
    /** The banner window was attached. */
    object Shown : BannerEvent()

    /** The banner was auto-dismissed after its duration. */
    object Dismissed : BannerEvent()

    /** The window could not be attached (permission, firmware, ...). */
    data class AttachFailed(val error: String?) : BannerEvent()
}

/**
 * Owns the banner window lifecycle for one overlay type: attach, replace,
 * auto-dismiss and teardown. Used both for the regular application overlay
 * (TYPE_APPLICATION_OVERLAY via [TvBanner]) and for the accessibility
 * overlay (TYPE_ACCESSIBILITY_OVERLAY via [RemoteAccessibilityService]).
 *
 * Rules honoured here:
 *  - A new message REPLACES the current banner; banners never stack.
 *  - Dismissal callbacks are token-checked, so a stale timer can never
 *    remove a newer message.
 *  - tryShow is synchronous: it returns true only after the window was
 *    really attached, so the command result can be honest. It returns
 *    false when the attach was refused (blocked permission, OEM firmware,
 *    service gone) and the caller falls back.
 *  - All window operations run on the scheduler (main) thread; a later
 *    dismissAll() during service teardown detaches everything.
 *
 * The window is FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE, so it never steals
 * D-pad focus, blocks touches, or interferes with the app underneath.
 */
class OverlayBannerController(
    private val windowType: Int,
    private val host: BannerWindowHost,
    private val scheduler: BannerScheduler,
    private val presenter: BannerPresenter,
    private val topOffsetPx: Int,
    private val defaultDurationMs: Long = DEFAULT_DURATION_MS,
    private val onEvent: (BannerEvent) -> Unit = {},
) {
    companion object {
        /** Sensible default: long enough to read, short enough not to annoy. */
        const val DEFAULT_DURATION_MS = 8_000L

        /** Upper bound for how long tryShow blocks the calling worker. */
        private const val ATTACH_TIMEOUT_MS = 2_000L
    }

    private val lock = Any()

    @Volatile
    private var current: View? = null

    private var token = 0

    /** True while a banner is attached to a window. */
    val isShowing: Boolean
        get() = current != null

    fun tryShow(title: String, message: String): Boolean =
        tryShow(title, message, defaultDurationMs)

    /**
     * Tries to attach the banner, replacing any banner already showing.
     * Safe to call from a worker thread; blocks until the attach succeeded
     * or failed (at most ~2 s).
     */
    fun tryShow(title: String, message: String, durationMs: Long): Boolean {
        val latch = CountDownLatch(1)
        var added = false
        scheduler.post {
            try {
                added = showInternal(title, message, durationMs)
            } catch (error: Exception) {
                // Unexpected failure while attaching (view construction, dead
                // window token, ...): report failure so the caller falls
                // back instead of pretending the message is on screen.
                added = false
            } finally {
                latch.countDown()
            }
        }
        return try {
            latch.await(ATTACH_TIMEOUT_MS, TimeUnit.MILLISECONDS) && added
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
    }

    /**
     * Removes any attached banner immediately and invalidates pending
     * dismissal timers. Idempotent; used when the accessibility service is
     * unbound or destroyed so no window outlives the service.
     */
    fun dismissAll() {
        scheduler.post {
            synchronized(lock) {
                token += 1
                removeCurrentLocked()
            }
        }
    }

    // ------------------------------------------------------------------
    // Scheduler (main) thread internals
    // ------------------------------------------------------------------

    private fun showInternal(title: String, message: String, durationMs: Long): Boolean {
        // Explicit field assignment (rather than the 5-arg constructor) keeps
        // this constructable in JVM unit tests, where the android.jar
        // constructors are stubs; behaviour on a device is identical.
        val params = WindowManager.LayoutParams().apply {
            width = WindowManager.LayoutParams.WRAP_CONTENT
            height = WindowManager.LayoutParams.WRAP_CONTENT
            type = windowType
            flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
            format = PixelFormat.TRANSLUCENT
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = topOffsetPx
        }

        val view = presenter.buildView(title, message)
        val myToken: Int
        synchronized(lock) {
            // A new message replaces the previous banner instead of stacking.
            removeCurrentLocked()
            try {
                host.addView(view, params)
            } catch (error: Exception) {
                // Some firmwares refuse overlay windows even when the
                // permission/service says they should work; report honestly
                // so the caller can fall back.
                onEvent(
                    BannerEvent.AttachFailed(
                        error.message ?: error.javaClass.simpleName,
                    ),
                )
                return false
            }
            token += 1
            myToken = token
            current = view
        }
        onEvent(BannerEvent.Shown)
        presenter.onShown(view)

        scheduler.postDelayed(durationMs) {
            val dismissView: View? = synchronized(lock) {
                if (token != myToken) {
                    // A newer message replaced this banner (or dismissAll
                    // ran). Do nothing so the newer banner stays up.
                    null
                } else {
                    current = null
                    view
                }
            }
            if (dismissView == null) return@postDelayed
            onEvent(BannerEvent.Dismissed)
            presenter.onDismiss(dismissView) {
                synchronized(lock) {
                    try {
                        host.removeView(dismissView)
                    } catch (error: IllegalArgumentException) {
                        // Already detached (e.g. replaced mid-fade).
                    }
                    if (current === dismissView) current = null
                }
            }
        }
        return true
    }

    private fun removeCurrentLocked() {
        val view = current ?: return
        current = null
        try {
            host.removeView(view)
        } catch (error: IllegalArgumentException) {
            // Already detached — e.g. the system removed accessibility
            // overlay windows when the service was toggled off.
        }
    }
}

/**
 * The on-screen look of a message banner, shared by the regular application
 * overlay and the accessibility overlay: dark glass card, rounded corners,
 * white title, soft-white wrapping message, accent footer. Fade in/out only
 * — no other animation, nothing that could disturb playback.
 */
class TvBannerPresenter(private val context: Context) : BannerPresenter {
    companion object {
        private const val FADE_IN_MS = 250L
        private const val FADE_OUT_MS = 450L

        // App palette (res/values/colors.xml).
        private const val COLOR_TEXT = 0xFFE6EDF3.toInt()
        private const val COLOR_MESSAGE = 0xFFC6D3DF.toInt()
        private const val COLOR_ACCENT = 0xFF38BDF8.toInt()
    }

    override fun buildView(title: String, message: String): View {
        val density = context.resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(28), dp(20), dp(28), dp(18))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18).toFloat()
                setColor(Color.argb(0xF2, 0x0B, 0x0F, 0x14))
                setStroke(dp(1), Color.argb(0x88, 0x38, 0xBD, 0xF8))
            }
        }

        val maxTextWidthPx = (context.resources.displayMetrics.widthPixels * 0.55f).toInt()

        val titleView = TextView(context).apply {
            text = title
            setTextColor(COLOR_TEXT)
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setMaxWidth(maxTextWidthPx)
        }

        val messageView = TextView(context).apply {
            text = message
            setTextColor(COLOR_MESSAGE)
            textSize = 16f
            setLineSpacing(dp(3).toFloat(), 1f)
            maxLines = 5
            ellipsize = TextUtils.TruncateAt.END
            setMaxWidth(maxTextWidthPx)
        }

        val footerView = TextView(context).apply {
            text = context.getString(R.string.app_name)
            setTextColor(COLOR_ACCENT)
            textSize = 11f
            letterSpacing = 0.1f
            typeface = Typeface.DEFAULT_BOLD
        }

        root.addView(titleView)
        root.addView(
            messageView,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(6) },
        )
        root.addView(
            footerView,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(14) },
        )
        return root
    }

    @MainThread
    override fun onShown(view: View) {
        view.alpha = 0f
        view.animate().alpha(1f).setDuration(FADE_IN_MS).start()
    }

    @MainThread
    override fun onDismiss(view: View, onGone: () -> Unit) {
        view.animate()
            .alpha(0f)
            .setDuration(FADE_OUT_MS)
            .withEndAction { onGone() }
            .start()
    }
}

/** dp -> px helper for code-built UI. */
fun dpToPx(context: Context, value: Int): Int =
    (value * context.resources.displayMetrics.density).toInt()
