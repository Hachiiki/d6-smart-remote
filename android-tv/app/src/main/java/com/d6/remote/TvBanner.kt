package com.d6.remote

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.provider.Settings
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
 * Draws a message from the paired browser as an on-screen banner on top of
 * whatever the TV is showing (SYSTEM_ALERT_WINDOW).
 *
 * Why an overlay at all: posting a system Notification succeeds on every
 * firmware, but many D6-class sticks run uncertified Android TV builds whose
 * SystemUI simply never renders heads-up notifications — the message is
 * accepted by the OS and nothing is drawn. Drawing the banner ourselves is
 * the only delivery path that is guaranteed to be visible.
 *
 * The window is non-focusable and non-touchable, so it never steals D-pad
 * focus or blocks playback; it fades in, stays ten seconds, then fades out
 * and removes itself. All window operations happen on the main thread.
 */
class TvBanner(private val context: Context) {
    companion object {
        private const val SHOW_MS = 10_000L
        private const val FADE_IN_MS = 250L
        private const val FADE_OUT_MS = 450L

        // App palette (res/values/colors.xml).
        private const val COLOR_INK = 0xFF0B0F14.toInt()
        private const val COLOR_TEXT = 0xFFE6EDF3.toInt()
        private const val COLOR_MESSAGE = 0xFFC6D3DF.toInt()
        private const val COLOR_ACCENT = 0xFF38BDF8.toInt()
    }

    private val handler = Handler(Looper.getMainLooper())
    private var current: View? = null
    private var token = 0

    /** True when the user has allowed "Display over other apps" for D6 Remote. */
    fun canDraw(): Boolean = Settings.canDrawOverlays(context)

    /**
     * Tries to show the banner. Synchronous on purpose (called from the
     * command executor's worker thread) so the command result can honestly
     * say whether the message is on screen. Returns false when overlays are
     * not allowed or the window could not be added — the caller should then
     * fall back to a system notification.
     */
    fun tryShow(title: String, message: String): Boolean {
        if (!canDraw()) return false
        val latch = CountDownLatch(1)
        var added = false
        handler.post {
            added = try {
                showInternal(title, message)
            } catch (error: Exception) {
                // Some firmwares restrict overlays despite canDrawOverlays()
                // reporting true; fall back to the notification path.
                false
            }
            latch.countDown()
        }
        return try {
            latch.await(2, TimeUnit.SECONDS) && added
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
    }

    // ------------------------------------------------------------------
    // Main-thread internals
    // ------------------------------------------------------------------

    @MainThread
    private fun showInternal(title: String, message: String): Boolean {
        removeCurrent()

        val windowManager =
            context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val view = buildView(title, message)
        val density = context.resources.displayMetrics.density
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = (48 * density).toInt()
        }

        windowManager.addView(view, params)
        current = view
        token += 1
        val myToken = token

        view.alpha = 0f
        view.animate().alpha(1f).setDuration(FADE_IN_MS).start()

        handler.postDelayed(
            {
                if (token == myToken) fadeOut(view)
            },
            SHOW_MS,
        )
        return true
    }

    @MainThread
    private fun fadeOut(view: View) {
        view.animate()
            .alpha(0f)
            .setDuration(FADE_OUT_MS)
            .withEndAction { removeView(view) }
            .start()
    }

    @MainThread
    private fun removeCurrent() {
        current?.let { removeView(it) }
        current = null
    }

    @MainThread
    private fun removeView(view: View) {
        val windowManager =
            context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        try {
            windowManager.removeView(view)
        } catch (error: IllegalArgumentException) {
            // Already removed (e.g. by a replacement banner).
        }
        if (current === view) current = null
    }

    /** Dark glass banner matching the dashboard design: ink card, accent border. */
    @MainThread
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
