package com.d6.remote

import com.google.gson.JsonObject

class CommandException(val code: String, message: String) : Exception(message)

data class ValidatedCommand(
    val action: String,
    val payload: JsonObject?,
)

/**
 * Mirrors the relay's validation so a malformed or unsupported command is
 * rejected on the device before any Android API is touched.
 */
object CommandValidator {
    private val PACKAGE_PATTERN = Regex("^[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)*$")

    fun validate(action: String, payload: JsonObject?): ValidatedCommand {
        if (action !in Actions.ALL) {
            throw CommandException("UNKNOWN_ACTION", "Unknown action: $action")
        }
        when (action) {
            Actions.SET_VOLUME -> {
                val percent = intField(payload, "percent")
                if (percent !in 0..100) {
                    throw CommandException("BAD_PAYLOAD", "percent must be between 0 and 100")
                }
            }
            Actions.LAUNCH_APP -> {
                val packageName = stringField(payload, "packageName")
                if (!PACKAGE_PATTERN.matches(packageName)) {
                    throw CommandException("BAD_PAYLOAD", "packageName has an invalid format")
                }
            }
            Actions.SHOW_NOTIFICATION -> {
                val title = stringField(payload, "title")
                if (title.length !in 1..80) {
                    throw CommandException("BAD_PAYLOAD", "title must be 1-80 characters")
                }
                val message = stringField(payload, "message")
                if (message.length !in 1..200) {
                    throw CommandException("BAD_PAYLOAD", "message must be 1-200 characters")
                }
            }
            else -> {
                if (payload != null && payload.size() > 0) {
                    throw CommandException("BAD_PAYLOAD", "$action does not accept a payload")
                }
            }
        }
        return ValidatedCommand(action, payload)
    }

    private fun intField(payload: JsonObject?, name: String): Int {
        val element = payload?.get(name) ?: throw CommandException("BAD_PAYLOAD", "Missing $name")
        if (!element.isJsonPrimitive) throw CommandException("BAD_PAYLOAD", "$name must be a number")
        return try {
            element.asInt
        } catch (error: Exception) {
            throw CommandException("BAD_PAYLOAD", "$name must be an integer")
        }
    }

    private fun stringField(payload: JsonObject?, name: String): String {
        val element = payload?.get(name) ?: throw CommandException("BAD_PAYLOAD", "Missing $name")
        if (!element.isJsonPrimitive) throw CommandException("BAD_PAYLOAD", "$name must be a string")
        return try {
            element.asString
        } catch (error: Exception) {
            throw CommandException("BAD_PAYLOAD", "$name must be a string")
        }
    }
}
