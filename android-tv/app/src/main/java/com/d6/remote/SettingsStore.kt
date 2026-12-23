package com.d6.remote

import android.content.Context
import android.os.Build
import java.net.URI
import java.util.UUID

class SettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("d6_settings", Context.MODE_PRIVATE)

    var relayUrl: String
        get() {
            val stored = prefs.getString(KEY_RELAY_URL, null)
            return stored?.takeIf { it.isNotBlank() } ?: BuildConfig.RELAY_WS_URL
        }
        set(value) {
            prefs.edit().putString(KEY_RELAY_URL, value.trim()).apply()
        }

    /** Stable random identity. Reset it to invalidate pairings bound to the old id. */
    val deviceId: String
        get() {
            prefs.getString(KEY_DEVICE_ID, null)?.let { return it }
            val generated = UUID.randomUUID().toString()
            prefs.edit().putString(KEY_DEVICE_ID, generated).apply()
            return generated
        }

    val deviceName: String
        get() = Build.MODEL?.takeIf { it.isNotBlank() } ?: "D6"

    var volumeBeforeMute: Int
        get() = prefs.getInt(KEY_VOLUME_BEFORE_MUTE, -1)
        set(value) {
            prefs.edit().putInt(KEY_VOLUME_BEFORE_MUTE, value).apply()
        }

    var mutedByApp: Boolean
        get() = prefs.getBoolean(KEY_MUTED_BY_APP, false)
        set(value) {
            prefs.edit().putBoolean(KEY_MUTED_BY_APP, value).apply()
        }

    // ---- Screen usage tracking (written by ScreenTracker) ----

    var usageDayStart: Long
        get() = prefs.getLong(KEY_USAGE_DAY_START, 0L)
        set(value) {
            prefs.edit().putLong(KEY_USAGE_DAY_START, value).apply()
        }

    var usageOnMs: Long
        get() = prefs.getLong(KEY_USAGE_ON_MS, 0L)
        set(value) {
            prefs.edit().putLong(KEY_USAGE_ON_MS, value).apply()
        }

    var usageRestMs: Long
        get() = prefs.getLong(KEY_USAGE_REST_MS, 0L)
        set(value) {
            prefs.edit().putLong(KEY_USAGE_REST_MS, value).apply()
        }

    var usageScreenOn: Boolean
        get() = prefs.getBoolean(KEY_USAGE_SCREEN_ON, true)
        set(value) {
            prefs.edit().putBoolean(KEY_USAGE_SCREEN_ON, value).apply()
        }

    var usageSessionStart: Long
        get() = prefs.getLong(KEY_USAGE_SESSION_START, 0L)
        set(value) {
            prefs.edit().putLong(KEY_USAGE_SESSION_START, value).apply()
        }

    // ---- Update checker ----

    var lastUpdateCheckMs: Long
        get() = prefs.getLong(KEY_LAST_UPDATE_CHECK, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_UPDATE_CHECK, value).apply()
        }

    var latestKnownVersion: String?
        get() = prefs.getString(KEY_LATEST_KNOWN_VERSION, null)
        set(value) {
            if (value == null) {
                prefs.edit().remove(KEY_LATEST_KNOWN_VERSION).apply()
            } else {
                prefs.edit().putString(KEY_LATEST_KNOWN_VERSION, value).apply()
            }
        }

    fun resetIdentity() {
        prefs.edit()
            .remove(KEY_DEVICE_ID)
            .remove(KEY_MUTED_BY_APP)
            .remove(KEY_VOLUME_BEFORE_MUTE)
            .apply()
    }

    fun hasValidRelayUrl(): Boolean {
        return try {
            val uri = URI(relayUrl)
            (uri.scheme == "ws" || uri.scheme == "wss") && !uri.host.isNullOrBlank()
        } catch (error: Exception) {
            false
        }
    }

    private companion object {
        const val KEY_RELAY_URL = "relay_url"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_VOLUME_BEFORE_MUTE = "volume_before_mute"
        const val KEY_MUTED_BY_APP = "muted_by_app"
        const val KEY_USAGE_DAY_START = "usage_day_start"
        const val KEY_USAGE_ON_MS = "usage_on_ms"
        const val KEY_USAGE_REST_MS = "usage_rest_ms"
        const val KEY_USAGE_SCREEN_ON = "usage_screen_on"
        const val KEY_USAGE_SESSION_START = "usage_session_start"
        const val KEY_LAST_UPDATE_CHECK = "last_update_check"
        const val KEY_LATEST_KNOWN_VERSION = "latest_known_version"
    }
}
