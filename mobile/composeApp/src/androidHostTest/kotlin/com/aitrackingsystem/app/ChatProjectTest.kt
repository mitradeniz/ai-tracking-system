package com.aitrackingsystem.app

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.CompletableDeferred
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

/** Whose manager a message goes to: the project that stands above it, and no other. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h844dp-mdpi")
class ChatProjectTest {
    private fun view(id: String, name: String, vararg status: String) = ProjectView(id, name, BoardDoc(tasks = status.mapIndexed { i, s -> BoardTask("T-$i", "t", s) }, waiting = emptyList()), ManagerDoc(enabled = true), on = true)

    private class Sent(val project: String, val text: String, val images: Int)

    /** Takes what is written and keeps whom it was for. */
    private class Writer(all: List<ProjectView>) : Phone by noPhone() {
        override val state = MutableStateFlow(UiState(UiState.Stage.Ready, projects = all, link = Link.Live))
        val sent = mutableListOf<Sent>()
        override fun select(project: String?) = state.update { it.copy(selected = project) }
        override suspend fun write(project: String, text: String, attached: List<Attached>, editing: String?, answerFirst: Boolean, finger: Boolean): Boolean {
            sent += Sent(project, text, attached.size)
            return true
        }
    }

    private val phone = Writer(listOf(view("site", "Landing page", "done", "in_progress"), view("shop", "Shop", "done", "done", "ready", "ready"), view("papers", "Papers", "done")))
    private val drafts = Drafts()

    /** As App.kt picks it. */
    private fun screen(look: Look = Look.Ra) = Screen(look) {
        val s by phone.state.collectAsState()
        ChatScreen(s.projects.find { it.id == s.selected } ?: s.projects.first(), s, phone, drafts)
    }

    private fun Screen.choose(from: String, to: String) {
        touch("Project: $from. Choose another")
        touch(to)
    }

    private fun Screen.written() = field().config.getOrNull(SemanticsProperties.EditableText)?.text

    @Test
    fun aMessageGoesToTheChosenProject() {
        val s = screen()
        assertTrue("You are writing to: Landing page" in s.texts())
        assertFalse("Shop" in s.texts(), "the list is closed")
        s.touch("Project: Landing page. Choose another")
        for (t in listOf("50% · 1 running", "50% · nothing runs", "100% · All done")) assertTrue(t in s.texts(), "$t: ${s.texts()}")
        s.touch("Shop")
        assertFalse("Papers" in s.texts(), "it closes by itself")
        assertTrue("You are writing to: Shop" in s.texts())
        s.write("How is the basket?")
        s.touch("Send")
        assertEquals(listOf("shop" to "How is the basket?"), phone.sent.map { it.project to it.text })
        s.choose("Shop", "Papers")
        s.write("What is missing?")
        s.touch("Send")
        assertEquals("papers" to "What is missing?", phone.sent.last().let { it.project to it.text })
        assertEquals(2, phone.sent.size)
    }

    @Test
    fun whatIsHalfWrittenStaysWithItsProject() {
        val s = screen()
        s.write("For the landing page")
        drafts.attach("site", listOf({ byteArrayOf(1) }))
        s.choose("Landing page", "Shop")
        assertEquals("", s.written())
        assertTrue(SemanticsProperties.Disabled in s.button("Send").config, "there is nothing to send here")
        s.write("For the shop")
        s.touch("Project: Shop. Choose another")
        assertTrue("50% · 1 running · half written" in s.texts(), "${s.texts()}")
        s.touch("Shop")
        s.touch("Send")
        assertEquals(listOf(Triple("shop", "For the shop", 0)), phone.sent.map { Triple(it.project, it.text, it.images) })
        s.choose("Shop", "Landing page")
        assertEquals("For the landing page", s.written())
        s.touch("Send")
        assertEquals(Triple("site", "For the landing page", 1), phone.sent.last().let { Triple(it.project, it.text, it.images) })
    }

    /** A picture takes its time: it is for the project it was chosen in, also when another one is there by then. */
    @Test
    fun aPictureThatComesLateGoesWhereItWasChosen() {
        val s = screen()
        val picture = CompletableDeferred<ByteArray>()
        drafts.attach("site", listOf({ picture.await() }))
        s.choose("Landing page", "Shop")
        picture.complete(byteArrayOf(1))
        s.write("No picture here")
        s.touch("Send")
        assertEquals(Triple("shop", "No picture here", 0), phone.sent.single().let { Triple(it.project, it.text, it.images) })
        assertEquals(1, drafts.of("site").images.size)
        assertTrue(drafts.of("shop").images.isEmpty())
    }

    @Test
    fun theButtonAndTheListAreReadOut() {
        for (look in Look.entries) {
            phone.select(null)
            val s = screen(look)
            assertTrue(SemanticsActions.Expand in s.button("Project: Landing page. Choose another").config)
            s.touch("Project: Landing page. Choose another")
            assertTrue(SemanticsActions.Collapse in s.button("Project: Landing page. Choose another").config)
            val rows = s.nodes().mapNotNull { it.config.getOrNull(SemanticsProperties.Selected) }
            assertEquals(listOf(true, false, false), rows)
            assertTrue("50% done" in s.says(), "the ring")
        }
    }

    /** With one project there is nothing to choose, and nothing that could be mistaken. */
    @Test
    fun oneProjectHasNoList() {
        phone.state.update { it.copy(projects = it.projects.take(1)) }
        val s = screen()
        assertTrue("Landing page" in s.texts())
        assertFalse(s.says().any { it.startsWith("Project:") } || s.texts().any { it.startsWith("You are writing") })
    }

    /** On its side with the keyboard open the header is gone: whom it goes to stands above the field. */
    @Test
    @Config(qualifiers = "en-w800dp-h130dp-land-mdpi")
    fun itSaysWhomItGoesToWhereThereIsLittleRoom() {
        val to = screen().nodes().single { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == "You are writing to: Landing page" } }
        assertTrue(to.boundsInRoot.height > 10 && to.boundsInRoot.top >= 0, "${to.boundsInRoot}")
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w320dp-h900dp-mdpi")
    fun largeTypeStaysOnTheScreen() {
        for (look in Look.entries) {
            phone.select(null)
            // The manager is at work: its button to stop is there too.
            phone.state.update { it.copy(projects = it.projects.map { p -> p.copy(manager = ManagerDoc(enabled = true, running = true)) }) }
            val s = Screen(look) { Large { val now by phone.state.collectAsState(); ChatScreen(now.projects.first(), now, phone, drafts) } }
            s.touch("Proje: Landing page. Başkasını seç")
            s.fits(320)
        }
    }
}
