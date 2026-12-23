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
 * Delivery is overlay-first: when the screen is on and "Display over other
 * apps" is allowed, TvBanner draws the message over whatever is playing.
 * That is the only path guaranteed to be visible, because many D6-class
 * sticks run firmware whose SystemUI never renders heads-up notifications.
 * The system notification is kept as a fallback (it works on certified
 * Android TV) and every result message says honestly what happened.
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

    /** Posts the message or fails honestly with a protocol result code. */
    fun show(title: String, message: String): CommandResultPayload {
        val screenOn = powerManager.isInteractive

        // Preferred path: our own banner over the current app.
        if (screenOn && banner.tryShow(title, message)) {
            return CommandResultPayload(success = true, message = "Message shown on the TV")
        }

        // Fallback path: a system heads-up notification. On certified
        // Android TV this pops up; on uncertified sticks it may render
        // nowhere, so the result message tells the user which case applies.
        postNotification(title, message)
        val outcome = when {
            !screenOn ->
                "The TV screen is off; the message was posted as a notification"
            banner.canDraw() ->
                "The on-screen banner could not open; posted as a system notification instead"
            else ->
                "Sent as a system notification — on the TV, open D6 Remote and allow " +
                    "'Display over other apps' so messages pop up on screen"
        }
        return CommandResultPayload(success = true, message = outcome)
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
