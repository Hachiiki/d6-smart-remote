package com.d6.remote

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdaterTest {
    private val releaseJson = """
        {
          "tag_name": "v1.2.0",
          "html_url": "https://github.com/Hachiiki/d6-smart-remote/releases/tag/v1.2.0",
          "body": "Adds the dashboard redesign.",
          "assets": [
            {
              "name": "notes.txt",
              "browser_download_url": "https://example.com/notes.txt",
              "size": 10
            },
            {
              "name": "app-debug.apk",
              "browser_download_url": "https://github.com/Hachiiki/d6-smart-remote/releases/download/v1.2.0/app-debug.apk",
              "size": 4267998
            }
          ]
        }
    """.trimIndent()

    @Test
    fun parsesLatestReleaseAndPicksTheApkAsset() {
        val release = Updater.parseRelease(releaseJson)
        assertNotNull(release)
        assertEquals("1.2.0", release!!.version)
        assertEquals("app-debug.apk", release.apkName)
        assertEquals(4267998L, release.sizeBytes)
        assertTrue(
            release.apkUrl.endsWith("/releases/download/v1.2.0/app-debug.apk"),
        )
        assertEquals("Adds the dashboard redesign.", release.notes)
    }

    @Test
    fun returnsNullWhenNoApkAssetExists() {
        val json = """
            { "tag_name": "v1.3.0", "assets": [ { "name": "notes.txt",
              "browser_download_url": "https://example.com/notes.txt", "size": 1 } ] }
        """.trimIndent()
        assertNull(Updater.parseRelease(json))
    }

    @Test
    fun returnsNullForGarbage() {
        assertNull(Updater.parseRelease("not json at all"))
    }

    @Test
    fun detectsNewerVersions() {
        assertTrue(Updater.isNewer("1.0.2", "1.1.0"))
        assertTrue(Updater.isNewer("1.0.2", "v1.0.3"))
        assertTrue(Updater.isNewer("1.0", "1.0.1"))
        assertTrue(Updater.isNewer("1.0.2", "2.0.0"))
    }

    @Test
    fun doesNotFlagEqualOrOlderVersions() {
        assertFalse(Updater.isNewer("1.1.0", "1.1.0"))
        assertFalse(Updater.isNewer("1.1.0", "v1.1.0"))
        assertFalse(Updater.isNewer("1.1.0", "1.0.9"))
        assertFalse(Updater.isNewer("1.1.0", "1.1"))
    }

    @Test
    fun conservativeWhenVersionsAreNotNumeric() {
        assertFalse(Updater.isNewer("1.0.2", "beta-9"))
        assertFalse(Updater.isNewer("snapshot", "1.0"))
    }
}
