package com.d6.remote

import kotlin.random.Random

/** Exponential backoff with jitter, capped so a TV stick never hammers the relay. */
class Backoff(
    private val baseMs: Long = 1_000,
    private val maxMs: Long = 30_000,
    private val random: Random = Random.Default,
) {
    private var attempt = 0

    fun nextDelayMs(): Long {
        val exponential = baseMs * (1L shl attempt.coerceAtMost(10))
        val capped = exponential.coerceAtMost(maxMs)
        val jittered = (capped * (0.9 + random.nextDouble() * 0.2)).toLong()
        attempt += 1
        return jittered.coerceAtMost(maxMs)
    }

    fun reset() {
        attempt = 0
    }
}
