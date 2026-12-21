package com.d6.remote

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingAndBackoffTest {
    @Test
    fun pairingCodesAreSixDigits() {
        repeat(200) {
            val code = PairingCode.generate()
            assertEquals(6, code.length)
            assertTrue(PairingCode.isValid(code))
            assertTrue(code.all { it in '0'..'9' })
        }
    }

    @Test
    fun pairingCodeValidationRejectsMalformedCodes() {
        assertFalse(PairingCode.isValid("12345"))
        assertFalse(PairingCode.isValid("1234567"))
        assertFalse(PairingCode.isValid("12345a"))
        assertFalse(PairingCode.isValid(""))
    }

    @Test
    fun backoffGrowsAndCapsAtThirtySeconds() {
        val backoff = Backoff(baseMs = 1_000, maxMs = 30_000, random = Random(1))
        val delays = List(12) { backoff.nextDelayMs() }

        assertTrue(delays.all { it in 900..30_000 })
        assertTrue(delays.last() >= 27_000)
        assertTrue(delays.first() < delays.last())
    }

    @Test
    fun backoffResetsAfterSuccess() {
        val backoff = Backoff(baseMs = 1_000, maxMs = 30_000, random = Random(1))
        repeat(5) { backoff.nextDelayMs() }
        backoff.reset()
        val afterReset = backoff.nextDelayMs()
        assertTrue(afterReset < 2_000)
    }
}
