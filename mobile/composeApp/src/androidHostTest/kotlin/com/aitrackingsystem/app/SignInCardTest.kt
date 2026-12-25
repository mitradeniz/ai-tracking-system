package com.aitrackingsystem.app

import androidx.compose.runtime.mutableStateMapOf
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals

/** A chat that is signed out: the program's own line does not say where to sign in, so the card does. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class SignInCardTest {
    private fun words(question: String?): List<String> {
        val desk = Desk(noPhone(), mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})
        val waiting = Waiting("q", "T-01", WaitingKind.SignIn, since = 0, question = question)
        return drawnTexts(Look.entries.first()) { WaitingCard(ProjectView("p"), waiting, UiState(stage = UiState.Stage.Ready), desk) }
    }

    @Test
    fun theCardSaysWhereToSignIn() {
        val there = "Somebody has to sign in at the computer."
        assertEquals(listOf("Not logged in", there), words("Not logged in").takeLast(2))
        assertEquals(1, words(null).count { it == there })
    }
}
