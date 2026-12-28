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
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Delivers a message from the paired browser to the TV screen.
 *
 * Delivery priority (see MessageDelivery):
 *   1. application overlay banner — "Display over other apps" granted
 *   2. accessibility overlay banner — the enabled RemoteAccessibilityService
 *      draws with TYPE_ACCESSIBILITY_OVERLAY, no extra permission; this is
 *      the path that works on D6 firmware whose overlay settings screen is
 *      missing ("Overlay settings are not available on this device")
 *   3. system heads-up notification — works on certified Android TV; many
 *      uncertified sticks never render it
 *
 * Every result message says honestly which path was taken, each decision is
 * logged without message content, and the TV app's settings screen shows the
 * live diagnostics (OverlayDiagnostics).
 */
class TvNotifier(private val context: Context) {
    companion object {
        private const val CHANNEL_ID = "d6_remote_messages"
        private const val BASE_NOTIFICATION_ID = 5100
        private const val TAG = "D6Notify"

        @Volatile
        private var nextId: Int = BASE_NOTIFICATION_ID
    }

    private val banner = TvBanner(context)
    private val powerManager =
        context.getSystemService(Context.POWER_SERVICE) as PowerManager

    private val delivery = MessageDelivery(
        screenOn = { powerManager.isInteractive },
        appOverlayPermitted = { banner.canDraw() },
        tryAppOverlay = { title, message -> banner.tryShow(title, message) },
        accessibilityOverlayAvailable = { RemoteAccessibilityService.isOverlayAvailable },
        tryAccessibilityOverlay = { title, message ->
            RemoteAccessibilityService.showBanner(title, message)
        },
        postNotification = { title, message -> postNotification(title, message) },
        onEvent = { event -> handleEvent(event) },
    )

    /** Posts the message or fails honestly with a protocol result code. */
    fun show(title: String, message: String): CommandResultPayload {
        Log.i(TAG, "Message received (${message.length} chars)")
        val outcome = delivery.deliver(title, message)
        return when (outcome.method) {
            MessageDelivery.Method.APP_OVERLAY ->
                CommandResultPayload(success = true, message = "Message shown on the TV")
            MessageDelivery.Method.ACCESSIBILITY_OVERLAY ->
                CommandResultPayload(
                    success = true,
                    message = "Message shown on the TV (accessibility overlay)",
                )
            MessageDelivery.Method.NOTIFICATION ->
                CommandResultPayload(success = true, message = notificationOutcome(outcome))
        }
    }

    // ------------------------------------------------------------------
    // Diagnostics + logging (never message content)
    // ------------------------------------------------------------------

    private fun handleEvent(event: MessageDelivery.Event) {
        when (event) {
            is MessageDelivery.Event.Delivered -> {
                OverlayDiagnostics.onDelivered(methodLabel(event.method))
                Log.i(TAG, "Message displayed via ${methodLabel(event.method)}")
            }
            is MessageDelivery.Event.Skipped ->
                Log.i(TAG, "Skipped ${methodLabel(event.method)}: ${event.reason}")
            is MessageDelivery.Event.Failed -> {
                val detail = if (event.method == MessageDelivery.Method.APP_OVERLAY) {
                    banner.lastError ?: event.reason
                } else {
                    event.reason
                }
                OverlayDiagnostics.onOverlayError("${methodLabel(event.method)}: $detail")
                Log.w(TAG, "${methodLabel(event.method)} failed: $detail")
            }
        }
    }

    private fun methodLabel(method: MessageDelivery.Method): String = when (method) {
        MessageDelivery.Method.APP_OVERLAY -> OverlayDiagnostics.METHOD_APP_OVERLAY
        MessageDelivery.Method.ACCESSIBILITY_OVERLAY ->
            OverlayDiagnostics.METHOD_ACCESSIBILITY_OVERLAY
        MessageDelivery.Method.NOTIFICATION -> OverlayDiagnostics.METHOD_NOTIFICATION
    }

    private fun notificationOutcome(outcome: MessageDelivery.Outcome): String = when {
        !outcome.screenOn ->
            "The TV screen is off; the message was posted as a notification"
        outcome.appOverlayPermitted || RemoteAccessibilityService.isOverlayAvailable ->
            "The on-screen banner could not open; posted as a system notification instead"
        RemoteAccessibilityService.isEnabled ->
            "Sent as a system notification — the accessibility overlay did not come up; " +
                "check the Message delivery card in the D6 Remote app on the TV"
        else ->
            "Sent as a system notification — on the TV, enable D6 Remote in " +
                "Settings > Accessibility so messages pop up on screen"
    }

    // ------------------------------------------------------------------
    // Notification fallback (unchanged behaviour)
    // ------------------------------------------------------------------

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
