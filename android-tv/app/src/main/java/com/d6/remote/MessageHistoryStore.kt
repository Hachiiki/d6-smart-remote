package com.d6.remote

import android.content.Context
import com.google.gson.JsonSyntaxException
import com.google.gson.annotations.SerializedName
import java.io.File
import java.util.ArrayDeque
import java.util.UUID

/**
 * Persistence backend for the message history. Abstract so the store's logic
 * (dedupe, cap, ordering, clear) is unit-testable on the plain JVM — the
 * production implementation is a JSON file, mirroring the project's
 * no-database storage approach.
 */
interface HistoryPersistence {
    /** The raw persisted document, or null when nothing was stored yet. */
    fun load(): String?

    /** Persists the document. Implementations must write atomically. */
    fun save(text: String)
}

/**
 * Stores the history as a single JSON document in the app's private files
 * directory. The write is atomic (temp file + rename) so a crash mid-write
 * can never corrupt the previous history.
 */
class FileHistoryPersistence(context: Context) : HistoryPersistence {
    private val file = File(context.filesDir, FILE_NAME)

    override fun load(): String? = if (file.exists()) file.readText() else null

    override fun save(text: String) {
        val directory = file.parentFile ?: return
        if (!directory.exists()) directory.mkdirs()
        val temp = File(directory, "$FILE_NAME.tmp")
        temp.writeText(text)
        if (!temp.renameTo(file)) {
            // Rename can fail across some filesystems; fall back to a copy.
            temp.copyTo(file, overwrite = true)
            temp.delete()
        }
    }

    private companion object {
        const val FILE_NAME = "message_history.json"
    }
}

/**
 * On-disk document shape. Fields are nullable because Gson instantiates
 * without running the constructor: a field missing from the JSON shows up as
 * null (or 0 for primitives) instead of the Kotlin default, and [load]
 * validates everything before the document is used.
 */
private data class HistoryDocument(
    @SerializedName("version") val version: Int = 1,
    /** Newest first. */
    @SerializedName("entries") val entries: List<MessageHistoryEntry>? = null,
    /** Recently seen relay command ids, used to drop duplicate deliveries. */
    @SerializedName("recentKeys") val recentKeys: List<String>? = null,
)

/**
 * Persistent, on-device record of the messages the D6 has received from the
 * paired web remote. The device is the source of truth: history survives app
 * restarts and relay restarts, stays bound to this physical stick, and the
 * browser reads it back with GET_MESSAGE_HISTORY.
 *
 * Design notes:
 * - Bounded ring buffer ([MAX_ENTRIES]) — old messages fall off the end.
 * - Duplicate protection: every relay COMMAND carries a correlation id; the
 *   store remembers the most recent ids and silently ignores a repeat of one
 *   already recorded message, so a reconnected socket or a re-delivered
 *   command can never produce a double entry.
 * - Message content is the only thing stored. No tokens, cookies, relay URLs
 *   or any other authentication material ever enters this file.
 */
class MessageHistoryStore(private val persistence: HistoryPersistence) {
    private var document: HistoryDocument = load()
    private val recentKeys = ArrayDeque<String>(document.recentKeys.orEmpty())

    /** Adds an entry unless [dedupeKey] was already recorded before. */
    @Synchronized
    fun record(entry: MessageHistoryEntry, dedupeKey: String?): Boolean {
        if (dedupeKey != null) {
            if (recentKeys.contains(dedupeKey)) return false
            recentKeys.addLast(dedupeKey)
            while (recentKeys.size > MAX_DEDUPE_KEYS) recentKeys.removeFirst()
        }
        val entries = ArrayList<MessageHistoryEntry>(MAX_ENTRIES)
        entries.add(entry)
        entries.addAll(document.entries.orEmpty().take(MAX_ENTRIES - 1))
        document = HistoryDocument(
            version = 1,
            entries = entries,
            recentKeys = recentKeys.toList(),
        )
        persist()
        return true
    }

    /** Stored entries, newest first. Returns a defensive copy. */
    @Synchronized
    fun entries(): List<MessageHistoryEntry> = document.entries.orEmpty().toList()

    /** Removes every entry (and the dedupe keys). */
    @Synchronized
    fun clear() {
        recentKeys.clear()
        document = HistoryDocument(version = 1, entries = emptyList(), recentKeys = emptyList())
        persist()
    }

    private fun load(): HistoryDocument {
        val raw = try {
            persistence.load()
        } catch (error: Exception) {
            OverlayLog.w("Could not read message history; starting empty", error.message)
            null
        }
        if (raw.isNullOrBlank()) return HistoryDocument()
        return try {
            val parsed = Protocol.gson.fromJson(raw, HistoryDocument::class.java)
            if (parsed == null || parsed.version != 1 ||
                parsed.entries == null || parsed.recentKeys == null
            ) {
                OverlayLog.w("Message history file unusable; starting empty")
                HistoryDocument()
            } else {
                parsed
            }
        } catch (error: JsonSyntaxException) {
            // A corrupted history file must never break the remote; start over.
            OverlayLog.w("Message history file was corrupt; starting empty", error.message)
            HistoryDocument()
        }
    }

    private fun persist() {
        try {
            persistence.save(Protocol.gson.toJson(document))
        } catch (error: Exception) {
            OverlayLog.w("Could not save message history", error.message)
        }
    }

    companion object {
        /** How many entries are kept (matches MESSAGE_HISTORY_LIMIT in shared/protocol). */
        const val MAX_ENTRIES = 200

        /** How many recent relay command ids are remembered for dedupe. */
        const val MAX_DEDUPE_KEYS = 512

        /** Creates a fresh entry id for a message received right now. */
        fun newEntryId(): String = UUID.randomUUID().toString()

        /** Sender label for messages that arrive from the paired web remote. */
        const val SENDER_WEB_REMOTE = "Web remote"
    }
}
