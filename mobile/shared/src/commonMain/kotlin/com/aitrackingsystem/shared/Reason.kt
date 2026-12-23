package com.aitrackingsystem.shared

/**
 * The reasons the computer's app writes itself, in English (packages/server/src/runners/runs.ts, packages/core/src/limit.ts):
 * the screens say them in the phone's language, as the desktop app does. Any other reason is a chat's own words.
 */
sealed interface Reason {
    data object Stopped : Reason
    data object AppClosed : Reason
    data object YourReply : Reason
    data class Limit(val cli: String, val until: Long) : Reason
    data class Own(val text: String) : Reason

    companion object {
        private val limit = Regex("^Usage limit: (.+) · until (\\S+)$")

        fun of(text: String): Reason {
            limit.find(text)?.let { m -> epochMs(m.groupValues[2])?.let { return Limit(m.groupValues[1], it) } }
            return when {
                text.startsWith("Stopped from the tracker.") -> Stopped
                text.startsWith("The run stopped when the app closed.") -> AppClosed
                text == "Waiting for your reply." -> YourReply
                else -> Own(text)
            }
        }
    }
}
