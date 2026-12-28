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

/**
 * Runs banner work on the main thread, which is the thread that owns
 * windows. BannerController receives this in production; unit tests use a
 * deterministic fake instead.
 */
class MainThreadScheduler(
    private val handler: Handler = Handler(Looper.getMainLooper()),
) : BannerController.Scheduler {
    override fun isOwnerThread(): Boolean = Looper.myLooper() == handler.looper

    override fun post(action: () -> Unit) {
        handler.post(Runnable { action() })
    }

    override fun postDelayed(delayMs: Long, action: () -> Unit): BannerController.Cancelable {
        val runnable = Runnable { action() }
        handler.postDelayed(runnable, delayMs)
        return object : BannerController.Cancelable {
            override fun cancel() {
                handler.removeCallbacks(runnable)
            }
        }
    }
}

/**
 * Pure window configuration for a banner, separated from
 * [WindowManager.LayoutParams] so the window rules (type, flags, position)
 * can be unit tested without Android.
 */
data class OverlayWindowSpec(
    val windowType: Int,
    val flags: Int,
    val width: Int,
    val height: Int,
    val format: Int,
    val gravity: Int,
    val yPx: Int,
)

object OverlayWindows {
    /** Distance from the top of the screen to the banner, in dp. */
    const val TOP_OFFSET_DP = 48

    fun spec(windowType: Int, density: Float): OverlayWindowSpec = OverlayWindowSpec(
        windowType = windowType,
        // Non-focusable + non-touchable: the banner can never steal D-pad
        // focus, swallow remote-control presses, or block the app beneath.
        flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
        width = WindowManager.LayoutParams.WRAP_CONTENT,
        height = WindowManager.LayoutParams.WRAP_CONTENT,
        format = PixelFormat.TRANSLUCENT,
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL,
        yPx = (TOP_OFFSET_DP * density).toInt(),
    )

    fun layoutParams(spec: OverlayWindowSpec): WindowManager.LayoutParams =
        WindowManager.LayoutParams(
            spec.width,
            spec.height,
            spec.windowType,
            spec.flags,
            spec.format,
        ).apply {
            gravity = spec.gravity
            y = spec.yPx
        }
}

/**
 * Attaches banner views to a WindowManager using a caller-chosen window
 * type: TYPE_APPLICATION_OVERLAY for the regular path (TvBanner) and
 * TYPE_ACCESSIBILITY_OVERLAY for the accessibility path
 * (RemoteAccessibilityService). The visuals come from BannerViewBuilder, so
 * every delivery path draws the identical banner.
 */
class WindowBannerHost(
    private val context: Context,
    private val windowManager: WindowManager,
    private val windowType: Int,
) : BannerController.BannerHost {

    override fun attach(title: String, message: String): BannerController.BannerHost.Attachment {
        val view = BannerViewBuilder.build(context, title, message)
        val density = context.resources.displayMetrics.density
        val params = OverlayWindows.layoutParams(OverlayWindows.spec(windowType, density))
        windowManager.addView(view, params)
        return ViewAttachment(view, windowManager)
    }

    override fun detach(attachment: BannerController.BannerHost.Attachment) {
        (attachment as? ViewAttachment)?.removeFromWindow()
    }

    private class ViewAttachment(
        private val view: View,
        private val windowManager: WindowManager,
    ) : BannerController.BannerHost.Attachment {

        override fun fadeIn() {
            view.alpha = 0f
            view.animate().alpha(1f).setDuration(FADE_IN_MS).start()
        }

        override fun fadeOut(onDone: () -> Unit) {
            view.animate()
                .alpha(0f)
                .setDuration(FADE_OUT_MS)
                // withEndAction also runs when the animation is cancelled
                // (for example because the view was removed), so onDone is
                // invoked exactly once in every case.
                .withEndAction { onDone() }
                .start()
        }

        fun removeFromWindow() {
            try {
                windowManager.removeView(view)
            } catch (error: IllegalArgumentException) {
                // Already removed (replaced, or the owning service is gone).
            }
        }
    }

    private companion object {
        const val FADE_IN_MS = 250L
        const val FADE_OUT_MS = 450L
    }
}

/**
 * Builds the dark-glass banner card shared by every delivery path: ink
 * background with rounded corners and an accent border, bold title, wrapped
 * message text clamped to a fraction of the screen width, and the app name
 * as a footer. Readable from normal TV viewing distance.
 */
object BannerViewBuilder {
    // App palette (res/values/colors.xml).
    private const val COLOR_INK = 0xFF0B0F14.toInt()
    private const val COLOR_TEXT = 0xFFE6EDF3.toInt()
    private const val COLOR_MESSAGE = 0xFFC6D3DF.toInt()
    private const val COLOR_ACCENT = 0xFF38BDF8.toInt()

    /** Long messages wrap at ~55% of the screen width instead of spanning it. */
    private const val MAX_WIDTH_FRACTION = 0.55f

    fun build(context: Context, title: String, message: String): View {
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

        val maxTextWidthPx =
            (context.resources.displayMetrics.widthPixels * MAX_WIDTH_FRACTION).toInt()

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
