package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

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

    /** OK / Select: click whatever currently holds the input focus. */
    fun activate(): NavResult {
        val root = awaitRoot() ?: return NavResult.Failed(
            "NAV_NO_WINDOW",
            "No accessible window on screen right now",
        )
        val node = findFocusedNode(root)
            ?: return NavResult.Failed(
                "NAV_NO_FOCUS",
                "Nothing is focused on screen to activate",
            )
        val clicked = try {
            node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        } catch (error: IllegalStateException) {
            false
        }
        if (!clicked) {
            return NavResult.Failed(
                "ACTION_FAILED",
                "The focused item did not accept the click",
            )
        }
        return NavResult.Accepted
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
