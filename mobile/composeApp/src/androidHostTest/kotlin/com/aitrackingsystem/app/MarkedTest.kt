package com.aitrackingsystem.app

import android.app.Application
import android.content.ClipboardManager
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.font.FontWeight
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.ManagerRunDoc
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The manager's answers without their marks; the person's own messages, and what is copied, as they were written. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h2400dp-mdpi")
class MarkedTest {
    private val command = "npm run test -- --project landing-page --reporter verbose --and-more-that-is-wide"
    private val answer = "## Done\nThe **task** is *ready*, see [the PR](https://example.com/1):\n\n1. first\n   - `inner/${"path/".repeat(20)}`\n2. second\n\n```sh\n$command\n```\n> Go **on**?\n\n| Task | State |\n|---|---|\n| T-1 ${"long ".repeat(12)}| done |"
    private val asked = "Is **it** done?\n- or `not`"
    private val view = ProjectView("site", "Landing page", manager = ManagerDoc(enabled = true, log = listOf(ManagerRunDoc("r1", "done", "2026-12-25T08:00:00Z", asked, listOf(PersonMessage("m1", asked, "2026-12-25T08:00:00Z")), answer))), on = true)
    private val state = UiState(UiState.Stage.Ready, projects = listOf(view), link = Link.Live)

    @Test
    fun theAnswerIsShownWithoutItsMarks() {
        for (look in Look.entries) {
            val s = Screen(look) { ChatScreen(view, state, noPhone(), Drafts()) }
            val texts = s.texts()
            for (t in listOf("Done", "The task is ready, see the PR:", "1.", "first", "2.", "second", command, "Go on?", "Task", "State", "done")) assertTrue(t in texts, "$t: $texts")
            assertTrue(asked in texts, "the person's own words: $texts")
            val said = s.nodes().flatMap { it.config.getOrNull(SemanticsProperties.Text).orEmpty() }.single { it.text.startsWith("The task") }
            assertEquals("task", said.spanStyles.filter { it.item.fontWeight == FontWeight.Bold }.joinToString { said.text.substring(it.start, it.end) })
            assertEquals("https://example.com/1", (said.getLinkAnnotations(0, said.length).single().item as LinkAnnotation.Url).url)
            assertEquals(listOf("Done"), s.nodes().filter { SemanticsProperties.Heading in it.config }.flatMap { it.config.getOrNull(SemanticsProperties.Text).orEmpty() }.map { it.text }.filter { it == "Done" })
        }
    }

    @Test
    fun whatIsCopiedHasItsMarks() {
        val s = Screen(Look.Ra) { ChatScreen(view, state, noPhone(), Drafts()) }
        // The last one on the screen is the answer's.
        s.touch("Copy")
        val clips = RuntimeEnvironment.getApplication().getSystemService(Application.CLIPBOARD_SERVICE) as ClipboardManager
        assertEquals(answer, clips.primaryClip!!.getItemAt(0).text.toString())
    }

    /** What is too wide moves in its own place; the screen stays where it is. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "en-w320dp-h4000dp-mdpi")
    fun nothingGoesOverTheEdge() {
        for (look in Look.entries) {
            Screen(look) { ChatScreen(view, state, noPhone(), Drafts()) }.fits(320)
            val s = Screen(look) { Large { ChatScreen(view, state, noPhone(), Drafts()) } }
            s.fits(320)
            assertTrue(s.nodes().any { n -> n.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange)?.let { it.maxValue() > 0 } == true }, "the command can be moved")
        }
    }
}
