package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import com.aitrackingsystem.shared.Access
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** How far each project is, and a project's own page. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h2400dp-mdpi")
class ProjectScreensTest {
    private fun task(n: Int, status: String) = BoardTask("T-$n", "Task $n", status, agent = "ui", at = "2026-12-01T00:${(n / 60).toString().padStart(2, '0')}:${(n % 60).toString().padStart(2, '0')}.000Z")

    /** The design's: 128 of 150 done. */
    private val shop = ProjectView(
        "shop", "Shop",
        BoardDoc(
            chats = listOf(BoardChat("ui", "Interface", Access.Edit)),
            tasks = List(128) { task(it + 1, "done") } + listOf(task(129, "in_progress"), task(130, "review"), task(133, "in_progress"), task(131, "blocked").copy(can = setOf("task.answer")), task(132, "blocked").copy(reason = "The name is not registered")) + List(17) { task(134 + it, "waiting") },
            waiting = listOf(Waiting("aaaaaaaaaaaaaaaaaaaaaaaa", "T-131", WaitingKind.Decision, "ui", 1, "Yearly too?", text = true)),
        ),
        ManagerDoc(enabled = true), on = true,
    )
    private fun state(vararg p: ProjectView) = UiState(UiState.Stage.Ready, projects = p.toList(), link = Link.Live)

    private val asked = mutableListOf<String>()
    private fun desk() = Desk(noPhone(), mutableStateMapOf(), MainScope(), go = { asked += "go $it" }, open = { p, t -> asked += "open $p $t" }, stop = { asked += "stop $it" })

    @Test
    fun theListSaysHowFarEachProjectIs() {
        val all = state(
            shop, ProjectView("new", "New", BoardDoc(waiting = emptyList())), ProjectView("papers", "Papers", BoardDoc(tasks = List(20) { task(it + 1, "done") }, waiting = emptyList())), ProjectView("later", "Later"),
        )
        for (look in Look.entries) {
            val screen = Screen(look) { ProjectsScreen(all, desk()) }
            val texts = screen.texts()
            for (t in listOf("85%", "128 / 150 tasks", "22 left · 1 task waits for you · 1 task is blocked · 3 running", "No tasks yet", "100%", "20 / 20 tasks", "All done", "No board has come yet")) assertTrue(t in texts, "$t: $texts")
            assertFalse(texts.any { it.startsWith("0 ") || it == "0%" }, "$texts")
            assertEquals(listOf("85% done", "No tasks yet", "100% done", "No board has come yet"), screen.says().filter { "done" in it || "yet" in it })
        }
    }

    /** On its page the question has its bold words and code; here there is a line for it. What asks for a right stays as it was written. */
    @Test
    fun aRowSaysTheQuestionWithoutItsMarks() {
        val written = "**Yearly** too, or `monthly`?\n\n- one\n- two"
        val plain = "Yearly too, or monthly? one two"
        val ask = shop.board!!.waiting!!.single()
        fun texts(w: Waiting?, reason: String? = null) = shop.board!!.let { b -> b.copy(waiting = listOfNotNull(w), tasks = b.tasks.map { if (it.id == "T-131") it.copy(reason = reason) else it }) }
            .let { b -> Screen(Look.Ra) { ProjectScreen(shop.copy(board = b), state(shop.copy(board = b)), desk()) }.texts() }
        for (kind in listOf(WaitingKind.Decision, WaitingKind.Review, WaitingKind.Failed)) texts(ask.copy(kind = kind, question = written)).let { assertTrue(plain in it && written !in it, "$kind: $it") }
        val exact = listOf(ask.copy(kind = WaitingKind.Approval), ask.copy(kind = WaitingKind.SignIn), ask.copy(strong = true), ask.copy(need = Need.Command))
        for (w in exact) {
            texts(w.copy(question = written)).let { assertTrue(written in it && plain !in it, "$w: $it") }
            texts(w.copy(question = null), reason = written).let { assertTrue(written in it && plain !in it, "$w: $it") }
        }
        texts(null, reason = written).let { assertTrue(plain in it, "the chat's reason too: $it") }
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun theListInTurkish() {
        val screen = Screen(Look.Ra) { ProjectsScreen(state(shop), desk()) }
        for (t in listOf("%85", "128 / 150 görev", "22 kaldı · 1 iş seni bekliyor · 1 iş engelli · 3 çalışıyor")) assertTrue(t in screen.texts(), "$t: ${screen.texts()}")
        assertTrue("%85 bitti" in screen.says())
    }

    @Test
    fun whatIsDoneOpensInSteps() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        fun done() = screen.texts().filter { it.matches(Regex("Task \\d+")) }.map { it.drop(5).toInt() }.filter { it <= 128 }
        assertTrue("Finished" in screen.texts() && "128" in screen.texts())
        assertEquals(emptyList(), done())
        assertTrue(SemanticsActions.Expand in screen.button("Finished").config)
        screen.touch("Finished")
        assertEquals((128 downTo 124).toList(), done())
        assertTrue(SemanticsActions.Collapse in screen.button("Finished").config)
        screen.touch("Show older ones")
        assertEquals((128 downTo 104).toList(), done())
        repeat(6) { if ("Show older ones" in screen.texts()) screen.touch("Show older ones") }
        assertEquals((128 downTo 1).toList(), done())
        assertFalse("Show older ones" in screen.texts())
        screen.touch("Task 1")
        assertEquals(listOf("open shop T-1"), asked)
        screen.touch("Finished")
        assertEquals(emptyList(), done())
    }

    @Test
    fun whatComesNextIsShort() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        fun next() = (134..150).count { "Task $it" in screen.texts() }
        assertEquals(2, next())
        screen.touch("15 more")
        assertEquals(17, next())
        screen.touch("Show fewer")
        assertEquals(2, next())
    }

    @Test
    fun whatWaitsForThePersonStandsFirst() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        val texts = screen.texts()
        for (t in listOf("85%", "128 / 150 tasks done", "22 tasks left", "3 running", "1 waits for you", "1 blocked", "17 next", "Yearly too?", "The name is not registered")) assertTrue(t in texts, "$t: $texts")
        assertTrue(texts.indexOf("Yearly too?") < texts.indexOf("Task 129"))
        screen.touch("Answer")
        assertEquals(listOf("open shop T-131"), asked)
        // One that is answered at the computer does not promise it here.
        val there = shop.copy(board = shop.board!!.let { b -> b.copy(tasks = b.tasks.map { it.copy(can = emptySet()) }) })
        val other = drawnTexts(Look.Ra) { ProjectScreen(there, state(there), desk()) }
        assertTrue("Go to the task" in other && "Answer" !in other, "$other")
    }

    @Test
    fun infoAccessAndStopAreInTheMenu() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        val menu = listOf("Project info" to "go Info", "What each chat may do" to "go Access", "Stop all runs" to "stop [shop]")
        for ((name, does) in menu) {
            assertFalse(name in screen.texts())
            screen.touch("More: project info, access, stop")
            screen.touch(name)
            assertEquals(does, asked.last())
        }
        // Nothing can be stopped where nothing arrives.
        val away = Screen(Look.Ra) { ProjectScreen(shop.copy(on = false), state(shop.copy(on = false)), desk()) }
        away.touch("More: project info, access, stop")
        assertTrue(SemanticsProperties.Disabled in away.button("Stop all runs").config)
    }

    @Test
    fun theAccessHasItsOwnPage() {
        val texts = drawnTexts(Look.Ra) { AccessScreen(shop, state(shop), desk()) }
        for (t in listOf("What each chat may do", "Interface")) assertTrue(t in texts, "$texts")
        val old = shop.copy(board = shop.board!!.copy(chats = listOf(BoardChat("ui", "Interface"))))
        assertTrue("Your computer does not say what the chats may do." in drawnTexts(Look.Ra) { AccessScreen(old, state(old), desk()) })
    }

    @Test
    fun anEmptyProjectAndAFinishedOneHaveAPage() {
        val new = ProjectView("new", "New", BoardDoc(waiting = emptyList()))
        assertTrue("No tasks yet" in drawnTexts(Look.Ra) { ProjectScreen(new, state(new), desk()) })
        val papers = ProjectView("papers", "Papers", BoardDoc(tasks = List(3) { task(it + 1, "done") }, waiting = emptyList()))
        val texts = drawnTexts(Look.Ra) { ProjectScreen(papers, state(papers), desk()) }
        for (t in listOf("100%", "3 / 3 tasks done", "All done", "Finished")) assertTrue(t in texts, "$t: $texts")
    }

    /** Twice as large letters on a narrow phone: nothing goes over the edge. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w320dp-h4000dp-mdpi")
    fun largeTypeStaysOnTheScreen() {
        for (look in Look.entries) {
            for (content in listOf<@Composable () -> Unit>({ ProjectsScreen(state(shop), desk()) }, { ProjectScreen(shop, state(shop), desk()) })) {
                Screen(look) { Large(content) }.fits(320)
            }
        }
    }
}
