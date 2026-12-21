package com.d6.remote

import com.google.gson.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ProtocolTest {
    @Test
    fun envelopeRoundTripKeepsVersionTypeAndId() {
        val payload = JsonObject().apply { addProperty("percent", 42) }
        val raw = Messages.envelope("COMMAND", "cmd-1", payload)

        val parsed = Messages.parse(raw)

        assertEquals(1, parsed.v)
        assertEquals("COMMAND", parsed.type)
        assertEquals("cmd-1", parsed.id)
        assertEquals(42, parsed.payload!!.asJsonObject.get("percent").asInt)
    }

    @Test
    fun parseRejectsInvalidJson() {
        try {
            Messages.parse("not json")
            fail("Expected ProtocolException")
        } catch (error: ProtocolException) {
            assertEquals("BAD_JSON", error.code)
        }
    }

    @Test
    fun parseRejectsUnsupportedVersion() {
        try {
            Messages.parse("""{"v":2,"type":"COMMAND"}""")
            fail("Expected ProtocolException")
        } catch (error: ProtocolException) {
            assertEquals("UNSUPPORTED_VERSION", error.code)
        }
    }

    @Test
    fun parseRejectsMissingType() {
        try {
            Messages.parse("""{"v":1}""")
            fail("Expected ProtocolException")
        } catch (error: ProtocolException) {
            assertEquals("BAD_ENVELOPE", error.code)
        }
    }

    @Test
    fun volumeStateSerializesWithExpectedFieldNames() {
        val tree = Protocol.gson.toJsonTree(
            VolumeState(level = 7, max = 15, percent = 47, muted = false),
        ).asJsonObject

        assertEquals(7, tree.get("level").asInt)
        assertEquals(15, tree.get("max").asInt)
        assertEquals(47, tree.get("percent").asInt)
        assertTrue(!tree.get("muted").asBoolean)
    }

    @Test
    fun commandResultKeepsDataObject() {
        val data = JsonObject().apply { addProperty("count", 3) }
        val tree = Protocol.gson.toJsonTree(
            CommandResultPayload(success = true, message = "ok", data = data),
        ).asJsonObject

        assertTrue(tree.get("success").asBoolean)
        assertEquals("ok", tree.get("message").asString)
        assertNotNull(tree.get("data"))
        assertEquals(3, tree.get("data").asJsonObject.get("count").asInt)
    }
}
