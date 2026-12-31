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

/** The computer's name and how it is, at the top of the eye: whole wherever it can be, whatever its name, the phone's width and the size of its letters. */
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

    /** In a line where both fit. Else the name may be cut and never how it is. */
    private fun check(width: Int, live: String, seen: String) {
        for (look in Look.entries) for (large in listOf(false, true)) for (name in listOf("MBP M1 Pro", long)) {
            for ((s, how) in listOf(state(name) to live, state(name, yesterday) to seen)) {
                val r = row(s, look, large)
                val case = "$name, $how, $look, large $large"
                assertEquals(setOf(name, how), r.texts().toSet())
                assertEquals(listOf(1, 1), r.lines(name) + r.lines(how), case)
                assertEquals(name == long, r.cut(name), case)
                assertFalse(r.cut(how), case)
                val (named, said) = r.node(name).boundsInRoot to r.node(how).boundsInRoot
                if (said.top >= named.bottom) assertTrue(name == long || large || how == seen, "$case: there is room for both") else assertTrue(said.left > named.right && name != long, case)
                r.fits(width)
                // The vault and the settings are in the bar.
                assertEquals(1, r.nodes().count { SemanticsActions.OnClick in it.config }, "${r.says()}")
            }
        }
    }

    @Test
    fun itFitsOnAPhone() = check(360, "Live", "Seen ${clockText(yesterday)}")

    @Test
    @Config(qualifiers = "tr-w360dp-h2400dp-mdpi")
    fun inTurkishToo() = check(360, "Canlı", "En son ${clockText(yesterday)}")

    @Test
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    fun andOnTheNarrowestOne() = check(320, "Canlı", "En son ${clockText(yesterday)}")

    /** The button that stops all is beside it, on the narrowest phone too. */
    @Test
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    fun stoppingAllIsBesideTheName() {
        for (name in listOf("MBP M1 Pro", long)) {
            val s = home(state(name))
            val stop = s.button("Durdur").boundsInRoot
            assertEquals(300f, stop.right)
            assertTrue(s.nodes().filter { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { name in it.text } }.all { it.boundsInRoot.right <= stop.left && it.boundsInRoot.top < stop.bottom })
            s.fits(320)
        }
    }

    @Test
    fun whileItConnectsNoNameIsSaid() = assertEquals(listOf("Connecting…"), row(state("MBP M1 Pro").copy(link = Link.Connecting)).texts())
}
