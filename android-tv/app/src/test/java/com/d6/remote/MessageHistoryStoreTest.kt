package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** In-memory persistence so the store's logic runs on the plain JVM. */
private class FakePersistence : HistoryPersistence {
    var text: String? = null
    var saveCount = 0

    override fun load(): String? = text

    override fun save(text: String) {
        this.text = text
        saveCount += 1
    }
}

class MessageHistoryStoreTest {
    private fun entry(
        id: String,
        receivedAt: Long,
        delivered: Boolean = true,
        deliveryMethod: String? = "accessibility_overlay",
    ) = MessageHistoryEntry(
        id = id,
        title = "Title $id",
        message = "Message $id",
        sender = MessageHistoryStore.SENDER_WEB_REMOTE,
        receivedAt = receivedAt,
        delivered = delivered,
        deliveryMethod = if (delivered) deliveryMethod else null,
    )

    @Test
    fun recordsEntriesNewestFirst() {
        val store = MessageHistoryStore(FakePersistence())
        assertTrue(store.record(entry("a", 1_000), dedupeKey = "cmd_a"))
        assertTrue(store.record(entry("b", 2_000), dedupeKey = "cmd_b"))
        val entries = store.entries()
        assertEquals(listOf("b", "a"), entries.map { it.id })
        assertEquals(2_000L, entries[0].receivedAt)
        assertEquals("Web remote", entries[0].sender)
        assertEquals("accessibility_overlay", entries[0].deliveryMethod)
    }

    @Test
    fun duplicateCommandIdIsRecordedOnlyOnce() {
        val store = MessageHistoryStore(FakePersistence())
        assertTrue(store.record(entry("a", 1_000), dedupeKey = "cmd_same"))
        assertFalse("duplicate delivery must not create a second entry", store.record(entry("b", 2_000), dedupeKey = "cmd_same"))
        assertEquals(listOf("a"), store.entries().map { it.id })
    }

    @Test
    fun retriedDeliveryWithFreshIdIsARealNewEntry() {
        val store = MessageHistoryStore(FakePersistence())
        assertTrue(store.record(entry("a", 1_000), dedupeKey = "cmd_1"))
        assertTrue(store.record(entry("b", 2_000), dedupeKey = "cmd_2"))
        assertEquals(listOf("b", "a"), store.entries().map { it.id })
    }

    @Test
    fun nullDedupeKeyAlwaysRecords() {
        val store = MessageHistoryStore(FakePersistence())
        assertTrue(store.record(entry("a", 1_000), dedupeKey = null))
        assertTrue(store.record(entry("b", 2_000), dedupeKey = null))
        assertEquals(2, store.entries().size)
    }

    @Test
    fun capsHistoryAtTheLimit() {
        val persistence = FakePersistence()
        val store = MessageHistoryStore(persistence)
        for (i in 0 until MessageHistoryStore.MAX_ENTRIES + 25) {
            store.record(entry("e$i", i.toLong()), dedupeKey = "cmd_$i")
        }
        val entries = store.entries()
        assertEquals(MessageHistoryStore.MAX_ENTRIES, entries.size)
        // Newest kept, oldest fell off.
        assertEquals("e${MessageHistoryStore.MAX_ENTRIES + 24}", entries.first().id)
        assertEquals("e25", entries.last().id)
    }

    @Test
    fun clearEmptiesHistoryAndDedupeKeys() {
        val persistence = FakePersistence()
        val store = MessageHistoryStore(persistence)
        store.record(entry("a", 1_000), dedupeKey = "cmd_a")
        store.clear()
        assertTrue(store.entries().isEmpty())
        // The cleared store persists an empty document…
        assertEquals(0, MessageHistoryStore(persistence).entries().size)
        // …and a re-delivery of an old command id is a new entry again.
        assertTrue(store.record(entry("b", 2_000), dedupeKey = "cmd_a"))
        assertEquals(listOf("b"), store.entries().map { it.id })
    }

    @Test
    fun historySurvivesRestartViaPersistence() {
        val persistence = FakePersistence()
        MessageHistoryStore(persistence).apply {
            record(entry("a", 1_000), dedupeKey = "cmd_a")
            record(entry("b", 2_000), dedupeKey = "cmd_b")
        }
        val reopened = MessageHistoryStore(persistence)
        assertEquals(listOf("b", "a"), reopened.entries().map { it.id })
        // Dedupe keys survive the restart too.
        assertFalse(reopened.record(entry("c", 3_000), dedupeKey = "cmd_b"))
        assertEquals(listOf("b", "a"), reopened.entries().map { it.id })
    }

    @Test
    fun failedDeliveryIsRecordedAsNotDelivered() {
        val store = MessageHistoryStore(FakePersistence())
        store.record(
            MessageHistoryEntry(
                id = "f1",
                title = "T",
                message = "M",
                sender = MessageHistoryStore.SENDER_WEB_REMOTE,
                receivedAt = 5_000,
                delivered = false,
                deliveryMethod = null,
            ),
            dedupeKey = "cmd_f",
        )
        val stored = store.entries().single()
        assertFalse(stored.delivered)
        assertEquals(null, stored.deliveryMethod)
    }

    @Test
    fun corruptFileStartsEmptyInsteadOfCrashing() {
        val persistence = FakePersistence().apply { text = "{ not valid json" }
        val store = MessageHistoryStore(persistence)
        assertTrue(store.entries().isEmpty())
        assertTrue(store.record(entry("fresh", 1L), dedupeKey = "cmd_x"))
        assertEquals(listOf("fresh"), store.entries().map { it.id })
    }

    @Test
    fun unknownDocumentVersionStartsEmpty() {
        val persistence = FakePersistence().apply {
            text = """{"version":99,"entries":[{"id":"x"}],"recentKeys":[]}"""
        }
        val store = MessageHistoryStore(persistence)
        assertTrue(store.entries().isEmpty())
    }

    @Test
    fun everyRecordPersists() {
        val persistence = FakePersistence()
        val store = MessageHistoryStore(persistence)
        store.record(entry("a", 1L), dedupeKey = "cmd_a")
        store.record(entry("b", 2L), dedupeKey = "cmd_b")
        assertEquals(2, persistence.saveCount)
    }
}
