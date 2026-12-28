package com.d6.remote

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.View
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/**
 * Turns a validated wire command into Android API calls and an honest result.
 * No action reports success unless the relevant call was accepted (and, for
 * volume and launches, verified by reading state back).
 */
class CommandExecutor(
    private val context: Context,
    private val screenTracker: ScreenTracker,
) {
    private val volume = VolumeController(context)
    private val launcher = AppLauncher(context)
    private val notifier = TvNotifier(context)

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
                Actions.SHOW_NOTIFICATION -> {
                    val title = validated.payload?.get("title")?.asString
                        ?: throw CommandException("BAD_PAYLOAD", "Missing title")
                    val message = validated.payload?.get("message")?.asString
                        ?: throw CommandException("BAD_PAYLOAD", "Missing message")
                    notifier.show(title, message)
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

        // Back and Home are real global actions on every supported version.
        when (action) {
            Actions.NAV_BACK -> {
                if (!service.performGlobal(AccessibilityService.GLOBAL_ACTION_BACK)) {
                    throw CommandException(
                        "ACTION_FAILED",
                        "Android did not accept the Back action",
                    )
                }
                return ok("Back")
            }
            Actions.NAV_HOME -> {
                if (!service.performGlobal(AccessibilityService.GLOBAL_ACTION_HOME)) {
                    throw CommandException(
                        "ACTION_FAILED",
                        "Android did not accept the Home action",
                    )
                }
                return ok("Home")
            }
        }

        // D-pad moves via global actions exist only on Android 13 (API 33)+.
        // GLOBAL_ACTION_DPAD_* are API-33 constants; on older firmwares the
        // call is silently rejected (performGlobalAction returns false), so
        // node-based focus navigation below is the primary path in practice.
        //
        // OK deliberately has no global action. GLOBAL_ACTION_DPAD_CENTER
        // injects a synthetic DPAD_CENTER key press, and on several TV
        // launchers (including the D6-class sticks this app targets) that
        // injected press is read as a LONG press: pressing OK on an app opened
        // the long-press options menu instead of the app. OK therefore always
        // goes through the accessibility tree's ACTION_CLICK — a semantic
        // click that cannot be interpreted as a long press — with a short tap
        // gesture as fallback for apps that do not implement ACTION_CLICK
        // (the fallback recommended by the Android docs).
        if (Build.VERSION.SDK_INT >= 33 && action != Actions.NAV_OK) {
            val global = when (action) {
                Actions.NAV_UP -> AccessibilityService.GLOBAL_ACTION_DPAD_UP
                Actions.NAV_DOWN -> AccessibilityService.GLOBAL_ACTION_DPAD_DOWN
                Actions.NAV_LEFT -> AccessibilityService.GLOBAL_ACTION_DPAD_LEFT
                Actions.NAV_RIGHT -> AccessibilityService.GLOBAL_ACTION_DPAD_RIGHT
                else -> null
            }
            if (global != null && service.performGlobal(global)) return ok(message)
        }

        // Node-tree navigation: move the input focus through the active
        // window's focusable items, then click them with ACTION_CLICK.
        return when (action) {
            Actions.NAV_UP -> nodeNavigate(service, View.FOCUS_UP, message)
            Actions.NAV_DOWN -> nodeNavigate(service, View.FOCUS_DOWN, message)
            Actions.NAV_LEFT -> nodeNavigate(service, View.FOCUS_LEFT, message)
            Actions.NAV_RIGHT -> nodeNavigate(service, View.FOCUS_RIGHT, message)
            Actions.NAV_OK -> nodeActivate(service)
            else -> throw CommandException("UNKNOWN_ACTION", "Unknown navigation action")
        }
    }

    private fun nodeNavigate(
        service: RemoteAccessibilityService,
        direction: Int,
        message: String,
    ): CommandResultPayload = when (val result = service.navigate(direction)) {
        NavResult.Accepted -> ok(message)
        NavResult.Edge -> ok("At the edge of the list")
        is NavResult.Failed -> throw CommandException(result.code, result.message)
    }

    private fun nodeActivate(service: RemoteAccessibilityService): CommandResultPayload =
        when (val result = service.activate()) {
            NavResult.Accepted -> ok("OK")
            NavResult.Edge -> ok("OK")
            is NavResult.Failed -> throw CommandException(result.code, result.message)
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
        val activity = screenTracker.snapshot()
        val data = JsonObject()
        data.add("volume", Protocol.gson.toJsonTree(volumeState))
        data.add("device", Protocol.gson.toJsonTree(device))
        data.add(
            "connection",
            Protocol.gson.toJsonTree(
                ConnectionInfoPayload(connectionState, lastCommunicationAt),
            ),
        )
        data.add("activity", Protocol.gson.toJsonTree(activity))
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
