package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.util.Log
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The only non-root way for a third-party APK to send Back and Home globally
 * is an enabled AccessibilityService (performGlobalAction). D-pad moves work
 * that way only on Android 13+ (GLOBAL_ACTION_DPAD_*); on older firmwares —
 * which is what most D6-class sticks run — directions are driven through the
 * accessibility node tree: find the input-focused item, ask it for the next
 * focusable item in the requested direction, and move the input focus there.
 * OK is ACTION_CLICK on the focused item.
 *
 * Since the accessibility-overlay feature, the service has a second job:
 * it hosts the TV message banner in a TYPE_ACCESSIBILITY_OVERLAY window.
 * On firmware whose "Display over other apps" settings screen does not exist
 * (the D6 reports "Overlay settings are not available on this device", so
 * Settings.canDrawOverlays() is permanently false), this is the only way to
 * draw a banner over other applications. The overlay window needs no extra
 * permission: the user's consent is enabling this service in Accessibility
 * settings, which D6 Remote requires anyway for navigation. The window is
 * non-focusable and non-touchable, so it never interferes with D-pad
 * navigation, the remote control, or the app underneath.
 *
 * The service inspects the focus tree of the active window only; it never
 * reads or stores screen text. Banner windows are removed in onUnbind and
 * onDestroy so no view outlives the service.
 */
class RemoteAccessibilityService : AccessibilityService() {
    companion object {
        // Short enough that no launcher can read it as a long press
        // (the platform long-press timeout is ~400 ms).
        private const val TAP_MS = 48L

        private const val TAG = "D6Accessibility"

        @Volatile
        var instance: RemoteAccessibilityService? = null
            private set

        @Volatile
        var foregroundPackage: String? = null
            private set

        val isEnabled: Boolean
            get() = instance != null

        /**
         * True when the service is connected AND its overlay banner is
         * initialized — the honest answer to "can this firmware host an
         * accessibility overlay?". It still does not guarantee that a
         * specific window will be accepted; every display attempt is
         * verified individually and falls back if it fails.
         */
        val isOverlayAvailable: Boolean
            get() = instance?.banner != null

        /**
         * Shows a banner through TYPE_ACCESSIBILITY_OVERLAY. Returns false
         * when the service is not connected or the firmware refused the
         * window — the caller (TvNotifier) then falls back to the
         * notification path.
         */
        fun showBanner(
            title: String,
            message: String,
            durationMs: Long = BannerController.DEFAULT_DURATION_MS,
        ): Boolean = instance?.showBannerInternal(title, message, durationMs) ?: false

        /** Removes the banner immediately (also used on service teardown). */
        fun dismissBanner() {
            instance?.detachBanner()
        }
    }

    /** Created in onServiceConnected; null when the overlay is unavailable. */
    private var banner: BannerController? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        banner = createBanner()
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = true, overlayReady = banner != null)
        if (banner != null) {
            Log.i(TAG, "Service connected; accessibility overlay banner ready")
        } else {
            Log.w(TAG, "Service connected, but the accessibility overlay banner is unavailable")
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event?.packageName?.let { foregroundPackage = it.toString() }
    }

    override fun onInterrupt() {
        // No feedback is produced.
    }

    override fun onUnbind(intent: Intent): Boolean {
        Log.i(TAG, "Service disconnected (unbind); removing any banner window")
        detachBanner()
        instance = null
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = false, overlayReady = false)
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        Log.i(TAG, "Service destroyed; removing any banner window")
        detachBanner()
        instance = null
        OverlayDiagnostics.onAccessibilityServiceChanged(connected = false, overlayReady = false)
        super.onDestroy()
    }

    // ------------------------------------------------------------------
    // Accessibility overlay banner
    // ------------------------------------------------------------------

    /**
     * Attempts to display a banner via TYPE_ACCESSIBILITY_OVERLAY. Called on
     * the command executor's worker thread; BannerController marshals the
     * window operation to the main thread and reports honestly whether the
     * window was attached.
     */
    private fun showBannerInternal(title: String, message: String, durationMs: Long): Boolean {
        val controller = banner ?: return false
        val shown = controller.show(title, message, durationMs)
        if (shown) {
            Log.i(TAG, "Accessibility overlay attached for ${durationMs} ms")
        } else {
            val error = controller.lastError ?: "the window was refused without an error"
            OverlayDiagnostics.onOverlayError("accessibility overlay: $error")
            Log.w(TAG, "Accessibility overlay attach failed: $error")
        }
        return shown
    }

    /** Builds the banner controller; null when this firmware cannot host one. */
    private fun createBanner(): BannerController? {
        // A Service context has no getWindowManager() (that is an Activity
        // API); the service's own WindowManager, fetched by service name,
        // is the one that may add TYPE_ACCESSIBILITY_OVERLAY windows.
        val manager = try {
            getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        } catch (error: Exception) {
            Log.w(TAG, "WindowManager unavailable: ${error.javaClass.simpleName}")
            OverlayDiagnostics.onOverlayError("accessibility overlay: no WindowManager")
            return null
        }
        if (manager == null) {
            OverlayDiagnostics.onOverlayError("accessibility overlay: no WindowManager")
            return null
        }
        return BannerController(
            host = WindowBannerHost(
                context = this,
                windowManager = manager,
                windowType = WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            ),
            scheduler = MainThreadScheduler(),
        ).apply {
            onDismissed = { Log.i(TAG, "Accessibility overlay banner dismissed after its duration") }
        }
    }

    /** Removes any attached banner so no window outlives the service. */
    private fun detachBanner() {
        try {
            banner?.dismiss()
        } catch (error: Exception) {
            Log.w(TAG, "Banner detach failed: ${error.javaClass.simpleName}")
        }
        banner = null
    }

    // ------------------------------------------------------------------
    // Navigation (unchanged)
    // ------------------------------------------------------------------

    fun performGlobal(action: Int): Boolean = performGlobalAction(action)

    /**
     * Move the input focus one step in the given direction
     * (AccessibilityNodeInfo / View FOCUS_* constants).
     */
    fun navigate(direction: Int): NavResult {
        val root = awaitRoot() ?: return NavResult.Failed(
            "NAV_NO_WINDOW",
            "No accessible window on screen right now",
        )
        val source = findFocusedNode(root)
            ?: return NavResult.Failed(
                "NAV_NO_FOCUS",
                "Nothing is focused on screen; this app may not support D-pad moves",
            )

        val target = try {
            source.focusSearch(direction)
        } catch (error: IllegalStateException) {
            // The node was recycled (list scrolled/refreshed). One retry with a
            // fresh root is cheap and fixes the common race.
            val freshRoot = awaitRoot(retries = 2)
                ?: return NavResult.Failed("NAV_NO_WINDOW", "No accessible window on screen right now")
            val freshSource = findFocusedNode(freshRoot)
                ?: return NavResult.Failed("NAV_NO_FOCUS", "Nothing is focused on screen")
            try {
                freshSource.focusSearch(direction)
            } catch (retry: IllegalStateException) {
                null
            }
        }

        // focusSearch returns null at the edge of the tree, when no
        // neighbour is focusable. That is a normal edge press on a real
        // remote, so it is reported as success, not an error. A target that
        // already holds the focus simply accepts ACTION_FOCUS again.
        if (target == null) return NavResult.Edge

        val focused = try {
            target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        } catch (error: IllegalStateException) {
            false
        }
        if (!focused) {
            return NavResult.Failed(
                "ACTION_FAILED",
                "The app did not accept the focus change",
            )
        }
        return NavResult.Accepted
    }

    /**
     * OK / Select: click whatever currently holds the input focus.
     *
     * Never uses GLOBAL_ACTION_DPAD_CENTER — the synthetic DPAD_CENTER key
     * press it injects is read as a long press by several TV launchers
     * (see CommandExecutor). ACTION_CLICK is a semantic click and cannot
     * manifest as a long press.
     */
    fun activate(): NavResult {
        val root = awaitRoot() ?: return NavResult.Failed(
            "NAV_NO_WINDOW",
            "No accessible window on screen right now",
        )
        val focused = findFocusedNode(root)
            ?: return NavResult.Failed(
                "NAV_NO_FOCUS",
                "Nothing is focused on screen to activate",
            )

        // 1. Click the focused node itself.
        if (clickNode(focused)) return NavResult.Accepted

        // 2. Many screens put the input focus on a child view inside the real
        //    clickable card. Walk up and click the nearest clickable ancestor.
        var ancestor = parentOf(focused)
        var steps = 0
        while (ancestor != null && steps < 6) {
            if (ancestor.isClickable && clickNode(ancestor)) return NavResult.Accepted
            ancestor = parentOf(ancestor)
            steps += 1
        }

        // 3. Last resort, recommended by the Android docs for apps that do
        //    not implement ACTION_CLICK: a real touch tap on the centre of
        //    the focused node, deliberately short so it can never be read as
        //    a long press.
        if (tapCenter(focused)) return NavResult.Accepted

        return NavResult.Failed(
            "ACTION_FAILED",
            "The focused item did not accept the click",
        )
    }

    private fun clickNode(node: AccessibilityNodeInfo): Boolean = try {
        node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    } catch (error: IllegalStateException) {
        false
    }

    private fun parentOf(node: AccessibilityNodeInfo): AccessibilityNodeInfo? = try {
        node.parent
    } catch (error: IllegalStateException) {
        null
    }

    /** Dispatches a TAP_MS tap at the node's centre and waits for the result. */
    private fun tapCenter(node: AccessibilityNodeInfo): Boolean {
        val bounds = Rect()
        return try {
            node.getBoundsInScreen(bounds)
            if (bounds.isEmpty) return false
            val path = Path().apply {
                moveTo(bounds.exactCenterX(), bounds.exactCenterY())
            }
            val stroke = GestureDescription.StrokeDescription(path, 0, TAP_MS)
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            val done = CountDownLatch(1)
            var completed = false
            dispatchGesture(
                gesture,
                object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        completed = true
                        done.countDown()
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        completed = false
                        done.countDown()
                    }
                },
                null,
            )
            done.await(1, TimeUnit.SECONDS) && completed
        } catch (error: Exception) {
            false
        }
    }

    /**
     * Prefer the input focus (what the D-pad highlight sits on); fall back to
     * the accessibility focus (where TalkBack-style services are positioned).
     */
    private fun findFocusedNode(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        return try {
            root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                ?: root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)
        } catch (error: IllegalStateException) {
            null
        }
    }

    /** The active window can be null for a moment right after a transition. */
    private fun awaitRoot(retries: Int = 5, delayMs: Long = 60): AccessibilityNodeInfo? {
        repeat(retries) {
            rootInActiveWindow?.let { return it }
            Thread.sleep(delayMs)
        }
        return rootInActiveWindow
    }
}

/** Outcome of a node-based navigation or activation. */
sealed class NavResult {
    /** The focus moved (or the item was clicked). */
    object Accepted : NavResult()

    /** Nothing further in that direction; the press succeeded as a no-op. */
    object Edge : NavResult()

    /** Honest failure with a protocol result code. */
    data class Failed(val code: String, val message: String) : NavResult()
}
