package com.d6.remote

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.PowerManager
import java.util.Calendar

/**
 * Tracks when the TV screen is on or off and accumulates daily on-time and
 * rest-time counters. There is no permission that lets a normal APK read
 * UsageStats without special user access, so the tracker watches the public
 * SCREEN_ON / SCREEN_OFF broadcasts (and PowerManager.isInteractive) and
 * persists a small snapshot that survives service restarts and reboots.
 *
 * Counters roll over at local midnight; a session that spans midnight is
 * attributed to the new day from midnight onwards (its pre-midnight part was
 * already counted when it was persisted).
 */
class ScreenTracker(
    private val context: Context,
    private val settings: SettingsStore,
    private val onChanged: () -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val powerManager =
        context.getSystemService(Context.POWER_SERVICE) as PowerManager

    private var started = false
    private var screenOn = false
    private var sessionStartedAt = 0L
    private var dayStart = 0L
    private var onMs = 0L
    private var restMs = 0L
    private var lastPersistAt = 0L

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(receiveContext: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_SCREEN_ON -> applyState(true)
                Intent.ACTION_SCREEN_OFF -> applyState(false)
            }
        }
    }

    val isScreenOn: Boolean
        get() = synchronized(this) { screenOn }

    fun start() {
        synchronized(this) {
            if (started) return
            started = true
            restore()
            // Trust the system, not the persisted state: the process may have
            // been dead through any number of screen transitions.
            applyState(powerManager.isInteractive, at = clock())
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        context.registerReceiver(receiver, filter)
    }

    fun stop() {
        if (!started) return
        started = false
        try {
            context.unregisterReceiver(receiver)
        } catch (error: Exception) {
            // Never registered.
        }
        synchronized(this) {
            persist(force = true)
        }
    }

    /**
     * Live snapshot for the protocol: base counters plus the elapsed time of
     * the session that is still running.
     */
    fun snapshot(): ActivityStatePayload = synchronized(this) {
        rollOverIfNewDay()
        val now = clock()
        val liveOnMs = onMs + if (screenOn) now - sessionStartedAt else 0L
        val liveRestMs = restMs + if (!screenOn) now - sessionStartedAt else 0L
        val foreground =
            if (screenOn) {
                ForegroundInspector.current(context)
            } else {
                null
            }
        ActivityStatePayload(
            screenOn = screenOn,
            foreground = foreground,
            usage = UsagePayload(
                dayStart = dayStart,
                onMs = liveOnMs,
                restMs = liveRestMs,
                sessionStartedAt = sessionStartedAt,
            ),
        )
    }

    /** Persist the current base counters; cheap enough for a 30 s cadence. */
    fun persistPeriodically() {
        synchronized(this) {
            val now = clock()
            if (now - lastPersistAt < 30_000) return
            persist(force = true)
        }
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    private fun applyState(on: Boolean, at: Long = clock()) {
        rollOverIfNewDay()
        if (on == screenOn && sessionStartedAt > 0) return
        if (sessionStartedAt > 0) {
            val elapsed = (at - sessionStartedAt).coerceAtLeast(0)
            if (screenOn) onMs += elapsed else restMs += elapsed
        }
        screenOn = on
        sessionStartedAt = if (at > 0) at else clock()
        persist(force = true)
        onChanged()
    }

    private fun restore() {
        dayStart = settings.usageDayStart
        onMs = settings.usageOnMs
        restMs = settings.usageRestMs
        screenOn = settings.usageScreenOn
        sessionStartedAt = settings.usageSessionStart
        if (dayStart <= 0) dayStart = localMidnight(clock())
    }

    private fun rollOverIfNewDay() {
        val todayMidnight = localMidnight(clock())
        if (dayStart == todayMidnight) return
        // Finalize the stored session into the old day, then start the new
        // day with whatever part of the running session falls after midnight.
        val now = clock()
        val elapsed = if (sessionStartedAt > 0) (now - sessionStartedAt).coerceAtLeast(0) else 0L
        if (screenOn) onMs += elapsed else restMs += elapsed
        dayStart = todayMidnight
        sessionStartedAt = now
        onMs = 0L
        restMs = 0L
        persist(force = true)
    }

    private fun persist(force: Boolean) {
        val now = clock()
        if (!force && now - lastPersistAt < 5_000) return
        lastPersistAt = now
        settings.usageDayStart = dayStart
        settings.usageOnMs = onMs
        settings.usageRestMs = restMs
        settings.usageScreenOn = screenOn
        settings.usageSessionStart = sessionStartedAt
    }

    private companion object {
        fun localMidnight(at: Long): Long {
            val calendar = Calendar.getInstance()
            calendar.timeInMillis = at
            calendar.set(Calendar.HOUR_OF_DAY, 0)
            calendar.set(Calendar.MINUTE, 0)
            calendar.set(Calendar.SECOND, 0)
            calendar.set(Calendar.MILLISECOND, 0)
            return calendar.timeInMillis
        }
    }
}
