package com.aitrackingsystem.app

import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Choice
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** What a card says when its options are no buttons. */
class ChoiceHintTest {
    private val asks = Waiting("q", "T-01", WaitingKind.Decision, since = 0, question = "Which one?", choices = listOf(Choice("This"), Choice("That")), text = true)
    private fun task(vararg can: String) = BoardTask("T-01", "Colors", "in_progress", can = can.toSet())

    @Test
    fun aChatAtWorkIsAnsweredWhenItPauses() {
        for (w in listOf(asks, asks.copy(choices = emptyList()))) {
            assertEquals(Res.string.choice_working, choiceHint(w, task("task.stop"), null))
            assertEquals(Res.string.choice_computer, choiceHint(w, task(), null))
            assertEquals(Res.string.choice_computer, choiceHint(w, null, null))
        }
    }

    @Test
    fun theOthersSayWhatTheySaidBefore() {
        assertEquals(Res.string.choice_write, choiceHint(asks, task("task.reply", "task.stop"), null))
        assertEquals(Res.string.choice_strong, choiceHint(asks.copy(strong = true), task("task.stop"), null))
        assertNull(choiceHint(asks.copy(choices = emptyList()), task("task.reply"), null))
        assertNull(choiceHint(asks.copy(kind = WaitingKind.SignIn, choices = emptyList()), task("task.stop"), null))
    }
}
