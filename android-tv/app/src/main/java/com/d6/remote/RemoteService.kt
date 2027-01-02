package com.d6.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.google.gson.JsonObject
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors

/**
 * Foreground service that owns the outbound relay connection, executes commands
 * on a worker thread, and keeps the TV reachable while another app is in the
 * foreground.
 */
class RemoteService : Service() {
    companion object {
        private const val CHANNEL_ID = "d6_remote_service"
        private const val NOTIFICATION_ID = 1001

        fun start(context: Context) {
            val intent = Intent(context, RemoteService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RemoteService::class.java))
        }
    }

    interface StatusListener {
        fun onStateChanged(state: ConnectionState)
        fun onVolumeChanged(volume: VolumeState)
    }

    inner class LocalBinder : Binder() {
        val service: RemoteService
            get() = this@RemoteService
    }

    private val binder = LocalBinder()
    private val listeners = CopyOnWriteArraySet<StatusListener>()
    private val executor = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())

    private lateinit var settings: SettingsStore
    private lateinit var secureStore: SecureStore
    private lateinit var commands: CommandExecutor
    private lateinit var relay: RelayClient
    private lateinit var screenTracker: ScreenTracker
    private var volumePoll: Runnable? = null
    private var lastVolume: VolumeState? = null
    private var lastActivitySignature: String? = null
    private var lastStatePushAt = 0L

    @Volatile
    var connectionState: ConnectionState = ConnectionState.Idle
        private set

    @Volatile
    var lastCommunicationAt: Long? = null
        private set

    @Volatile
    var currentVolume: VolumeState? = null
        private set

    @Volatile
    var isPaired: Boolean = false
        private set

    private val relayListener = object : RelayClient.Listener {
        override fun onStateChanged(state: ConnectionState) {
            connectionState = state
            isPaired = secureStore.getToken() != null
            updateNotification(state)
            handler.post {
                for (listener in listeners) listener.onStateChanged(state)
            }
        }

        override fun onCommand(commandId: String, action: String, payload: JsonObject?) {
            lastCommunicationAt = System.currentTimeMillis()
            try {
                executor.execute {
                    val result = commands.execute(
                        action = action,
                        payload = payload,
                        commandId = commandId,
                        connectionState = connectionStateLabel(),
                        lastCommunicationAt = lastCommunicationAt,
                    )
                    relay.sendResult(commandId, result)
                }
            } catch (error: Exception) {
                // The executor is shutting down; the connection is closing too.
            }
        }

        override fun onLastCommunication() {
            lastCommunicationAt = System.currentTimeMillis()
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification("Starting…"))

        settings = SettingsStore(this)
        secureStore = SecureStore(this)
        screenTracker = ScreenTracker(this, settings, onChanged = { pushStateSoon() })
        commands = CommandExecutor(
            this,
            screenTracker,
            MessageHistoryStore(FileHistoryPersistence(this)),
        )
        relay = RelayClient(settings, secureStore, relayListener)

        screenTracker.start()
        startVolumePolling()
        relay.connect()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onDestroy() {
        relay.disconnect()
        stopVolumePolling()
        screenTracker.stop()
        executor.shutdownNow()
        super.onDestroy()
    }

    /** Latest activity snapshot for the UI of the TV app itself. */
    fun activity(): ActivityStatePayload = screenTracker.snapshot()

    fun addListener(listener: StatusListener) {
        listeners.add(listener)
        listener.onStateChanged(connectionState)
        currentVolume?.let(listener::onVolumeChanged)
    }

    fun removeListener(listener: StatusListener) {
        listeners.remove(listener)
    }

    fun newPairingCode() {
        relay.requestPairingCode()
    }

    fun resetPairing() {
        relay.resetPairing()
    }

    fun reconnect() {
        relay.disconnect()
        relay.connect()
    }

    fun saveRelayUrl(url: String): Boolean {
        val trimmed = url.trim()
        val previous = settings.relayUrl
        settings.relayUrl = trimmed
        if (!settings.hasValidRelayUrl()) {
            settings.relayUrl = previous
            return false
        }
        relay.disconnect()
        relay.connect()
        return true
    }

    private fun connectionStateLabel(): String = when (val state = connectionState) {
        is ConnectionState.Idle -> "idle"
        is ConnectionState.Connecting -> "connecting"
        is ConnectionState.AwaitingPairing -> "awaiting_pairing"
        is ConnectionState.Connected -> "connected"
        is ConnectionState.Reconnecting -> "reconnecting"
        is ConnectionState.Error -> "error"
    }

    private fun startVolumePolling() {
        stopVolumePolling()
        val runnable = object : Runnable {
            override fun run() {
                if (connectionState is ConnectionState.Connected) {
                    try {
                        screenTracker.persistPeriodically()
                        val activity = screenTracker.snapshot()
                        val signature = activity.run {
                            "${screenOn}|${foreground?.packageName ?: "-"}"
                        }
                        val activityChanged = signature != lastActivitySignature
                        val periodicDue =
                            System.currentTimeMillis() - lastStatePushAt >= 30_000

                        val volume = commands.volumeState()
                        if (volume != lastVolume || activityChanged || periodicDue) {
                            lastVolume = volume
                            currentVolume = volume
                            lastActivitySignature = signature
                            lastStatePushAt = System.currentTimeMillis()
                            for (listener in listeners) listener.onVolumeChanged(volume)
                            relay.sendState(
                                volume = volume,
                                connectionState = connectionStateLabel(),
                                lastCommunicationAt = lastCommunicationAt,
                                activity = activity,
                            )
                        }
                    } catch (error: Exception) {
                        // Volume may be unavailable on some HDMI audio paths.
                    }
                }
                handler.postDelayed(this, 2_000)
            }
        }
        volumePoll = runnable
        handler.postDelayed(runnable, 2_000)
    }

    /** A screen transition just happened: push a fresh STATE without delay. */
    private fun pushStateSoon() {
        handler.post {
            if (connectionState is ConnectionState.Connected) {
                try {
                    val volume = commands.volumeState()
                    lastVolume = volume
                    currentVolume = volume
                    val activity = screenTracker.snapshot()
                    lastActivitySignature = activity.run {
                        "${screenOn}|${foreground?.packageName ?: "-"}"
                    }
                    lastStatePushAt = System.currentTimeMillis()
                    relay.sendState(
                        volume = volume,
                        connectionState = connectionStateLabel(),
                        lastCommunicationAt = lastCommunicationAt,
                        activity = activity,
                    )
                } catch (error: Exception) {
                    // Volume may be unavailable on some HDMI audio paths.
                }
            }
        }
    }

    private fun stopVolumePolling() {
        volumePoll?.let(handler::removeCallbacks)
        volumePoll = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_channel_description)
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val intent = Intent(this, MainActivity::class.java)
        val contentIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_remote)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun updateNotification(state: ConnectionState) {
        val text = when (state) {
            is ConnectionState.Idle -> getString(R.string.status_idle)
            is ConnectionState.Connecting -> getString(R.string.status_connecting)
            is ConnectionState.AwaitingPairing ->
                if (isPaired) getString(R.string.status_adding_remote)
                else getString(R.string.status_waiting)
            is ConnectionState.Connected ->
                if (isPaired) getString(R.string.status_connected) else "Connected"
            is ConnectionState.Reconnecting -> getString(R.string.status_reconnecting)
            is ConnectionState.Error -> state.message
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }
}
