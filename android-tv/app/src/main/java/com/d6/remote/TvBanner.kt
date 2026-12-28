package com.d6.remote

import android.content.Context
import android.provider.Settings
import android.util.Log
import android.view.WindowManager

/**
 * Draws a message from the paired browser as an on-screen banner on top of
 * whatever the TV is showing, using the regular application overlay window
 * (TYPE_APPLICATION_OVERLAY, requires the user to have allowed "Display over
 * other apps").
 *
 * Why an overlay at all: posting a system Notification succeeds on every
 * firmware, but many D6-class sticks run uncertified Android TV builds whose
 * SystemUI simply never renders heads-up notifications — the message is
 * accepted by the OS and nothing is drawn. Drawing the banner ourselves is
 * the only delivery path that is guaranteed to be visible.
 *
 * On firmware where the overlay permission screen does not exist at all (the
 * D6 reports "Overlay settings are not available on this device" and
 * Settings.canDrawOverlays() stays false forever), this path can never run;
 * TvNotifier then routes the message through the accessibility overlay
 * (RemoteAccessibilityService, TYPE_ACCESSIBILITY_OVERLAY — no permission
 * needed) and finally the system notification.
 *
 * The window is non-focusable and non-touchable, so it never steals D-pad
 * focus or blocks playback; it fades in, stays for the configured duration
 * (default 8 s), then fades out and removes itself. All window operations
 * happen on the main thread via BannerController, which also guarantees that
 * a new message replaces the previous banner and that a stale dismissal can
 * never remove a newer one.
 */
class TvBanner(private val context: Context) {

    private val controller = BannerController(
        host = WindowBannerHost(
            context = context,
            windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager,
            windowType = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        ),
        scheduler = MainThreadScheduler(),
    ).apply {
        onDismissed = { Log.i(TAG, "Application overlay banner dismissed after its duration") }
    }

    /** True when the user has allowed "Display over other apps" for D6 Remote. */
    fun canDraw(): Boolean = Settings.canDrawOverlays(context)

    /**
     * Tries to show the banner. Synchronous on purpose (called from the
     * command executor's worker thread) so the command result can honestly
     * say whether the message is on screen. Returns false when overlays are
     * not allowed or the window could not be added — the caller should then
     * try the accessibility overlay and fall back to a notification.
     */
    fun tryShow(
        title: String,
        message: String,
        durationMs: Long = BannerController.DEFAULT_DURATION_MS,
    ): Boolean {
        if (!canDraw()) return false
        return controller.show(title, message, durationMs)
    }

    /** Last window failure for diagnostics; never contains message text. */
    val lastError: String?
        get() = controller.lastError

    private companion object {
        const val TAG = "D6Banner"
    }
}
