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
import android.provider.Settings
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Delivers a message from the paired browser to the TV screen, through the
 * first path this firmware can actually host (see [MessageDeliveryPolicy]):
 *
 * 1. on-screen banner via the regular app overlay ("Display over other
 *    apps" granted) — works on any certified firmware;
 * 2. on-screen banner via the accessibility overlay
 *    ([RemoteAccessibilityService] enabled) — no extra permission, and the
 *    only way on D6 firmware whose overlay settings screen does not exist;
 * 3. system notification — always possible, but many uncertified sticks
 *    never render heads-up notifications.
 *
 * Every step reports honestly: a banner path is only claimed when its window
 * really attached, and the result message says which path was taken. The
 * path that delivered is recorded in [OverlayDiagnostics] for the app's
 * "Message delivery" card. A successful banner never also posts a
 * notification (no duplicates).
 */
class TvNotifier(private val context: Context) {
    companion object {
        private const val CHANNEL_ID = "d6_remote_messages"
        private const val BASE_NOTIFICATION_ID = 5100

        @Volatile
        private var nextId: Int = BASE_NOTIFICATION_ID
    }

    private val powerManager =
        context.getSystemService(Context.POWER_SERVICE) as PowerManager

    /**
     * Banner through the regular app overlay. Built once; only used when
     * Settings.canDrawOverlays() is true (the policy guarantees that).
     */
    private val appOverlayBanner = BannerController(
        host = WindowBannerHost(
            context = context,
            windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager,
            windowType = OverlayWindowRules.windowTypeFor(DeliveryPath.APP_OVERLAY),
        ),
        scheduler = MainThreadScheduler(),
    )

    /** Posts the message or fails honestly with a protocol result code. */
    fun show(title: String, message: String): CommandResultPayload {
        val screenOn = powerManager.isInteractive
        val appOverlayAllowed = Settings.canDrawOverlays(context)
        val accessibilityReady = RemoteAccessibilityService.isOverlayAvailable

        val paths = MessageDeliveryPolicy.orderedPaths(
            screenOn = screenOn,
            appOverlayAllowed = appOverlayAllowed,
            accessibilityOverlayReady = accessibilityReady,
        )

        var bannerRefused = false
        for (path in paths) {
            when (path) {
                DeliveryPath.APP_OVERLAY -> {
                    if (appOverlayBanner.show(title, message)) {
                        OverlayDiagnostics.onBannerShown(DeliveryPath.APP_OVERLAY)
                        return ok("Message shown on the TV")
                    }
                    bannerRefused = true
                    OverlayDiagnostics.onOverlayError(
                        "app overlay: ${appOverlayBanner.lastError ?: "window refused"}",
                    )
                }

                DeliveryPath.ACCESSIBILITY_OVERLAY -> {
                    // The service reports its own failures to OverlayDiagnostics.
                    if (RemoteAccessibilityService.showBanner(title, message)) {
                        OverlayDiagnostics.onBannerShown(DeliveryPath.ACCESSIBILITY_OVERLAY)
                        return ok("Message shown on the TV")
                    }
                    bannerRefused = true
                }

                DeliveryPath.NOTIFICATION -> {
                    postNotification(title, message)
                    OverlayDiagnostics.onBannerShown(DeliveryPath.NOTIFICATION)
                    return ok(notificationOutcome(screenOn, bannerRefused))
                }
            }
        }

        // Unreachable: the policy always ends with the notification path.
        throw CommandException("INTERNAL_ERROR", "No delivery path was available")
    }

    /** The honest "what actually happened" text for the notification path. */
    private fun notificationOutcome(screenOn: Boolean, bannerRefused: Boolean): String = when {
        !screenOn ->
            "The TV screen is off; the message was posted as a notification"
        bannerRefused ->
            "The on-screen banner could not open; posted as a system notification instead"
        else ->
            "Sent as a system notification — for an on-screen banner over other apps, " +
                "enable D6 Remote Control in the TV's Accessibility settings " +
                "(or allow 'Display over other apps' where the firmware offers it)"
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

    private fun ok(message: String): CommandResultPayload =
        CommandResultPayload(success = true, message = message)
}
