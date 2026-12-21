package com.d6.remote

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores the relay device token encrypted with an Android Keystore AES/GCM key.
 *
 * Some low-cost TV boxes ship a broken Keystore implementation. If encryption
 * fails, the token is kept in memory only for the life of the process instead of
 * being written in plaintext. The device then re-pairs after a process restart.
 */
class SecureStore(context: Context) {
    private val prefs = context.getSharedPreferences("d6_secure", Context.MODE_PRIVATE)
    private val memory = HashMap<String, String>()
    private val alias = "d6_remote_token_key"

    @Synchronized
    fun putToken(token: String) {
        try {
            val encrypted = encrypt(token)
            prefs.edit().putString(KEY_TOKEN, encrypted).apply()
            memory.remove(KEY_TOKEN)
        } catch (error: Exception) {
            memory[KEY_TOKEN] = token
            prefs.edit().remove(KEY_TOKEN).apply()
        }
    }

    @Synchronized
    fun getToken(): String? {
        memory[KEY_TOKEN]?.let { return it }
        val stored = prefs.getString(KEY_TOKEN, null) ?: return null
        return try {
            decrypt(stored)
        } catch (error: Exception) {
            prefs.edit().remove(KEY_TOKEN).apply()
            null
        }
    }

    @Synchronized
    fun clear() {
        memory.remove(KEY_TOKEN)
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
            Base64.encodeToString(encrypted, Base64.NO_WRAP)
    }

    private fun decrypt(stored: String): String {
        val parts = stored.split(":")
        if (parts.size != 2) throw IllegalArgumentException("Invalid token format")
        val iv = Base64.decode(parts[0], Base64.NO_WRAP)
        val encrypted = Base64.decode(parts[1], Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(encrypted), Charsets.UTF_8)
    }

    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }

        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore",
        )
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private companion object {
        const val KEY_TOKEN = "device_token"
    }
}
