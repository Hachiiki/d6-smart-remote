package com.d6.remote

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.WindowManager

/**
 * Draws a message from the paired browser as an on-screen banner on top of
 * whatever the TV is showing, using the regular application overlay
 * (SYSTEM_ALERT_WINDOW / TYPE_APPLICATION_OVERLAY).
 *
 * Why an overlay at all: posting a system Notification succeeds on every
 * firmware, but many D6-class sticks run uncertified Android TV builds whose
 * SystemUI simply never renders heads-up notifications — the message is
 * accepted by the OS and nothing is drawn. Drawing the banner ourselves is
 * the only delivery path that is guaranteed to be visible.
 *
 * All window lifecycle logic (replacement, token-checked auto-dismissal,
 * honest attach results) lives in the shared [OverlayBannerController],
 * which is also used by [RemoteAccessibilityService] for the
 * TYPE_ACCESSIBILITY_OVERLAY path on firmware where the "Display over other
 * apps" permission screen does not exist.
 *
 * The window is non-focusable and non-touchable, so it never steals D-pad
 * focus or blocks playback. All window operations happen on the main thread.
 */
class TvBanner(private val context: Context) {
    companion object {
        // Historical banner duration of the application-overlay path; kept
        // so existing behaviour does not change.
        private const val SHOW_MS = 10_000L

        private const val TOP_OFFSET_DP = 48
    }

    private val controller = OverlayBannerController(
        windowType = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        host = WindowManagerHost(
            context.getSystemService(Context.WINDOW_SERVICE) as WindowManager,
        ),
        scheduler = HandlerScheduler(Handler(Looper.getMainLooper())),
        presenter = TvBannerPresenter(context),
        topOffsetPx = dpToPx(context, TOP_OFFSET_DP),
        defaultDurationMs = SHOW_MS,
        onEvent = { event -> onOverlayEvent(event) },
    )

    /** True when the user has allowed "Display over other apps" for D6 Remote. */
    fun canDraw(): Boolean = Settings.canDrawOverlays(context)

    /**
     * Tries to show the banner. Synchronous on purpose (called from the
     * command executor's worker thread) so the command result can honestly
     * say whether the message is on screen. Returns false when overlays are
     * not allowed or the window could not be added — the caller should then
     * try the accessibility overlay and finally fall back to a notification.
     */
    fun tryShow(title: String, message: String): Boolean =
        canDraw() && controller.tryShow(title, message)

    private fun onOverlayEvent(event: BannerEvent) {
        when (event) {
            is BannerEvent.Shown ->
                OverlayLog.i("Application overlay banner attached")
            is BannerEvent.Dismissed ->
                OverlayLog.i("Application overlay banner dismissed")
            is BannerEvent.AttachFailed -> {
                OverlayDiagnostics.recordOverlayError(event.error)
                OverlayLog.w("Application overlay attach failed", event.error)
            }
        }
    }
}
