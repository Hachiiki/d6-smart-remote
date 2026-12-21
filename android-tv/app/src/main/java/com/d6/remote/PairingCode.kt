package com.d6.remote

import java.security.SecureRandom
import java.util.Locale

object PairingCode {
    private val random = SecureRandom()

    fun generate(): String = String.format(Locale.US, "%06d", random.nextInt(1_000_000))

    fun isValid(code: String): Boolean =
        code.length == 6 && code.all { it in '0'..'9' }
}
