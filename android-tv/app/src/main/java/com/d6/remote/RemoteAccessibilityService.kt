package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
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
 * The service inspects the focus tree of the active window only; it never
 * reads or stores screen text.
 */
class RemoteAccessibilityService : AccessibilityService() {
    companion object {
        // Short enough that no launcher can read it as a long press
        // (the platform long-press timeout is ~400 ms).
        private const val TAP_MS = 48L

        @Volatile
        var instance: RemoteAccessibilityService? = null
            private set

        @Volatile
        var foregroundPackage: String? = null
            private set

        val isEnabled: Boolean
            get() = instance != null
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event?.packageName?.let { foregroundPackage = it.toString() }
    }

    override fun onInterrupt() {
        // No feedback is produced.
    }

    override fun onUnbind(intent: Intent): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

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
