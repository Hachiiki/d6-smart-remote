package com.d6.remote

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Delivers a message from the paired browser to the TV screen.
 *
 * Delivery priority (see [OverlayDelivery]):
 * 1. Our own banner over the current app (TYPE_APPLICATION_OVERLAY), when
 *    "Display over other apps" is allowed.
 * 2. An accessibility overlay banner (TYPE_ACCESSIBILITY_OVERLAY) drawn by
 *    the enabled D6 Remote Control accessibility service — the only overlay
 *    path on firmware like the D6 Android 12 build, whose settings lack the
 *    "Display over other apps" screen entirely.
 * 3. A system heads-up notification fallback (works on certified Android
 *    TV; some uncertified sticks never render it).
 *
 * Every result message says honestly which path was taken; an overlay path
 * that succeeds suppresses the notification fallback.
 */
class TvNotifier(private val context: Context) {
    companion object {
        private const val CHANNEL_ID = "d6_remote_messages"
        private const val BASE_NOTIFICATION_ID = 5100

        @Volatile
        private var nextId: Int = BASE_NOTIFICATION_ID
    }

    private val banner = TvBanner(context)
    private val powerManager =
        context.getSystemService(Context.POWER_SERVICE) as PowerManager

    /** The regular application-overlay path (needs the user's overlay grant). */
    private val appOverlayPath = object : OverlayCandidate {
        override val isAvailable: Boolean
            get() = banner.canDraw()

        override fun tryShow(title: String, message: String): Boolean =
            banner.tryShow(title, message)
    }

    /** The accessibility-overlay path (needs the enabled accessibility service). */
    private val accessibilityOverlayPath = object : OverlayCandidate {
        override val isAvailable: Boolean
            get() = RemoteAccessibilityService.instance != null

        override fun tryShow(title: String, message: String): Boolean =
            RemoteAccessibilityService.tryShowOverlayBanner(title, message)
    }

    /**
     * Posts the message or fails honestly with a protocol result code.
     * Returns the delivery outcome (including which path was taken) so the
     * caller can record it in the message history; throws CommandException
     * when every path failed.
     */
    fun show(title: String, message: String): DeliveryOutcome {
        // Never log message CONTENT — only lengths and the delivery decision.
        OverlayLog.i(
            "Message received (title ${title.length} chars, " +
                "message ${message.length} chars)",
        )
        val outcome = OverlayDelivery.deliver(
            title = title,
            message = message,
            screenOn = powerManager.isInteractive,
            appOverlay = appOverlayPath,
            accessibilityOverlay = accessibilityOverlayPath,
            postNotification = { postNotification(title, message) },
            log = { text -> OverlayLog.i(text) },
        )
        return outcome
    }

    /**
     * Posts the system notification. Throws CommandException with
     * NOTIFICATION_BLOCKED when Android would silently drop it.
     */
    private fun postNotification(title: String, message: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw CommandException(
                "NOTIFICATION_BLOCKED",
                "The D6 Remote app does not have notification permission; grant it on the TV",
            )
        }
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) {
            throw CommandException(
                "NOTIFICATION_BLOCKED",
                "Notifications are turned off for D6 Remote on the TV",
            )
        }

        createChannel(manager)
        val id = synchronized(this) {
            nextId = if (nextId >= BASE_NOTIFICATION_ID + 100) BASE_NOTIFICATION_ID else nextId + 1
            nextId
        }

        val openApp = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_remote)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(openApp)
            .setAutoCancel(true)
            .setTimeoutAfter(60_000)
            .build()

        try {
            manager.notify(id, notification)
        } catch (error: SecurityException) {
            throw CommandException(
                "NOTIFICATION_BLOCKED",
                "Android refused to show the notification: ${error.message}",
            )
        }
    }

    private fun createChannel(manager: NotificationManagerCompat) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.messages_channel),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.messages_channel_description)
            enableLights(true)
            setShowBadge(true)
        }
        manager.createNotificationChannel(channel)
    }
}
