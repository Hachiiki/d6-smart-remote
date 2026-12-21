package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

/**
 * The only non-root way for a third-party APK to send D-pad, Back and Home
 * globally is an enabled AccessibilityService. The service performs global
 * actions only; it does not read window content.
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
}
