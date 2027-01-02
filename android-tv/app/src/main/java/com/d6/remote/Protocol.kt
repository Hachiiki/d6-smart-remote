package com.d6.remote

import com.google.gson.Gson
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/** Wire protocol constants and JSON helpers. Version 1 mirrors shared/protocol. */
object Protocol {
    const val VERSION = 1
    val gson: Gson = Gson()
}

class ProtocolException(val code: String, message: String) : Exception(message)

data class WireEnvelope(
    val v: Int = Protocol.VERSION,
    val type: String,
    val id: String? = null,
    val payload: JsonElement? = null,
)

data class PairRequestPayload(
    val deviceId: String,
    val deviceName: String,
    val appVersion: String,
    val protocolVersion: Int,
)

data class HelloPayload(
    val deviceId: String,
    val deviceName: String,
    val appVersion: String,
    val protocolVersion: Int,
    val deviceToken: String,
)

data class PairPendingPayload(
    val code: String,
    val expiresAt: Long,
)

data class PairedPayload(
    val deviceToken: String,
    val expiresAt: Long,
)

data class WelcomePayload(
    val serverTime: Long,
)

data class CommandPayload(
    val action: String,
    val payload: JsonObject? = null,
)

data class VolumeState(
    val level: Int,
    val max: Int,
    val percent: Int,
    val muted: Boolean,
)

data class DeviceInfoPayload(
    val model: String,
    val manufacturer: String? = null,
    val androidVersion: String,
    val sdkInt: Int,
    val appVersion: String,
    val protocolVersion: Int,
    val deviceId: String,
    val connectionState: String,
    val lastCommunicationAt: Long? = null,
    /** When true, TV messages pop up as an on-screen banner (overlay allowed). */
    val canDrawOverlays: Boolean? = null,
    /**
     * When true, the enabled accessibility service verified that
     * TYPE_ACCESSIBILITY_OVERLAY windows work on this firmware, so messages
     * pop up on screen even without "Display over other apps" permission.
     */
    val accessibilityOverlayAvailable: Boolean? = null,
)

data class ConnectionInfoPayload(
    val state: String,
    val lastCommunicationAt: Long? = null,
)

data class StatePayload(
    val volume: VolumeState,
    val connection: ConnectionInfoPayload,
    val timestamp: Long,
    val activity: ActivityStatePayload? = null,
)

data class GetStateData(
    val volume: VolumeState,
    val device: DeviceInfoPayload,
    val connection: ConnectionInfoPayload,
    val timestamp: Long,
    val activity: ActivityStatePayload? = null,
)

data class AppInfo(
    val packageName: String,
    val label: String,
    val icon: String? = null,
)

data class AppsData(
    val apps: List<AppInfo>,
)

data class ForegroundAppPayload(
    val packageName: String,
    val label: String? = null,
)

data class UsagePayload(
    val dayStart: Long,
    val onMs: Long,
    val restMs: Long,
    val sessionStartedAt: Long? = null,
)

data class ActivityStatePayload(
    val screenOn: Boolean,
    val foreground: ForegroundAppPayload? = null,
    val usage: UsagePayload,
)

data class CommandResultPayload(
    val success: Boolean,
    val message: String,
    val code: String? = null,
    val data: JsonObject? = null,
)

/**
 * One stored message-history entry. Mirrors MessageHistoryEntry in
 * shared/protocol — new entries are recorded on the device when a
 * SHOW_NOTIFICATION command arrives, and the web remote reads them back
 * with GET_MESSAGE_HISTORY.
 */
data class MessageHistoryEntry(
    val id: String,
    val title: String,
    val message: String,
    val sender: String? = null,
    val receivedAt: Long,
    val delivered: Boolean,
    val deliveryMethod: String? = null,
)

data class MessageHistoryData(
    val entries: List<MessageHistoryEntry>,
)

data class ErrorPayload(
    val code: String,
    val message: String,
    val fatal: Boolean? = null,
)

data class HeartbeatPayload(
    val ts: Long,
)

object Actions {
    const val VOLUME_UP = "VOLUME_UP"
    const val VOLUME_DOWN = "VOLUME_DOWN"
    const val SET_VOLUME = "SET_VOLUME"
    const val MUTE = "MUTE"
    const val UNMUTE = "UNMUTE"
    const val GET_VOLUME = "GET_VOLUME"
    const val NAV_UP = "NAV_UP"
    const val NAV_DOWN = "NAV_DOWN"
    const val NAV_LEFT = "NAV_LEFT"
    const val NAV_RIGHT = "NAV_RIGHT"
    const val NAV_OK = "NAV_OK"
    const val NAV_BACK = "NAV_BACK"
    const val NAV_HOME = "NAV_HOME"
    const val GET_APPS = "GET_APPS"
    const val LAUNCH_APP = "LAUNCH_APP"
    const val GET_STATE = "GET_STATE"
    const val WAKE = "WAKE"
    const val SLEEP = "SLEEP"
    const val POWER_OFF = "POWER_OFF"
    const val SHOW_NOTIFICATION = "SHOW_NOTIFICATION"
    const val OPEN_POWER_MENU = "OPEN_POWER_MENU"
    const val GET_MESSAGE_HISTORY = "GET_MESSAGE_HISTORY"
    const val CLEAR_MESSAGE_HISTORY = "CLEAR_MESSAGE_HISTORY"

    val ALL: Set<String> = setOf(
        VOLUME_UP,
        VOLUME_DOWN,
        SET_VOLUME,
        MUTE,
        UNMUTE,
        GET_VOLUME,
        NAV_UP,
        NAV_DOWN,
        NAV_LEFT,
        NAV_RIGHT,
        NAV_OK,
        NAV_BACK,
        NAV_HOME,
        GET_APPS,
        LAUNCH_APP,
        GET_STATE,
        WAKE,
        SLEEP,
        POWER_OFF,
        SHOW_NOTIFICATION,
        OPEN_POWER_MENU,
        GET_MESSAGE_HISTORY,
        CLEAR_MESSAGE_HISTORY,
    )
}

object Messages {
    fun envelope(type: String, id: String? = null, payload: Any? = null): String {
        val root = JsonObject()
        root.addProperty("v", Protocol.VERSION)
        root.addProperty("type", type)
        if (id != null) root.addProperty("id", id)
        if (payload != null) root.add("payload", Protocol.gson.toJsonTree(payload))
        return Protocol.gson.toJson(root)
    }

    fun parse(raw: String): WireEnvelope {
        val root = try {
            JsonParser.parseString(raw).asJsonObject
        } catch (error: Exception) {
            throw ProtocolException("BAD_JSON", "Message is not a JSON object")
        }
        val versionElement = root.get("v")
        if (versionElement == null || !versionElement.isJsonPrimitive) {
            throw ProtocolException("BAD_ENVELOPE", "Missing protocol version")
        }
        val version = try {
            versionElement.asInt
        } catch (error: Exception) {
            throw ProtocolException("BAD_ENVELOPE", "Invalid protocol version")
        }
        if (version != Protocol.VERSION) {
            throw ProtocolException("UNSUPPORTED_VERSION", "Unsupported protocol version $version")
        }
        val typeElement = root.get("type")
        if (typeElement == null || !typeElement.isJsonPrimitive) {
            throw ProtocolException("BAD_ENVELOPE", "Missing message type")
        }
        val type = try {
            typeElement.asString
        } catch (error: Exception) {
            throw ProtocolException("BAD_ENVELOPE", "Invalid message type")
        }
        val id = root.get("id")?.takeIf { !it.isJsonNull }?.asString
        val payload = root.get("payload")?.takeIf { !it.isJsonNull }
        return WireEnvelope(version, type, id, payload)
    }
}
