package com.aitrackingsystem.app

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The computer's name and how it is, at the top of the eye: a line each, whatever its name, the phone's width and the size of its letters. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "en-w360dp-h2400dp-mdpi")
class TopRowTest {
    private val long = "The computer of the meeting room on the second floor"
    private val yesterday = 1_766_000_000_000

    private fun state(name: String, seen: Long? = null) =
        UiState(UiState.Stage.Ready, projects = listOf(ProjectView("p", "Landing", BoardDoc(tasks = emptyList()), computerName = name, on = true)), link = if (seen == null) Link.Live else Link.Lost, seen = seen)

    private fun row(s: UiState, look: Look = Look.Ra, large: Boolean = false) = Screen(look) { if (large) Large { TopRow(s, null) {} } else TopRow(s, null) {} }
    private fun home(s: UiState) = Screen(Look.Ra) { HomeScreen(s, Desk(noPhone(), mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})) }

    private fun Screen.node(text: String): SemanticsNode = nodes().single { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == text } }
    private fun Screen.cut(text: String): Boolean = mutableListOf<TextLayoutResult>().also { node(text).config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single().let { it.isLineEllipsized(0) }

    private fun check(width: Int, live: String, seen: String) {
        for (look in Look.entries) for (large in listOf(false, true)) for (name in listOf("MBP M1 Pro", long)) {
            for ((s, how) in listOf(state(name) to live, state(name, yesterday) to seen)) {
                val r = row(s, look, large)
                assertEquals(listOf(name, how), r.texts())
                assertEquals(listOf(1, 1), r.lines(name) + r.lines(how), "$name, $how, $look, large $large")
                assertEquals(name == long, r.cut(name), "$name, $look, large $large")
                assertFalse(r.cut(how), "$how, $look, large $large")
                r.fits(width)
                // The vault and the settings are in the bar.
                assertEquals(1, r.nodes().count { SemanticsActions.OnClick in it.config }, "${r.says()}")
            }
        }
    }

    @Test
    fun aLineEachOnAPhone() = check(360, "Live", "Seen ${clockText(yesterday)}")

    @Test
    @Config(qualifiers = "tr-w360dp-h2400dp-mdpi")
    fun inTurkishToo() = check(360, "Canlı", "En son ${clockText(yesterday)}")

    @Test
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    fun andOnTheNarrowestOne() = check(320, "Canlı", "En son ${clockText(yesterday)}")

    @Test
    fun stoppingAllIsBelowTheHeadlineOnAPhone() {
        val s = home(state("MBP M1 Pro"))
        assertTrue(s.button("Stop everything").boundsInRoot.top > s.node("Live").boundsInRoot.bottom + 200, "below the eye")
        assertEquals(320f, s.button("Stop everything").boundsInRoot.width)
    }

    @Test
    @Config(qualifiers = "en-w800dp-h1200dp-mdpi")
    fun andBesideTheNameWhereThereIsRoom() {
        val s = home(state("MBP M1 Pro"))
        assertTrue(s.button("Stop everything").boundsInRoot.let { it.top < s.node("Live").boundsInRoot.bottom && it.width < 200 })
    }

    @Test
    fun whileItConnectsNoNameIsSaid() = assertEquals(listOf("Connecting…"), row(state("MBP M1 Pro").copy(link = Link.Connecting)).texts())
}
