package com.d6.remote

/** Tracks whether our Activity is visible, which affects background launch rules. */
object AppForeground {
    @Volatile
    var isForeground: Boolean = false
}
