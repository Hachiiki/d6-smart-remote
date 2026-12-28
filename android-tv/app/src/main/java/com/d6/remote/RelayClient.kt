package com.d6.remote

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

sealed class ConnectionState {
    object Idle : ConnectionState()
    object Connecting : ConnectionState()
    data class AwaitingPairing(val code: String, val expiresAt: Long) : ConnectionState()
    object Connected : ConnectionState()
    data class Reconnecting(val attempt: Int, val nextDelayMs: Long) : ConnectionState()
    data class Error(val message: String) : ConnectionState()
}

/**
 * Outbound-only WebSocket client. The D6 never opens a listening port: it
 * connects to the relay, authenticates with a Keystore-protected token (or
 * requests a pairing code), executes commands, and reconnects with backoff.
 */
class RelayClient(
    private val settings: SettingsStore,
    private val secureStore: SecureStore,
    private val listener: Listener,
) {
    interface Listener {
        fun onStateChanged(state: ConnectionState)
        fun onCommand(commandId: String, action: String, payload: JsonObject?)
        fun onLastCommunication()
    }

    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()
    private val backoff = Backoff()

    private var socket: WebSocket? = null
    private var reconnectRunnable: Runnable? = null
    private var heartbeatRunnable: Runnable? = null
    private var pairingExpiryRunnable: Runnable? = null
    private var manualClose = false
    private var paired = false
    private var lastAckAt = 0L
    private var reconnectAttempt = 0

    fun connect() {
        handler.post {
            manualClose = false
            if (!settings.hasValidRelayUrl()) {
                listener.onStateChanged(
                    ConnectionState.Error("Set the relay WebSocket URL in Settings."),
                )
                return@post
            }
            closeSocket()
            listener.onStateChanged(ConnectionState.Connecting)
            val request = try {
                Request.Builder().url(settings.relayUrl).build()
            } catch (error: IllegalArgumentException) {
                listener.onStateChanged(
                    ConnectionState.Error("Invalid relay URL: ${error.message}"),
                )
                return@post
            }
            try {
                socket = client.newWebSocket(request, webSocketListener)
            } catch (error: Exception) {
                listener.onStateChanged(
                    ConnectionState.Error("Could not open the relay connection: ${error.message}"),
                )
            }
        }
    }

    fun disconnect() {
        handler.post {
            manualClose = true
            cancelReconnect()
            cancelHeartbeat()
            cancelPairingExpiry()
            closeSocket()
            listener.onStateChanged(ConnectionState.Idle)
        }
    }

    fun requestPairingCode() {
        handler.post {
            val webSocket = socket
            if (webSocket == null) {
                // Only the unpaired flow should bootstrap its own connection;
                // while paired the socket is managed by the service.
                if (!paired) connect()
                return@post
            }
            // Works both before pairing (initial code) and while paired
            // (additional code so another browser can join — up to 3).
            val payload = PairRequestPayload(
                deviceId = settings.deviceId,
                deviceName = settings.deviceName,
                appVersion = BuildConfig.VERSION_NAME,
                protocolVersion = Protocol.VERSION,
            )
            webSocket.send(Messages.envelope("PAIR_REQUEST", payload = payload))
        }
    }

    fun resetPairing() {
        handler.post {
            secureStore.clear()
            settings.resetIdentity()
            paired = false
            manualClose = false
            cancelReconnect()
            cancelHeartbeat()
            cancelPairingExpiry()
            closeSocket()
            connect()
        }
    }

    fun sendResult(commandId: String, result: CommandResultPayload) {
        handler.post {
            socket?.send(Messages.envelope("COMMAND_RESULT", commandId, result))
        }
    }

    fun sendState(
        volume: VolumeState,
        connectionState: String,
        lastCommunicationAt: Long?,
        activity: ActivityStatePayload? = null,
    ) {
        handler.post {
            val payload = StatePayload(
                volume = volume,
                connection = ConnectionInfoPayload(connectionState, lastCommunicationAt),
                timestamp = System.currentTimeMillis(),
                activity = activity,
            )
            socket?.send(Messages.envelope("STATE", payload = payload))
        }
    }

    private val webSocketListener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            handler.post {
                if (webSocket !== socket) return@post
                backoff.reset()
                reconnectAttempt = 0
                lastAckAt = System.currentTimeMillis()
                startHeartbeat()

                val token = secureStore.getToken()
                if (token != null) {
                    webSocket.send(
                        Messages.envelope(
                            "HELLO",
                            payload = HelloPayload(
                                deviceId = settings.deviceId,
                                deviceName = settings.deviceName,
                                appVersion = BuildConfig.VERSION_NAME,
                                protocolVersion = Protocol.VERSION,
                                deviceToken = token,
                            ),
                        ),
                    )
                } else {
                    webSocket.send(
                        Messages.envelope(
                            "PAIR_REQUEST",
                            payload = PairRequestPayload(
                                deviceId = settings.deviceId,
                                deviceName = settings.deviceName,
                                appVersion = BuildConfig.VERSION_NAME,
                                protocolVersion = Protocol.VERSION,
                            ),
                        ),
                    )
                }
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            handler.post {
                if (webSocket === socket) handleMessage(text)
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            handler.post {
                if (webSocket === socket) handleDisconnect(code, reason)
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            handler.post {
                if (webSocket === socket) {
                    handleDisconnect(0, t.message ?: "Connection failed")
                }
            }
        }
    }

    private fun handleMessage(text: String) {
        val envelope = try {
            Messages.parse(text)
        } catch (error: ProtocolException) {
            listener.onStateChanged(
                ConnectionState.Error("Invalid relay message: ${error.message}"),
            )
            return
        }
        listener.onLastCommunication()

        when (envelope.type) {
            "PAIR_PENDING" -> {
                val pending = parse(envelope.payload, PairPendingPayload::class.java) ?: return
                // An already-paired device receiving this is offering an
                // *additional* code so another browser can join: keep `paired`
                // as-is (the token stays valid) so the expiry runnable returns
                // to Connected instead of auto-refreshing codes forever.
                listener.onStateChanged(
                    ConnectionState.AwaitingPairing(pending.code, pending.expiresAt),
                )
                schedulePairingExpiry(pending.expiresAt)
            }
            "PAIRED" -> {
                val pairedPayload = parse(envelope.payload, PairedPayload::class.java) ?: return
                secureStore.putToken(pairedPayload.deviceToken)
                paired = true
                cancelPairingExpiry()
                listener.onStateChanged(ConnectionState.Connected)
            }
            "WELCOME" -> {
                paired = true
                cancelPairingExpiry()
                listener.onStateChanged(ConnectionState.Connected)
            }
            "COMMAND" -> {
                val id = envelope.id ?: return
                val command = parse(envelope.payload, CommandPayload::class.java) ?: return
                listener.onCommand(id, command.action, command.payload)
            }
            "HEARTBEAT_ACK" -> {
                lastAckAt = System.currentTimeMillis()
            }
            "ERROR" -> {
                val error = parse(envelope.payload, ErrorPayload::class.java) ?: return
                if (error.code == "AUTH_FAILED" || error.code == "AUTH_TIMEOUT") {
                    // Only genuinely dead authentication clears the token.
                    // Other fatal errors (e.g. a duplicate-connection race)
                    // resolve on the next attempt, so the token must survive
                    // them — wiping it here forced needless re-pairing.
                    secureStore.clear()
                    paired = false
                }
                listener.onStateChanged(ConnectionState.Error(error.message))
            }
            else -> Log.w(TAG, "Ignoring relay message type ${envelope.type}")
        }
    }

    private fun handleDisconnect(code: Int, reason: String) {
        cancelHeartbeat()
        cancelPairingExpiry()
        if (manualClose) {
            listener.onStateChanged(ConnectionState.Idle)
            return
        }
        if (code == 1008) {
            // Policy rejection. Do NOT wipe the stored token: the relay marks
            // dead auth via AUTH_FAILED/AUTH_TIMEOUT (handled in the ERROR
            // branch), while transient 1008 closes — like a duplicate-device
            // race — resolve on the next attempt with the token intact.
            reconnectAttempt = 0
            val delay = 1_000L
            listener.onStateChanged(ConnectionState.Reconnecting(1, delay))
            scheduleReconnect(delay)
            return
        }

        reconnectAttempt += 1
        val delay = backoff.nextDelayMs()
        listener.onStateChanged(ConnectionState.Reconnecting(reconnectAttempt, delay))
        scheduleReconnect(delay)
        Log.w(TAG, "Relay disconnected (code=$code reason=$reason); retrying in ${delay}ms")
    }

    private fun scheduleReconnect(delayMs: Long) {
        cancelReconnect()
        val runnable = Runnable {
            reconnectRunnable = null
            connect()
        }
        reconnectRunnable = runnable
        handler.postDelayed(runnable, delayMs)
    }

    private fun cancelReconnect() {
        reconnectRunnable?.let(handler::removeCallbacks)
        reconnectRunnable = null
    }

    private fun startHeartbeat() {
        cancelHeartbeat()
        lastAckAt = System.currentTimeMillis()
        val runnable = object : Runnable {
            override fun run() {
                val webSocket = socket ?: return
                if (System.currentTimeMillis() - lastAckAt > 45_000) {
                    webSocket.close(4000, "Heartbeat timeout")
                    return
                }
                webSocket.send(
                    Messages.envelope(
                        "HEARTBEAT",
                        payload = HeartbeatPayload(System.currentTimeMillis()),
                    ),
                )
                handler.postDelayed(this, 20_000)
            }
        }
        heartbeatRunnable = runnable
        handler.postDelayed(runnable, 20_000)
    }

    private fun cancelHeartbeat() {
        heartbeatRunnable?.let(handler::removeCallbacks)
        heartbeatRunnable = null
    }

    private fun schedulePairingExpiry(expiresAt: Long) {
        cancelPairingExpiry()
        val delay = (expiresAt - System.currentTimeMillis() + 500).coerceAtLeast(0)
        val runnable = Runnable {
            pairingExpiryRunnable = null
            if (!paired) {
                // Still waiting for the first pairing: keep a fresh code on
                // the screen.
                requestPairingCode()
            } else {
                // The add-remote offer lapsed; the D6 stays paired and in
                // control, so return to the connected state.
                listener.onStateChanged(ConnectionState.Connected)
            }
        }
        pairingExpiryRunnable = runnable
        handler.postDelayed(runnable, delay)
    }

    private fun cancelPairingExpiry() {
        pairingExpiryRunnable?.let(handler::removeCallbacks)
        pairingExpiryRunnable = null
    }

    private fun closeSocket() {
        cancelHeartbeat()
        socket?.close(1000, "Client closing")
        socket = null
    }

    private fun <T> parse(payload: JsonElement?, type: Class<T>): T? {
        if (payload == null || !payload.isJsonObject) return null
        return try {
            Protocol.gson.fromJson(payload, type)
        } catch (error: Exception) {
            null
        }
    }

    private companion object {
        const val TAG = "D6Relay"
    }
}
