package com.d6.remote

import android.content.Context
import android.media.AudioManager

/**
 * Media-volume control through AudioManager.
 *
 * Android TV devices differ: some expose a real STREAM_MUSIC range, others use
 * fixed volume or route volume over HDMI-CEC. Every mutation is verified by
 * reading the stream back, and a no-op is reported as VOLUME_UNAVAILABLE rather
 * than as success.
 */
class VolumeController(context: Context) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val settings = SettingsStore(context)

    fun state(): VolumeState {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val level = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        val muted = settings.mutedByApp || audio.isStreamMute(AudioManager.STREAM_MUSIC)
        val percent = if (max <= 0) 0 else Math.round(level * 100.0 / max).toInt()
        return VolumeState(level, max, percent, muted)
    }

    fun up(): VolumeState = adjust(AudioManager.ADJUST_RAISE)

    fun down(): VolumeState = adjust(AudioManager.ADJUST_LOWER)

    private fun adjust(direction: Int): VolumeState {
        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, 0)
        } catch (error: SecurityException) {
            throw CommandException("VOLUME_UNAVAILABLE", "Android denied the volume change")
        }
        settings.mutedByApp = false
        return state()
    }

    fun setPercent(percent: Int): VolumeState {
        val clamped = percent.coerceIn(0, 100)
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (max <= 0) {
            throw CommandException(
                "VOLUME_UNAVAILABLE",
                "This D6 reports no media volume range; it may use fixed or HDMI volume",
            )
        }
        val target = Math.round(clamped / 100.0 * max).toInt()
        try {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
        } catch (error: SecurityException) {
            throw CommandException("VOLUME_UNAVAILABLE", "Android denied the volume change")
        }
        settings.mutedByApp = false
        val after = state()
        if (after.level != target) {
            throw CommandException(
                "VOLUME_UNAVAILABLE",
                "The media volume did not change; this D6 may use fixed volume or HDMI-CEC volume",
            )
        }
        return after
    }

    fun mute(): VolumeState {
        val current = state()
        if (current.muted) return current
        if (current.level > 0) settings.volumeBeforeMute = current.level

        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
        } catch (error: SecurityException) {
            // Fall through to the volume-zero fallback below.
        }
        if (!audio.isStreamMute(AudioManager.STREAM_MUSIC)) {
            try {
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
            } catch (error: SecurityException) {
                throw CommandException("VOLUME_UNAVAILABLE", "Android denied the mute request")
            }
        }

        val after = state()
        if (after.level != 0 && !audio.isStreamMute(AudioManager.STREAM_MUSIC)) {
            settings.mutedByApp = false
            throw CommandException(
                "VOLUME_UNAVAILABLE",
                "The media volume did not mute; this D6 may use fixed or HDMI volume",
            )
        }
        settings.mutedByApp = true
        return state()
    }

    fun unmute(): VolumeState {
        val wasMuted = settings.mutedByApp || audio.isStreamMute(AudioManager.STREAM_MUSIC)
        if (!wasMuted) return state()

        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
        } catch (error: SecurityException) {
            // Fall through to restoring the saved volume.
        }

        if (audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) {
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            if (max <= 0) {
                throw CommandException("VOLUME_UNAVAILABLE", "This D6 reports no media volume range")
            }
            val saved = settings.volumeBeforeMute
            val restore = if (saved in 1..max) saved else Math.max(1, Math.round(max * 0.3).toInt())
            try {
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, restore, 0)
            } catch (error: SecurityException) {
                throw CommandException("VOLUME_UNAVAILABLE", "Android denied the unmute request")
            }
        }
        settings.mutedByApp = false
        return state()
    }
}
