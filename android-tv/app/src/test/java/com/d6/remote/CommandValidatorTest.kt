package com.d6.remote

import com.google.gson.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

class CommandValidatorTest {
    @Test
    fun acceptsNoPayloadActions() {
        val result = CommandValidator.validate(Actions.VOLUME_UP, null)
        assertEquals(Actions.VOLUME_UP, result.action)
    }

    @Test
    fun acceptsSetVolumeInRange() {
        val payload = JsonObject().apply { addProperty("percent", 55) }
        val result = CommandValidator.validate(Actions.SET_VOLUME, payload)
        assertEquals(Actions.SET_VOLUME, result.action)
        assertEquals(55, result.payload!!.get("percent").asInt)
    }

    @Test
    fun rejectsSetVolumeOutOfRange() {
        try {
            CommandValidator.validate(
                Actions.SET_VOLUME,
                JsonObject().apply { addProperty("percent", 101) },
            )
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("BAD_PAYLOAD", error.code)
        }
    }

    @Test
    fun acceptsValidPackageName() {
        val payload = JsonObject().apply { addProperty("packageName", "com.netflix.mediaclient") }
        val result = CommandValidator.validate(Actions.LAUNCH_APP, payload)
        assertEquals("com.netflix.mediaclient", result.payload!!.get("packageName").asString)
    }

    @Test
    fun rejectsInvalidPackageName() {
        try {
            CommandValidator.validate(
                Actions.LAUNCH_APP,
                JsonObject().apply { addProperty("packageName", "not a package") },
            )
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("BAD_PAYLOAD", error.code)
        }
    }

    @Test
    fun rejectsUnexpectedPayload() {
        try {
            CommandValidator.validate(
                Actions.VOLUME_UP,
                JsonObject().apply { addProperty("percent", 10) },
            )
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("BAD_PAYLOAD", error.code)
        }
    }

    @Test
    fun acceptsNotificationWithValidFields() {
        val payload = JsonObject().apply {
            addProperty("title", "Dinner's ready")
            addProperty("message", "Come to the kitchen!")
        }
        val result = CommandValidator.validate(Actions.SHOW_NOTIFICATION, payload)
        assertEquals(Actions.SHOW_NOTIFICATION, result.action)
        assertEquals("Dinner's ready", result.payload!!.get("title").asString)
    }

    @Test
    fun rejectsNotificationWithoutMessage() {
        try {
            CommandValidator.validate(
                Actions.SHOW_NOTIFICATION,
                JsonObject().apply { addProperty("title", "Only a title") },
            )
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("BAD_PAYLOAD", error.code)
        }
    }

    @Test
    fun rejectsOverlongNotificationMessage() {
        try {
            CommandValidator.validate(
                Actions.SHOW_NOTIFICATION,
                JsonObject().apply {
                    addProperty("title", "Title")
                    addProperty("message", "x".repeat(201))
                },
            )
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("BAD_PAYLOAD", error.code)
        }
    }

    @Test
    fun rejectsUnknownAction() {
        try {
            CommandValidator.validate("TELEPORT", null)
            fail("Expected CommandException")
        } catch (error: CommandException) {
            assertEquals("UNKNOWN_ACTION", error.code)
        }
    }

    @Test
    fun acceptsPowerMenuAndHistoryActionsWithoutPayload() {
        for (action in listOf(
            Actions.OPEN_POWER_MENU,
            Actions.GET_MESSAGE_HISTORY,
            Actions.CLEAR_MESSAGE_HISTORY,
        )) {
            val result = CommandValidator.validate(action, null)
            assertEquals(action, result.action)
        }
    }

    @Test
    fun rejectsPayloadOnPowerMenuAndHistoryActions() {
        for (action in listOf(
            Actions.OPEN_POWER_MENU,
            Actions.GET_MESSAGE_HISTORY,
            Actions.CLEAR_MESSAGE_HISTORY,
        )) {
            try {
                CommandValidator.validate(action, JsonObject().apply { addProperty("x", 1) })
                fail("Expected CommandException for $action")
            } catch (error: CommandException) {
                assertEquals("BAD_PAYLOAD", error.code)
            }
        }
    }
}
