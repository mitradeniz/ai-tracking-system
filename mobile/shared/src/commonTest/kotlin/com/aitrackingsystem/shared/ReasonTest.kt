package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals

class ReasonTest {
    @Test
    fun knowsWhatTheComputerWritesItself() {
        assertEquals(Reason.Stopped, Reason.of("Stopped from the tracker. Reply to continue or send it again."))
        assertEquals(Reason.AppClosed, Reason.of("The run stopped when the app closed. Reply to continue or send it again."))
        assertEquals(Reason.YourReply, Reason.of("Waiting for your reply."))
        assertEquals(Reason.AppClosed, Reason.of("The run stopped when the app closed. Send it again or reply to continue."))
        assertEquals(Reason.Limit("Claude Code", 1_767_225_600_000), Reason.of("Usage limit: Claude Code · until 2026-01-01T00:00:00.000Z"))
    }

    @Test
    fun leavesAChatsOwnWords() {
        for (own in listOf("Which color?", "Usage limit: Codex · until soon", "It was Stopped from the tracker.",
            // Only begins like one of them, and asks something else.
            "Stopped from the tracker. May I delete the backups?", "The run stopped when the app closed. May I?", "Waiting for your reply. May I?",
            "Stopped from the tracker.\nMay I?", "Usage limit: May I delete them? · until 2026-01-01T00:00:00.000Z", "Usage limit: Codex CLI · until 2026-01-01T00:00:00.000Z\nMay I?")) assertEquals(Reason.Own(own), Reason.of(own))
    }
}
