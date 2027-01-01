package com.aitrackingsystem.app

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import com.aitrackingsystem.shared.Access
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.RequestBy
import com.aitrackingsystem.shared.ShownRequest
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

    private fun Screen.pills() = nodes().filter { it.config.getOrNull(SemanticsProperties.Role) in listOf(Role.RadioButton, Role.Checkbox) }
    private fun SemanticsNode.words(): List<String> = config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + children.flatMap { it.words() }
    private fun Screen.choose(name: String) = touch(pills().single { it.words().first() == name })
    private fun Screen.chosen() = pills().filter { it.config[SemanticsProperties.Selected] }.map { it.words().first() }
    /** The numbers of the tasks that are listed, from the top. */
    private fun Screen.listed() = texts().filter { it.matches(Regex("Task \\d+")) }.map { it.drop(5).toInt() }

    @Test
    fun theOtherProjectsAreATouchAway() {
        val all = state(shop, ProjectView("new", "New", BoardDoc(waiting = emptyList())), ProjectView("papers", "Papers", BoardDoc(tasks = List(20) { task(it + 1, "done") }, waiting = emptyList())), ProjectView("later", "Later"))
        for (look in Look.entries) {
            val went = mutableListOf<String>()
            val phone = object : Phone by noPhone() { override fun select(project: String?) { went += "$project" } }
            val screen = Screen(look) { ProjectScreen(shop, all, Desk(phone, mutableStateMapOf(), MainScope(), { went += "$it" }, { _, _ -> }, {})) }
            assertEquals(listOf(listOf("Shop", "1"), listOf("New"), listOf("Papers"), listOf("Later")), screen.pills().take(4).map { it.words() })
            assertEquals(listOf("Shop"), screen.chosen())
            screen.choose("Papers")
            assertEquals(listOf("papers", "Project"), went)
        }
        for ((n, says) in listOf(1 to "No tasks yet", 2 to "20 / 20 tasks done", 3 to "No board has come yet")) {
            val texts = drawnTexts(Look.Ra) { ProjectScreen(all.projects[n], all, desk()) }
            assertTrue(says in texts, "$says: $texts")
            assertFalse(texts.any { it.startsWith("0 ") || it == "0%" }, "$texts")
        }
        // With one there is nothing to choose: its name is the title.
        Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }.let { s -> assertTrue("Shop" in s.texts() && s.pills().none { it.words().first() == "Shop" }) }
    }

    /** The one that was opened is gone: another one is not shown in its place. */
    @Test
    fun oneThatIsGoneLeavesTheChoice() {
        val s = Screen(Look.Ra) { NoProject(state(shop, ProjectView("later", "Later")), desk()) }
        assertEquals(2, s.pills().size)
        assertEquals(emptyList(), s.chosen())
        assertTrue("This project is not there any more. Choose another one." in s.texts() && "85%" !in s.texts())
        assertTrue("No projects yet" in drawnTexts(Look.Ra) { NoProject(state(), desk()) })
    }

    /** The chosen one is in sight, however many stand before it. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "en-w360dp-h800dp-mdpi")
    fun theChosenProjectIsInSight() {
        val all = state(*Array(12) { ProjectView("p$it", "Project number $it", BoardDoc(tasks = listOf(task(1, "waiting")), waiting = emptyList())) })
        for (n in listOf(0, 6, 11)) {
            val s = Screen(Look.Ra) { ProjectScreen(all.projects[n], all, desk()) }
            // Nothing is drawn again here, so by how far the strip was moved.
            val at = s.pills().single { it.words().first() == "Project number $n" }
            s.waitFor("project $n in sight") { s.nodes().firstNotNullOf { it.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange) }.value().let { at.positionInRoot.x - it >= 0 && at.positionInRoot.x + at.size.width - it <= 360 } }
        }
    }

    @Test
    fun eachFilterShowsItsTasks() {
        for (look in Look.entries) {
            val s = Screen(look) { ProjectScreen(shop, state(shop), desk()) }
            assertEquals(listOf(listOf("For you", "1"), listOf("Blocked", "1"), listOf("Running", "3"), listOf("Next", "17"), listOf("Done", "128")), s.pills().map { it.words() })
            assertEquals(emptyList(), s.chosen())
            val all = s.listed()
            assertEquals(listOf(131, 132, 129, 130, 133, 134, 135), all)
            for ((name, tasks) in listOf("For you" to listOf(131), "Blocked" to listOf(132), "Running" to listOf(129, 130, 133), "Next" to (134..150).toList(), "Done" to (128 downTo 109).toList())) {
                s.choose(name)
                assertEquals(listOf(name), s.chosen())
                assertEquals(tasks, s.listed(), "$name, $look")
            }
            // Touched again, or by the button below: all of them.
            s.choose("Done")
            assertEquals(all, s.listed())
            s.choose("Running")
            s.touch("Show all tasks")
            assertEquals(all, s.listed())
            assertEquals(emptyList(), s.chosen())
        }
        // "Blocked" is offered only where something is, and an empty one says so.
        val calm = ProjectView("calm", "Calm", BoardDoc(tasks = listOf(task(1, "waiting")), waiting = emptyList()))
        val s = Screen(Look.Ra) { ProjectScreen(calm, state(calm), desk()) }
        assertEquals(listOf("For you", "Running", "Next", "Done"), s.pills().map { it.words().first() })
        s.choose("For you")
        assertTrue("There is none here" in s.texts() && s.listed().isEmpty())
    }

    /** What a chat prepared waits for the person too: it is counted there, and not among the others. */
    @Test
    fun aRequestIsAmongWhatWaitsForThePerson() {
        val r = ChatRequest("mac", "Mac mini", RequestAction.Folder, 1, ShownRequest("1".padStart(16, '0'), "", "folder", RequestBy("ui", "Interface", "Shop"), "Shop", folder = "~/code", why = "Reason"))
        val v = shop.copy(requests = listOf(r))
        val s = Screen(Look.Ra) { ProjectScreen(v, state(v), desk()) }
        assertEquals(listOf("For you", "2"), s.pills().first().words())
        fun shown() = s.texts().any { "~/code" in it }
        assertTrue(shown())
        s.choose("Running")
        assertFalse(shown())
        s.choose("For you")
        assertTrue(shown())
        assertEquals(listOf(131), s.listed())
    }

    /** On its page the question has its bold words and code; here there is a line for it. What asks for a right stays as it was written. */
    @Test
    fun aRowSaysTheQuestionWithoutItsMarks() {
        val written = "**Yearly** too, or `monthly`?\n\n- one\n- two"
        val plain = "Yearly too, or monthly? one two"
        val ask = shop.board!!.waiting!!.single()
        fun texts(w: Waiting?, reason: String? = null) = shop.board!!.let { b -> b.copy(waiting = listOfNotNull(w), tasks = b.tasks.map { if (it.id == "T-131") it.copy(reason = reason) else it }) }
            .let { b -> Screen(Look.Ra) { ProjectScreen(shop.copy(board = b), state(shop.copy(board = b)), desk()) }.texts() }
        for (kind in listOf(WaitingKind.Decision, WaitingKind.Review, WaitingKind.Failed)) texts(ask.copy(kind = kind, question = written)).let { assertTrue("T-131 · $plain" in it && it.none { t -> written in t }, "$kind: $it") }
        val exact = listOf(ask.copy(kind = WaitingKind.Approval), ask.copy(kind = WaitingKind.SignIn), ask.copy(strong = true), ask.copy(need = Need.Command))
        for (w in exact) {
            texts(w.copy(question = written)).let { assertTrue("T-131 · $written" in it && it.none { t -> plain in t }, "$w: $it") }
            texts(w.copy(question = null), reason = written).let { assertTrue("T-131 · $written" in it && it.none { t -> plain in t }, "$w: $it") }
        }
        texts(null, reason = written).let { assertTrue("T-131 · $plain" in it, "the chat's reason too: $it") }
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun inTurkish() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        for (t in listOf("%85", "128 / 150 görev bitti", "Cevapla")) assertTrue(t in screen.texts(), "$t: ${screen.texts()}")
        assertEquals(listOf("Sende", "Engelli", "Çalışan", "Sırada", "Biten"), screen.pills().map { it.words().first() })
        assertTrue("%85 bitti" in screen.says())
    }

    @Test
    fun whatIsDoneOpensInSteps() {
        val screen = Screen(Look.Ra) { ProjectScreen(shop, state(shop), desk()) }
        assertTrue(screen.listed().none { it <= 128 })
        screen.choose("Done")
        assertEquals((128 downTo 109).toList(), screen.listed())
        screen.touch("Show older ones")
        assertEquals((128 downTo 89).toList(), screen.listed())
        repeat(6) { if ("Show older ones" in screen.texts()) screen.touch("Show older ones") }
        assertEquals((128 downTo 1).toList(), screen.listed())
        assertFalse("Show older ones" in screen.texts())
        screen.touch("Task 1")
        assertEquals(listOf("open shop T-1"), asked)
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
        for (t in listOf("85%", "128 / 150 tasks done", "T-131 · Yearly too?", "T-132 · The name is not registered")) assertTrue(t in texts, "$t: $texts")
        assertTrue(texts.indexOf("T-131 · Yearly too?") < texts.indexOf("Task 129"))
        screen.touch("Answer")
        assertEquals(listOf("open shop T-131"), asked)
        // Without words of the chat's own it says what is to be done.
        val quiet = shop.copy(board = shop.board!!.let { b -> b.copy(waiting = b.waiting!!.map { it.copy(kind = WaitingKind.Review, question = null) }) })
        assertTrue("T-131 · The work is finished. Look at it and approve it." in drawnTexts(Look.Ra) { ProjectScreen(quiet, state(quiet), desk()) })
        // One that is answered at the computer does not promise it here.
        val there = shop.copy(board = shop.board!!.let { b -> b.copy(tasks = b.tasks.map { it.copy(can = emptySet()) }) })
        val other = drawnTexts(Look.Ra) { ProjectScreen(there, state(there), desk()) }
        assertTrue("T-131 · Yearly too?" in other && "Answer" !in other, "$other")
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
        for (t in listOf("100%", "3 / 3 tasks done", "Task 3", "Task 1")) assertTrue(t in texts, "$t: $texts")
    }

    /** Twice as large letters on a narrow phone: nothing goes over the edge. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w320dp-h4000dp-mdpi")
    fun largeTypeStaysOnTheScreen() {
        for (look in Look.entries) {
            // A strip goes on beyond the edge, and is moved.
            for (p in listOf(shop, ProjectView("new", "New", BoardDoc(waiting = emptyList())))) for (type in listOf(1f, 1.5f, 2f)) {
                val s = Screen(look) { CompositionLocalProvider(LocalDensity provides Density(1f, type)) { ProjectScreen(p, state(p), desk()) } }
                s.fits(320, s.pills())
            }
        }
    }
}
