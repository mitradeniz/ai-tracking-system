package com.aitrackingsystem.app

import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.RequestBy
import com.aitrackingsystem.shared.ShownRequest
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The bar at the bottom: its five places, how much waits on the eye, and where back goes. With the vault in it: VaultScreenTest. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w360dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DockTest {
    private val english = listOf("Projects", "Vault", "Eye: 3 waiting for you", "Manager", "Settings")
    private val turkish = listOf("Projeler", "Kasa", "Göz: seni bekleyen 3", "Yönetici", "Ayarlar")

    private val request = ChatRequest("mac", "Mac mini", RequestAction.Folder, 1, ShownRequest("1".padStart(16, '0'), "", "folder", RequestBy("claude-a", "Claude A", "Shop"), "Shop", folder = "~/code", why = "Reason"))
    private val tasks = listOf(BoardTask("T-1", "Prices", "blocked"), BoardTask("T-2", "Footer", "in_progress"))
    private fun state(vararg requests: ChatRequest) = UiState(UiState.Stage.Ready, link = Link.Live, projects = listOf(ProjectView("site", "Landing", BoardDoc(tasks = tasks, waiting = listOf(Waiting("T-1:1", "T-1", kind = WaitingKind.entries.first(), question = "Which price?", since = 1_766_000_000_000))), requests = requests.toList(), on = true)))

    private fun Screen.tabs(): List<SemanticsNode> = nodes().filter { it.config.getOrNull(SemanticsProperties.Role) == Role.Tab }
    private fun SemanticsNode.name(): String = config.getOrNull(SemanticsProperties.ContentDescription)?.single() ?: children.firstNotNullOf { it.config.getOrNull(SemanticsProperties.Text) }.single().text
    private fun Screen.chosen() = tabs().filter { it.config.getOrNull(SemanticsProperties.Selected) == true }.map { it.name() }

    private fun Screen.laid(word: String): TextLayoutResult = nodes().single { it.config.getOrNull(SemanticsProperties.Text)?.singleOrNull()?.text == word }
        .let { n -> mutableListOf<TextLayoutResult>().also { n.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single() }

    /** What a screen reader finds, in its order. */
    private fun Screen.heard(): List<String> {
        fun all(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::all)
        fun views(v: View): List<View> = listOf(v) + if (v is ViewGroup) (0 until v.childCount).flatMap { views(v.getChildAt(it)) } else emptyList()
        return views(activity.window.decorView).filterIsInstance<ViewRootForTest>().flatMap { all(it.semanticsOwner.rootSemanticsNode) }
            .flatMap { n -> n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }
    }

    private fun fits(width: Int, names: List<String>, whole: Boolean) {
        for (look in Look.entries) for (type in listOf(1f, 1.5f, 2f)) {
            // The words by themselves, as large as the bar writes them.
            fun alone(type: Float) = Screen(look) { CompositionLocalProvider(LocalDensity provides Density(1f, type)) { Column { for (n in names) Text(n, fontSize = 12.sp, letterSpacing = 0.sp, fontWeight = FontWeight.Medium, maxLines = 1) } } }
                .let { a -> names.filter { it != names[2] }.associateWith { a.laid(it).size.width } }
            val normal = alone(1f)
            val alone = alone(minOf(type, 1.3f))
            var went: Place? = null
            val s = Screen(look) { 
                CompositionLocalProvider(LocalDensity provides Density(1f, type)) { Column { Dock(state(request), Place.Vault, vault = true, wanted = 1) { went = it } } }
            }
            assertEquals(names, s.tabs().map { it.name() })
            assertEquals(listOf(names[1]), s.chosen())
            s.fits(width)
            val seen = s.tabs().map { it.boundsInRoot }
            for ((n, at) in names.zip(seen)) assertTrue(at.width >= 48f && at.height >= 48f && at.left >= 0f && at.right <= width, "$n: $at, $look, type $type")
            for ((a, b) in seen.zipWithNext()) assertTrue(a.right <= b.left, "$a over $b")
            for (word in names - names[2]) {
                val laid = s.laid(word)
                assertFalse(laid.hasVisualOverflow, "$word, $look, type $type")
                // Not made smaller to get there, where a phone is as wide as most. Only large type in the look whose letters are all as wide: not below what they are else.
                if (whole) assertTrue(laid.size.width >= if (look.mono) normal.getValue(word) else alone.getValue(word), "$word, $look, type $type: ${laid.size} of ${alone[word]}")
            }
            for ((n, to) in names.zip(listOf(Place.Project, Place.Vault, Place.Home, Place.Chat, Place.Settings))) {
                s.touch(n)
                assertEquals(to, went)
            }
        }
    }

    @Test
    fun itsWordsFit() = fits(360, english, true)

    @Test
    @Config(qualifiers = "tr-w360dp-h800dp-mdpi")
    fun inTurkishToo() = fits(360, turkish, true)

    @Test
    @Config(qualifiers = "tr-w320dp-h800dp-mdpi")
    fun andOnTheNarrowestOne() = fits(320, turkish, false)

    @Test
    fun theEyeSaysHowMuchWaits() {
        var state by mutableStateOf(state())
        var wanted by mutableStateOf(0)
        val s = Screen(Look.Ra) { Column { Dock(state, Place.Home, vault = false, wanted = wanted) {} } }
        fun says(what: String, number: String?) {
            s.waitFor(what) { s.tabs().map { it.name() } == listOf("Projects", what, "Manager", "Settings") }
            // The number is seen, and is read out once: with the eye.
            assertEquals(listOfNotNull(number), s.texts().filter { it.toIntOrNull() != null })
            assertEquals(listOf("Projects", what, "Manager", "Settings"), s.heard())
        }
        says("Eye: 1 waiting for you", "1")
        state = state(request)
        says("Eye: 2 waiting for you", "2")
        wanted = 1
        says("Eye: 3 waiting for you", "3")
        // Whether the rest still waits nobody knows; the vault works without the computer.
        state = state.copy(link = Link.Lost)
        says("Eye: 1 waiting for you", "1")
        wanted = 0
        says("Eye: what waits for you", null)
    }

    private class Looked(first: UiState) : Phone by noPhone() {
        override val state = MutableStateFlow(first)
        override fun select(project: String?) = state.update { it.copy(selected = project) }
        override suspend fun watchPresence() = Unit
        override suspend fun watchVitals() = Unit
    }

    private fun Screen.back() = activity.onBackPressedDispatcher.onBackPressed()

    @Test
    fun backFromAPlaceIsTheEyeAndFromAPageWhereOneCameFrom() {
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val s = Screen(Look.Ra) { App(Looked(state()), settings, Drafts()) }
        val eye = "Eye: 1 waiting for you"
        fun at(tab: String, text: String? = null) = s.waitFor("$tab, $text") { s.chosen() == listOf(tab) && (text == null || text in s.texts()) }
        at(eye)
        for (first in listOf("Projects", "Manager", "Settings")) for (then in listOf("Projects", "Manager", "Settings")) {
            s.touch(first)
            at(first)
            s.touch(then)
            at(then)
            s.back()
            at(eye)
        }
        // A page of the settings: back is the settings, and so is their place in the bar.
        for (leave in listOf({ s.back() }, { s.touch("Settings") })) {
            s.touch("Settings")
            at("Settings", "Remove this phone".takeIf { it in s.texts() })
            assertFalse("Back" in s.texts(), "nothing to go back to but the eye")
            s.touch("How your computers are doing")
            at("Settings", "Back")
            leave()
            s.waitFor("the settings") { "How your computers are doing" in s.texts() && "Back" !in s.texts() }
            s.back()
            at(eye)
        }
        // A project, and back to the eye; its name is above its tasks.
        s.touch("Projects")
        at("Projects", "Prices")
        assertTrue("Landing" in s.texts())
        s.touch("Prices")
        s.waitFor("the task") { "Landing · T-1" in s.texts() }
        s.back()
        s.waitFor("the project") { "Landing · T-1" !in s.texts() && "Prices" in s.texts() }
        s.back()
        at(eye)
    }
}
