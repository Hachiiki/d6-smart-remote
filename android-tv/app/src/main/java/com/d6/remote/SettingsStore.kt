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
    }
}
