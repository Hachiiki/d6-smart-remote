package com.d6.remote

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Shows a message from the paired browser as a heads-up notification on the
 * TV. Android TV renders heads-up notifications at the top of the screen, so
 * this is the closest a third-party APK can get to "pause the video and show
 * my text". The notification times out on its own so it can never linger.
 */
class TvNotifier(private val context: Context) {
    companion object {
        private const val CHANNEL_ID = "d6_remote_messages"
        private const val BASE_NOTIFICATION_ID = 5100

        @Volatile
        private var nextId: Int = BASE_NOTIFICATION_ID
    }

    /** Posts the notification or fails honestly with a protocol result code. */
    fun show(title: String, message: String): CommandResultPayload {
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
        return CommandResultPayload(success = true, message = "Message shown on the TV")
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
