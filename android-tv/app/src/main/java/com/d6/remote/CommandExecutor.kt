package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/**
 * Turns a validated wire command into Android API calls and an honest result.
 * No action reports success unless the relevant call was accepted (and, for
 * volume and launches, verified by reading state back).
 */
class CommandExecutor(private val context: Context) {
    private val volume = VolumeController(context)
    private val launcher = AppLauncher(context)

    fun volumeState(): VolumeState = volume.state()

    fun execute(
        action: String,
        payload: JsonObject?,
        connectionState: String,
        lastCommunicationAt: Long?,
    ): CommandResultPayload {
        return try {
            val validated = CommandValidator.validate(action, payload)
            when (validated.action) {
                Actions.VOLUME_UP -> volumeResult("Volume increased", volume.up())
                Actions.VOLUME_DOWN -> volumeResult("Volume decreased", volume.down())
                Actions.SET_VOLUME -> {
                    val percent = validated.payload?.get("percent")?.asInt
                        ?: throw CommandException("BAD_PAYLOAD", "Missing percent")
                    volumeResult("Volume set", volume.setPercent(percent))
                }
                Actions.MUTE -> volumeResult("Muted", volume.mute())
                Actions.UNMUTE -> volumeResult("Unmuted", volume.unmute())
                Actions.GET_VOLUME -> volumeResult("Volume", volume.state())
                Actions.NAV_UP -> navigation("NAV_UP", "Navigate up")
                Actions.NAV_DOWN -> navigation("NAV_DOWN", "Navigate down")
                Actions.NAV_LEFT -> navigation("NAV_LEFT", "Navigate left")
                Actions.NAV_RIGHT -> navigation("NAV_RIGHT", "Navigate right")
                Actions.NAV_OK -> navigation("NAV_OK", "OK")
                Actions.NAV_BACK -> navigation("NAV_BACK", "Back")
                Actions.NAV_HOME -> navigation("NAV_HOME", "Home")
                Actions.GET_APPS -> appsResult()
                Actions.LAUNCH_APP -> {
                    val packageName = validated.payload?.get("packageName")?.asString
                        ?: throw CommandException("BAD_PAYLOAD", "Missing packageName")
                    ok(launcher.launch(packageName))
                }
                Actions.GET_STATE -> stateResult(connectionState, lastCommunicationAt)
                Actions.WAKE -> {
                    wake()
                    ok("Wake signal sent")
                }
                Actions.SLEEP -> unsupported(
                    "SLEEP_REQUIRES_SYSTEM",
                    "Sleep requires the system-only DEVICE_POWER permission",
                )
                Actions.POWER_OFF -> unsupported(
                    "POWER_OFF_REQUIRES_SYSTEM",
                    "Power off requires system-level access; a third-party APK cannot do it",
                )
                else -> throw CommandException("UNKNOWN_ACTION", "Unknown action")
            }
        } catch (error: CommandException) {
            CommandResultPayload(
                success = false,
                message = error.message ?: "Command failed",
                code = error.code,
            )
        } catch (error: SecurityException) {
            CommandResultPayload(
                success = false,
                message = "Android denied the operation: ${error.message}",
                code = "PERMISSION_DENIED",
            )
        } catch (error: Exception) {
            CommandResultPayload(
                success = false,
                message = "Unexpected error: ${error.message}",
                code = "INTERNAL_ERROR",
            )
        }
    }

    private fun navigation(action: String, message: String): CommandResultPayload {
        val service = RemoteAccessibilityService.instance
            ?: throw CommandException(
                "ACCESSIBILITY_NOT_ENABLED",
                "Enable D6 Remote Control in Android TV Settings > Accessibility",
            )
        val globalAction = when (action) {
            Actions.NAV_UP -> AccessibilityService.GLOBAL_ACTION_DPAD_UP
            Actions.NAV_DOWN -> AccessibilityService.GLOBAL_ACTION_DPAD_DOWN
            Actions.NAV_LEFT -> AccessibilityService.GLOBAL_ACTION_DPAD_LEFT
            Actions.NAV_RIGHT -> AccessibilityService.GLOBAL_ACTION_DPAD_RIGHT
            Actions.NAV_OK -> AccessibilityService.GLOBAL_ACTION_DPAD_CENTER
            Actions.NAV_BACK -> AccessibilityService.GLOBAL_ACTION_BACK
            Actions.NAV_HOME -> AccessibilityService.GLOBAL_ACTION_HOME
            else -> throw CommandException("UNKNOWN_ACTION", "Unknown navigation action")
        }
        val accepted = service.performGlobalAction(globalAction)
        if (!accepted) {
            throw CommandException(
                "ACTION_FAILED",
                "Android rejected $action; the foreground app or firmware may block it",
            )
        }
        return ok(message)
    }

    private fun volumeResult(message: String, state: VolumeState): CommandResultPayload {
        val data = JsonObject()
        data.add("volume", Protocol.gson.toJsonTree(state))
        return CommandResultPayload(success = true, message = message, data = data)
    }

    private fun appsResult(): CommandResultPayload {
        val apps = launcher.list()
        val array = JsonArray()
        for (app in apps) array.add(Protocol.gson.toJsonTree(app))
        val data = JsonObject()
        data.add("apps", array)
        return CommandResultPayload(
            success = true,
            message = "${apps.size} apps",
            data = data,
        )
    }

    private fun stateResult(
        connectionState: String,
        lastCommunicationAt: Long?,
    ): CommandResultPayload {
        val volumeState = volume.state()
        val device = DeviceInfo.get(context, connectionState, lastCommunicationAt)
        val data = JsonObject()
        data.add("volume", Protocol.gson.toJsonTree(volumeState))
        data.add("device", Protocol.gson.toJsonTree(device))
        data.add(
            "connection",
            Protocol.gson.toJsonTree(
                ConnectionInfoPayload(connectionState, lastCommunicationAt),
            ),
        )
        data.addProperty("timestamp", System.currentTimeMillis())
        return CommandResultPayload(success = true, message = "State", data = data)
    }

    private fun wake() {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        @Suppress("DEPRECATION")
        val wakeLock = powerManager.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                PowerManager.ACQUIRE_CAUSES_WAKEUP or
                PowerManager.ON_AFTER_RELEASE,
            "d6remote:wake",
        )
        wakeLock.setReferenceCounted(false)
        wakeLock.acquire(10_000)
        Handler(Looper.getMainLooper()).postDelayed(
            {
                if (wakeLock.isHeld) wakeLock.release()
            },
            1_500,
        )
    }

    private fun ok(message: String): CommandResultPayload =
        CommandResultPayload(success = true, message = message)

    private fun unsupported(code: String, message: String): CommandResultPayload =
        CommandResultPayload(success = false, message = message, code = code)
}
