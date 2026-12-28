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
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The banner delivery stack: everything needed to draw a message from the
 * paired browser as a real banner over whatever the TV is showing.
 *
 * There are two window paths and one fallback:
 *
 * 1. **App overlay** (`TYPE_APPLICATION_OVERLAY`) — the standard path, needs
 *    the user to allow "Display over other apps". Works on any certified
 *    firmware.
 * 2. **Accessibility overlay** (`TYPE_ACCESSIBILITY_OVERLAY`) — needs no
 *    extra permission; the user's consent is enabling the accessibility
 *    service in TV settings, which D6 Remote requires anyway for navigation.
 *    This is the only path on D6-class sticks whose firmware reports
 *    "Overlay settings are not available on this device" (so
 *    `Settings.canDrawOverlays()` is permanently false and the app-overlay
 *    path can never be granted).
 * 3. **System notification** — always attempted last; works on certified
 *    Android TV, may render nowhere on uncertified sticks.
 *
 * The order is decided by [MessageDeliveryPolicy] and executed by
 * [TvNotifier]; [RemoteAccessibilityService] drives path 2 through
 * [BannerController.show].
 *
 * Both window types use the same [OverlayWindowRules]: the banner window is
 * never focusable and never touchable, so it cannot steal D-pad focus,
 * intercept the remote, or block the app underneath.
 *
 * Everything that must be unit-testable is plain JVM Kotlin:
 * [BannerController] (lifecycle: replacement, auto-dismiss, rapid messages,
 * stale dismissals), [MessageDeliveryPolicy], [OverlayWindowRules] and
 * [OverlayDiagnostics]. Only [WindowBannerHost] and [MainThreadScheduler]
 * touch the Android framework.
 */

/** Which path delivered (or would deliver) a message to the TV screen. */
enum class DeliveryPath {
    /** Banner drawn with `TYPE_APPLICATION_OVERLAY` ("Display over other apps"). */
    APP_OVERLAY,

    /** Banner drawn with `TYPE_ACCESSIBILITY_OVERLAY` by the accessibility service. */
    ACCESSIBILITY_OVERLAY,

    /** System heads-up notification. */
    NOTIFICATION,
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/** Point-in-time view of [OverlayDiagnostics] for the app's status card. */
data class OverlayDiagnosticsSnapshot(
    /** Is the accessibility service connected right now? */
    val accessibilityServiceConnected: Boolean,
    /** Is it connected AND able to host an accessibility overlay banner? */
    val accessibilityOverlayReady: Boolean,
    /** Path that delivered the last message, null before the first one. */
    val lastDeliveryPath: DeliveryPath?,
    /** When the last message was delivered, null before the first one. */
    val lastDeliveryAt: Long?,
    /** Most recent overlay error, null when everything worked so far. */
    val lastError: String?,
)

/**
 * In-memory diagnostics for the banner delivery paths. Written from the
 * accessibility service, the notifier and the banner controller; read by
 * MainActivity's "Message delivery" card. Pure JVM, thread-safe, so the
 * behaviour is unit-tested without a device. Nothing here is persisted.
 */
object OverlayDiagnostics {
    private const val ERROR_HISTORY = 20

    private val lock = Any()
    private var serviceConnected = false
    private var overlayReady = false
    private var lastPath: DeliveryPath? = null
    private var lastPathAt: Long? = null
    private var lastError: String? = null
    private val errors = ArrayDeque<String>()

    /** Called by the accessibility service on connect/disconnect/teardown. */
    fun onAccessibilityServiceChanged(connected: Boolean, overlayReady: Boolean) {
        synchronized(lock) {
            serviceConnected = connected
            this.overlayReady = overlayReady
        }
    }

    /** Records why a window attach was refused (or the service is missing). */
    fun onOverlayError(message: String) {
        synchronized(lock) {
            lastError = message
            errors.addLast(message)
            while (errors.size > ERROR_HISTORY) errors.removeFirst()
        }
    }

    /** Records which path actually delivered the last message. */
    fun onBannerShown(path: DeliveryPath) {
        synchronized(lock) {
            lastPath = path
            lastPathAt = System.currentTimeMillis()
        }
    }

    fun snapshot(): OverlayDiagnosticsSnapshot = synchronized(lock) {
        OverlayDiagnosticsSnapshot(
            accessibilityServiceConnected = serviceConnected,
            accessibilityOverlayReady = overlayReady,
            lastDeliveryPath = lastPath,
            lastDeliveryAt = lastPathAt,
            lastError = lastError,
        )
    }

    /** Test hook: clears all recorded state. */
    fun reset() {
        synchronized(lock) {
            serviceConnected = false
            overlayReady = false
            lastPath = null
            lastPathAt = null
            lastError = null
            errors.clear()
        }
    }
}

// ---------------------------------------------------------------------------
// Scheduler abstraction (so the banner lifecycle is unit-testable)
// ---------------------------------------------------------------------------

/** A cancellable scheduled action. */
fun interface Cancellable {
    fun cancel()
}

/**
 * Runs actions for the banner controller. Production uses the main thread
 * (window operations must happen there); unit tests use a virtual clock.
 */
interface BannerScheduler {
    fun post(action: () -> Unit)

    /** Schedules [action] after [delayMs] and returns a handle to cancel it. */
    fun postDelayed(delayMs: Long, action: () -> Unit): Cancellable
}

/** [BannerScheduler] on the main looper — the production implementation. */
class MainThreadScheduler : BannerScheduler {
    private val handler = Handler(Looper.getMainLooper())

    override fun post(action: () -> Unit) {
        handler.post(action)
    }

    override fun postDelayed(delayMs: Long, action: () -> Unit): Cancellable {
        val runnable = Runnable(action)
        handler.postDelayed(runnable, delayMs)
        return Cancellable { handler.removeCallbacks(runnable) }
    }
}

// ---------------------------------------------------------------------------
// Banner controller (pure JVM — the lifecycle under unit test)
// ---------------------------------------------------------------------------

/** What a banner should show and for how long. */
data class BannerSpec(
    val title: String,
    val message: String,
    val durationMs: Long,
)

/**
 * The window side of a banner. Implemented by [WindowBannerHost]; faked in
 * unit tests. All methods may be called from any thread; implementations
 * marshal window work to the main thread themselves where needed.
 */
interface BannerHost {
    /**
     * Builds the banner view and adds its window. Any banner currently
     * showing is replaced. Returns false when this firmware refused the
     * window; [lastError] then says why.
     */
    fun show(banner: BannerSpec): Boolean

    /** Removes the banner window if present; safe to call repeatedly. */
    fun remove()

    /** Why the last [show] failed; null after a successful attach. */
    val lastError: String?
}

/**
 * Drives one banner window: attach, auto-dismiss, replacement of a still
 * showing banner, and teardown. Pure JVM, so the exact lifecycle promised in
 * the docs (rapid messages replace, stale dismissals are dropped, honest
 * attach results) is enforced by unit tests rather than hope.
 *
 * `show` is synchronous on purpose: the command executor's worker thread
 * calls it and reports honestly whether the message reached the screen. The
 * window work itself is marshalled through the [scheduler].
 */
class BannerController(
    private val host: BannerHost,
    private val scheduler: BannerScheduler,
) {
    companion object {
        /** Spec: banners dismiss themselves after 5–10 s. */
        const val DEFAULT_DURATION_MS = 7_000L

        /** How long a worker thread waits for the main thread to attach. */
        private const val ATTACH_TIMEOUT_MS = 2_000L
    }

    /** Invoked when the banner dismissed itself after its duration. */
    var onDismissed: (() -> Unit)? = null

    /** Why the last show failed, straight from the host. */
    val lastError: String?
        get() = host.lastError

    private val lock = Any()
    private var generation = 0
    private var pendingDismissal: Cancellable? = null

    /**
     * Shows (or replaces) the banner. Returns true only when the window was
     * actually attached; false means the caller should fall back.
     */
    fun show(
        title: String,
        message: String,
        durationMs: Long = DEFAULT_DURATION_MS,
    ): Boolean {
        val myGeneration = synchronized(lock) {
            generation += 1
            generation
        }
        cancelPendingDismissal()

        val latch = CountDownLatch(1)
        var attached = false
        scheduler.post {
            attached = try {
                host.show(BannerSpec(title, message, durationMs))
            } catch (error: Exception) {
                // A refused window must not take the caller down.
                false
            }
            latch.countDown()
        }
        val attachedInTime = try {
            latch.await(ATTACH_TIMEOUT_MS, TimeUnit.MILLISECONDS) && attached
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
        if (!attachedInTime) return false

        // Auto-dismiss. The generation check makes a dismissal that was
        // already scheduled for an older banner a no-op, so a rapid
        // succession of messages never removes the newest one.
        val dismissal = scheduler.postDelayed(durationMs) {
            val stillCurrent = synchronized(lock) { myGeneration == generation }
            if (stillCurrent) {
                host.remove()
                onDismissed?.invoke()
            }
        }
        synchronized(lock) { pendingDismissal = dismissal }
        return true
    }

    /** Removes the banner immediately and cancels any pending auto-dismiss. */
    fun dismiss() {
        synchronized(lock) { generation += 1 }
        cancelPendingDismissal()
        scheduler.post { host.remove() }
    }

    private fun cancelPendingDismissal() {
        val pending = synchronized(lock) { pendingDismissal }
        pending?.cancel()
        synchronized(lock) { pendingDismissal = null }
    }
}

// ---------------------------------------------------------------------------
// Window rules and delivery policy (pure JVM — unit-tested)
// ---------------------------------------------------------------------------

/**
 * The rules every banner window follows, in one testable place. The banner
 * must never interfere with the app underneath or the D-pad: the window is
 * not focusable and not touchable. Those flags are what makes drawing over
 * another app non-intrusive.
 */
object OverlayWindowRules {
    /** Never focusable, never touchable: no D-pad theft, no input blocking. */
    const val BANNER_FLAGS =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE

    /** The window type used for a delivery path. */
    fun windowTypeFor(path: DeliveryPath): Int = when (path) {
        DeliveryPath.APP_OVERLAY -> WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        DeliveryPath.ACCESSIBILITY_OVERLAY -> WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        DeliveryPath.NOTIFICATION -> error("Notifications are not window overlays")
    }

    /**
     * Which banner paths this firmware can host right now, best first
     * (app overlay first: it is the standard, less privileged mechanism).
     */
    fun bannerPathsAvailable(
        appOverlayAllowed: Boolean,
        accessibilityOverlayReady: Boolean,
    ): List<DeliveryPath> = buildList {
        if (appOverlayAllowed) add(DeliveryPath.APP_OVERLAY)
        if (accessibilityOverlayReady) add(DeliveryPath.ACCESSIBILITY_OVERLAY)
    }

    /** Spec: a banner shows itself for 5–10 seconds. */
    fun isBannerDurationAllowed(durationMs: Long): Boolean =
        durationMs in 5_000..10_000
}

/**
 * Decides in which order a message should be delivered, given what this
 * firmware can do right now. Pure JVM so the fallback behaviour is
 * unit-tested. The system notification is always the last resort; when the
 * screen is off a banner cannot be seen anyway, so only the notification
 * path is used.
 */
object MessageDeliveryPolicy {
    fun orderedPaths(
        screenOn: Boolean,
        appOverlayAllowed: Boolean,
        accessibilityOverlayReady: Boolean,
    ): List<DeliveryPath> {
        if (!screenOn) return listOf(DeliveryPath.NOTIFICATION)
        return OverlayWindowRules.bannerPathsAvailable(
            appOverlayAllowed,
            accessibilityOverlayReady,
        ) + DeliveryPath.NOTIFICATION
    }
}

// ---------------------------------------------------------------------------
// Window host (the Android side)
// ---------------------------------------------------------------------------

/**
 * [BannerHost] backed by a real [WindowManager]. Used twice: by
 * [RemoteAccessibilityService] with `TYPE_ACCESSIBILITY_OVERLAY`, and by
 * [TvNotifier] with `TYPE_APPLICATION_OVERLAY`. The view is the dark
 * translucent rounded banner from the dashboard design.
 *
 * A Service context has no `getWindowManager()` (that is an Activity API),
 * so the manager is passed in, fetched by service name by the caller.
 */
class WindowBannerHost(
    private val context: Context,
    private val windowManager: WindowManager,
    private val windowType: Int,
) : BannerHost {

    companion object {
        private const val FADE_IN_MS = 250L
        private const val FADE_OUT_MS = 450L

        // App palette (res/values/colors.xml).
        private const val COLOR_TEXT = 0xFFE6EDF3.toInt()
        private const val COLOR_MESSAGE = 0xFFC6D3DF.toInt()
        private const val COLOR_ACCENT = 0xFF38BDF8.toInt()
    }

    private val handler = Handler(Looper.getMainLooper())
    private var current: View? = null
    private var fading: View? = null

    override var lastError: String? = null
        private set

    override fun show(banner: BannerSpec): Boolean {
        return try {
            removeNow()
            val view = buildView(banner.title, banner.message)
            windowManager.addView(view, layoutParams())
            current = view
            view.alpha = 0f
            view.animate().alpha(1f).setDuration(FADE_IN_MS).start()
            lastError = null
            true
        } catch (error: Exception) {
            // Some firmwares refuse overlay windows for reasons Android does
            // not report until addView() — record honestly and fall back.
            lastError = "${error.javaClass.simpleName}: ${error.message}"
            false
        }
    }

    override fun remove() {
        handler.post { removeWithFade() }
    }

    /** Runs on the main thread (controller guarantees it, host makes sure). */
    private fun removeNow() {
        current?.let { removeView(it) }
        current = null
        fading?.let { removeView(it) }
        fading = null
    }

    @androidx.annotation.MainThread
    private fun removeWithFade() {
        val view = current ?: return
        current = null
        fading = view
        view.animate()
            .alpha(0f)
            .setDuration(FADE_OUT_MS)
            .withEndAction {
                removeView(view)
                if (fading === view) fading = null
            }
            .start()
    }

    private fun removeView(view: View) {
        try {
            windowManager.removeView(view)
        } catch (error: IllegalArgumentException) {
            // Already removed (e.g. by a replacement banner).
        } catch (error: Exception) {
            // The window/token is gone (service torn down); nothing to do.
        }
    }

    private fun layoutParams(): WindowManager.LayoutParams {
        val density = context.resources.displayMetrics.density
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            windowType,
            OverlayWindowRules.BANNER_FLAGS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = (48 * density).toInt()
        }
    }

    /** Dark glass banner matching the dashboard design: ink card, accent border. */
    private fun buildView(title: String, message: String): View {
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
}
