package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals

/** A phone that lies on its side, with the keyboard open: little height is left, and what is written has to be seen. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w800dp-h400dp-land-mdpi")
class LowScreenTest {
    /** How much of the send button can be seen, in dp, and whether the screen says who it is with. */
    private fun chat(height: Int): Pair<Int, Boolean> {
        val state = UiState(stage = UiState.Stage.Ready, strong = StrongView(StrongView.Stage.Off, Biometry.Ready))
        val nodes = drawn(Look.entries.first()) { Box(Modifier.height(height.dp)) { ChatScreen(ProjectView("p"), state, noPhone(), Drafts()) } }
        val send = nodes.single { it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().contains("Send") }
        return send.boundsInRoot.height.toInt() to nodes.any { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text.startsWith("Manager") } }
    }

    @Test
    fun theFieldStaysInViewAboveTheKeyboard() {
        val whole = chat(400)
        assertEquals(true, whole.second)
        for (height in listOf(200, 110, 80)) assertEquals(whole.first to false, chat(height), "$height dp")
    }
}
