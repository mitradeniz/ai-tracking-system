package com.aitrackingsystem.shared

/**
 * The reasons the computer's app writes itself, in English (packages/server/src/runners/runs.ts, packages/core/src/limit.ts):
 * the screens say them in the phone's language, as the desktop app does. Any other reason is a chat's own words, also one that
 * only begins like these: what a chat asks is never covered by a sentence of the app.
 */
sealed interface Reason {
    data object Stopped : Reason
    data object AppClosed : Reason
    data object YourReply : Reason
    data class Limit(val cli: String, val until: Long) : Reason
    data class Own(val text: String) : Reason

    companion object {
        /** The names of packages/server/src/runners/providers.ts: with any other the words stay as they came. */
        internal val clis = setOf("Codex CLI", "Claude Code", "GitHub Copilot CLI", "Antigravity CLI", "Gemini CLI", "Cursor CLI", "DeepSeek CLI", "Custom command")
        private val limit = Regex("Usage limit: (.+) · until (\\S+)")
        private val stopped = setOf("Stopped from the tracker.", "Stopped from the tracker. Reply to continue or send it again.")
        private val closed = setOf("The run stopped when the app closed. Reply to continue or send it again.", "The run stopped when the app closed. Send it again or reply to continue.")

        fun of(text: String): Reason {
            limit.matchEntire(text)?.takeIf { it.groupValues[1] in clis }?.let { m -> epochMs(m.groupValues[2])?.let { return Limit(m.groupValues[1], it) } }
            return when {
                text in stopped -> Stopped
                text in closed -> AppClosed
                text == "Waiting for your reply." -> YourReply
                else -> Own(text)
            }
        }
    }
}
