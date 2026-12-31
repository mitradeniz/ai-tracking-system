package com.aitrackingsystem.app

import android.os.SystemClock
import android.view.MotionEvent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Choice
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.nowMillis
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The eye's screen with something that waits and with nothing, and the screen of all that waits. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "en-w360dp-h744dp-mdpi")
class HomeScreenTest {
    private val now = nowMillis()
    private val can = setOf("task.answer", "task.later")
    private val tasks = listOf(BoardTask("T-1", "The top of the page", "blocked", agent = "a", can = can), BoardTask("T-2", "The form", "review", agent = "b", can = can), BoardTask("T-3", "The server", "in_progress", agent = "b"), BoardTask("T-4", "The colours", "done"))
    private val first = Waiting("first", "T-1", WaitingKind.Decision, "a", now - 300_000, "Which picture?", "The plain one loads faster.", choices = listOf(Choice("Plain", recommended = true), Choice("In colour")))
    private val second = Waiting("second", "T-2", WaitingKind.Decision, "b", now - 100_000, "Merge the form?", "Its checks are green.", choices = listOf(Choice("Merge", recommended = true), Choice("Not yet")))
    private val long = first.copy(
        question = "Which picture shall be at the top of the page where people pay, the plain one, the one in colour, or both of them for a week so that it can be measured?",
        detail = "The plain one loads faster on a phone. ".repeat(20), note = "I would take the plain one.",
        choices = listOf(Choice("Go on with the plain one and measure later", recommended = true), Choice("The one in colour"), Choice("Both of them for a week, then decide by the numbers")),
    )

    private fun state(vararg waiting: Waiting, board: List<BoardTask> = tasks, other: List<Waiting> = emptyList()) = UiState(
        UiState.Stage.Ready, link = Link.Live,
        projects = listOf(
            ProjectView("site", "Landing", BoardDoc(tasks = board, waiting = waiting.toList(), chats = listOf(BoardChat("a", "Design"), BoardChat("b", "Pages"))), computerName = "Test Mac", on = true, at = now, manager = ManagerDoc(enabled = true)),
            ProjectView("shop", "Shop", BoardDoc(tasks = listOf(BoardTask("S-1", "Prices", "waiting", can = can)), waiting = other), computerName = "Test Mac", on = true, at = now),
        ),
    )

    /** Notes what is asked of it. */
    private class Asked(first: UiState) : Phone by noPhone() {
        val did = CopyOnWriteArrayList<String>()
        override val state = MutableStateFlow(first)
        override fun select(project: String?) = state.update { it.copy(selected = project) }
        override suspend fun watchPresence() = Unit
        override suspend fun watchVitals() = Unit
        override suspend fun answer(project: String, waiting: Waiting, choice: Int?, text: String?): Boolean = did.add("$project ${waiting.id} $choice")
        override suspend fun later(project: String, task: String, at: Long?): Boolean = did.add("later $project $task")
        override suspend fun stopAll(projects: List<String>): Boolean = did.add("stop $projects")
    }

    private val went = mutableListOf<String>()
    private fun desk(phone: Phone) = Desk(phone, mutableStateMapOf(), CoroutineScope(Dispatchers.Unconfined), { went += "$it" }, { p, t -> went += "$p $t" }, { went += "stop $it" }, { went += "seek $it" })

    /** As high as what a phone leaves above the bar. */
    private fun home(s: UiState, look: Look = Look.Ra, type: Float = 1f, height: Int = 660, phone: Phone = Asked(s)) = Screen(look) {
        CompositionLocalProvider(LocalDensity provides Density(1f, type)) { Box(Modifier.fillMaxWidth().height(height.dp)) { HomeScreen(s, desk(phone)) } }
    }

    private fun app(phone: Phone) = Screen(Look.Ra) {
        App(phone, Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        }), Drafts())
    }

    private fun SemanticsNode.words(): List<String> = config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + children.flatMap { it.words() }
    private fun Screen.eye() = nodes().single { SemanticsActions.OnClick in it.config && it.config.getOrNull(SemanticsProperties.ContentDescription) != null && it.config.getOrNull(SemanticsProperties.Role) == Role.Button && it.boundsInRoot.let { b -> b.width == b.height } }.boundsInRoot

    /** Every option of the first question is on the screen before anything is moved, with room for a finger. */
    private fun answers(waiting: Waiting, heights: List<Int>, types: List<Float>) {
        for (look in Look.entries) for (type in types) for (height in heights) {
            val phone = Asked(state(waiting, second))
            val s = home(state(waiting, second), look, type, height, phone)
            val case = "$look, type $type, $height dp"
            waiting.choices.forEachIndexed { i, x ->
                val at = s.button(x.label).boundsInRoot
                assertTrue(at.top >= 0 && at.bottom <= height && at.height >= 48f, "$case: ${x.label} $at")
                s.touch(x.label)
                assertEquals("site ${waiting.id} $i", phone.did.last(), case)
            }
            assertTrue(s.eye().width in 60f..150f, "$case: ${s.eye()}")
            s.fits(360)
        }
    }

    @Test
    fun theFirstQuestionIsAnsweredWithOneTouch() = answers(first, listOf(660, 520), listOf(1f, 1.3f, 1.5f))

    @Test
    @Config(qualifiers = "tr-w360dp-h744dp-mdpi")
    fun inTurkishToo() = answers(first.copy(question = "Üst bölümde hangi çizim kullanılsın?", choices = listOf(Choice("Sade çizim", recommended = true), Choice("Renkli çizim"))), listOf(660, 520), listOf(1f, 1.5f))

    /** Its texts give way, the options never; and it says that there is more to read. */
    @Test
    fun alsoALongOne() {
        answers(long, listOf(660), listOf(1f, 1.5f))
        for (type in listOf(1f, 1.5f)) {
            val s = home(state(long, second), type = type)
            assertTrue("Read it all" in s.seen(), "${s.texts()}")
            s.touch(long.question!!)
            assertEquals("site T-1", went.last())
        }
    }

    /** What has a place on the screen: a text there was no room for is made, and not shown. */
    private fun Screen.seen() = nodes().filter { it.layoutInfo.isPlaced }.flatMap { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }
    private fun Screen.cut(text: String): Boolean = mutableListOf<TextLayoutResult>().also { found ->
        nodes().first { it.config.getOrNull(SemanticsProperties.Text)?.singleOrNull()?.text == text }.config[SemanticsActions.GetTextLayoutResult].action!!(found)
    }.single().let { it.isLineEllipsized(it.lineCount - 1) }

    /** Said also where only the detail had no room, in any height; and not where all of it is seen. */
    @Test
    fun whatIsNotSeenIsSaid() {
        val detail = "The plain one loads faster on a phone, and the one in colour is looked at longer. Both are drawn, and both were tried on a phone and on a computer."
        val w = first.copy(detail = detail)
        val whole = (300..700 step 20).map { height ->
            val s = home(state(w, second), height = height)
            val all = detail in s.seen() && !s.cut(detail)
            assertEquals(!all, "Read it all" in s.seen(), "$height dp: ${s.seen()}")
            all
        }
        assertTrue(true in whole && false in whole, "$whole")
        assertTrue("Read it all" in home(state(first.copy(note = "Take the plain one."))).seen())
    }

    /** What gives a chat a right is not cut, however long it is. */
    @Test
    fun whatGivesARightIsReadWhole() {
        val command = "rm -r " + "a-long-folder/".repeat(60)
        val s = home(state(first.copy(kind = WaitingKind.Approval, question = "It asks to run a command", detail = command, note = "Look at the folder.")))
        val at = s.nodes().single { command in it.words() && it.children.isEmpty() }
        assertTrue(at.boundsInRoot.height == 0f || at.size.height > 200, "${at.size}")
        assertEquals(1, s.lines("It asks to run a command").size)
        assertTrue("Look at the folder." in s.texts())
        assertFalse("Read it all" in s.seen())
    }

    @Test
    fun theOthersAreALineEachAndTheProjectsAreBelow() {
        val s = home(state(first, second))
        fun top(text: String) = s.nodes().first { it.config.getOrNull(SemanticsProperties.Text)?.singleOrNull()?.text == text }.boundsInRoot.top
        assertTrue(top("2 tasks wait for you") < top("Which picture?") && top("Which picture?") < top("Merge the form?") && top("Merge the form?") < top("Shop"))
        assertEquals(listOf(1), s.lines("Merge the form?"))
        // It is answered on the page of all of them.
        assertFalse("Merge" in s.texts() || "Its checks are green." in s.texts())
        s.touch("Merge the form?")
        assertEquals("seek second", went.last())
        assertTrue("25%" in s.texts() && "0%" in s.texts(), "${s.texts()}")
        s.touch("Shop")
        assertEquals("Project", went.last())
    }

    @Test
    fun ofManyOnlyTheFirstFewAreLines() {
        val many = (1..9).map { second.copy(id = "w$it", since = now - it, question = "Question $it") }
        val s = home(state(first, *many.toTypedArray()))
        assertEquals(4, s.texts().count { it.startsWith("Question ") })
        s.touch("5 more wait")
        assertEquals("Waiting", went.last())
    }

    /** One that can only be answered at the computer does not keep the others from the first place; an answered one keeps it. */
    @Test
    fun firstComesWhatCanBeAnsweredHere() {
        val old = first.copy(id = "old", since = 1, choices = emptyList())
        assertEquals(listOf("first", "second", "old"), state(old, second, first).asks().map { it.id })
        assertEquals(listOf("first", "second"), state(second, first).copy(answered = setOf("first")).asks().map { it.id })
    }

    @Test
    fun whenNothingWaitsTheEyeIsLarge() {
        for (look in Look.entries) for ((type, size) in listOf(1f to 232f, 1.5f to 150f)) {
            val s = home(state(), look, type)
            assertEquals(size, s.eye().width, "$look, $type")
            assertTrue("Nothing waits for you" in s.texts() && "2 tasks are running, the manager has the rest" in s.texts(), "${s.texts()}")
            assertTrue(s.nodes().first { it.config.getOrNull(SemanticsProperties.Text)?.singleOrNull()?.text == "Shop" }.boundsInRoot.bottom <= 660, "$look, $type")
            s.fits(360)
        }
        assertTrue(home(state(first)).eye().width <= 150f)
    }

    /** Without the computer nothing can be answered: no option is shown, and what waits is still there to be read. */
    @Test
    fun withoutTheComputerTheyAreLines() {
        val s = home(state(first, second).copy(link = Link.Lost))
        assertTrue("Which picture?" in s.texts() && "Merge the form?" in s.texts())
        assertFalse("Plain" in s.texts() || "Stop" in s.texts())
    }

    @Test
    fun stopIsAtTheTopRightAndAsksFirst() {
        for (type in listOf(1f, 1.5f, 2f)) home(state(first), type = type).let { s ->
            val at = s.button("Stop").boundsInRoot
            assertTrue(at.right == 340f && at.top < 20f && at.height >= 48f && at.bottom <= s.eye().top + 1, "$type: $at ${s.eye()}")
        }
        val phone = Asked(state(first))
        val s = app(phone)
        s.waitFor("the eye") { "Stop" in s.texts() }
        s.touch("Stop")
        s.waitFor("the question") { "Stop everything?" in s.texts() }
        assertEquals(emptyList(), phone.did.toList())
        s.touch("Cancel")
        s.waitFor("it is gone") { "Stop everything?" !in s.texts() }
        assertEquals(emptyList(), phone.did.toList())
        s.touch("Stop")
        s.waitFor("the question") { "Stop everything" in s.texts() }
        s.touch("Stop everything")
        s.waitFor("it stops") { phone.did.toList() == listOf("stop [site, shop]") }
    }

    private fun all(s: UiState, look: Look = Look.Ra, type: Float = 1f, phone: Phone = Asked(s)) = Screen(look) { CompositionLocalProvider(LocalDensity provides Density(1f, type)) { WaitingScreen(s, desk(phone)) } }

    @Test
    fun whatWaitsIsChosenByProject() {
        val prices = Waiting("prices", "S-1", WaitingKind.Decision, null, now, "Which price?", choices = listOf(Choice("Low"), Choice("High")))
        val s = all(state(first, second, other = listOf(prices)))
        fun shown() = listOf("Which picture?", "Merge the form?", "Which price?").filter { it in s.texts() }
        fun pills() = s.nodes().filter { it.config.getOrNull(SemanticsProperties.Role) == Role.RadioButton }.map { it.words() to it.config[SemanticsProperties.Selected] }
        assertEquals(3, shown().size)
        assertEquals(listOf(listOf("All", "3") to true, listOf("Landing", "2") to false, listOf("Shop", "1") to false), pills())
        // A card names its project too.
        fun choose(name: String) = s.nodes().single { it.config.getOrNull(SemanticsProperties.Role) == Role.RadioButton && name in it.words() }.let { it.config[SemanticsActions.OnClick].action!!(); s.waitFor(name) { pills().single { (words, _) -> name in words }.second } }
        choose("Shop")
        assertEquals(listOf("Which price?"), shown())
        assertEquals(listOf(false, false, true), pills().map { it.second })
        choose("Landing")
        assertEquals(listOf("Which picture?", "Merge the form?"), shown())
        choose("All")
        assertEquals(3, shown().size)
        val none = all(state(first))
        none.touch("Shop")
        assertTrue("Nothing of this project waits for you" in none.texts())
        // With one project there is nothing to choose.
        val one = all(state(first).let { it.copy(projects = it.projects.take(1)) })
        assertTrue(one.nodes().none { it.config.getOrNull(SemanticsProperties.Role) == Role.RadioButton })
    }

    @Test
    fun aNoteThatSaysTheQuestionAgainIsNotShown() {
        assertFalse("The manager's note" in all(state(first.copy(note = "**T-1**: Which picture? The plain one loads faster."))).texts())
        val s = all(state(first.copy(note = "Which picture? I would take the plain one.")))
        assertTrue(s.texts().any { "I would take the plain one" in it }, "${s.texts()}")
    }

    @Test
    fun theWholeOfThemFitsInEveryLook() {
        for (look in Look.entries) for (type in listOf(1f, 1.5f, 2f)) all(state(long, second), look, type).fits(360)
    }

    /** From the line on the eye's screen to its card, from the card to its task, and back the same way. */
    @Test
    fun theWayThereAndBack() {
        val phone = Asked(state(first, second))
        val s = app(phone)
        s.waitFor("the eye") { "Merge the form?" in s.texts() }
        s.touch("Merge the form?")
        s.waitFor("all that waits") { "Waiting for you" in s.texts() && "Merge" in s.texts() }
        assertTrue(s.nodes().single { it.config.getOrNull(SemanticsProperties.Role) == Role.Tab && it.config.getOrNull(SemanticsProperties.Selected) == true }.config[SemanticsProperties.ContentDescription].single().startsWith("Eye"))
        s.touch("Its checks are green.")
        s.waitFor("the task") { "The form" in s.texts() && "Waiting for you" !in s.texts().filter { it == "Waiting for you" && "All" in s.texts() } }
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("back at all of them") { "All" in s.texts() }
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("back at the eye") { "2 tasks wait for you" in s.texts() }
    }

    /** A card moved to the left asks until when. A short move does nothing, and neither does one of a task that cannot be put off. */
    @Test
    fun movedToTheLeftItIsPutOff() {
        val phone = Asked(state(first))
        val s = all(state(first), phone = phone)
        fun move(by: Int) {
            val at = s.nodes().first { it.words() == listOf("Which picture?") }.boundsInWindow
            val view = s.activity.window.decorView
            val begun = SystemClock.uptimeMillis()
            fun send(what: Int, x: Float, after: Long) = MotionEvent.obtain(begun, begun + after, what, x, at.center.y, 0).let { view.dispatchTouchEvent(it); it.recycle() }
            send(MotionEvent.ACTION_DOWN, 250f, 0)
            for (i in 1..10) send(MotionEvent.ACTION_MOVE, 250f - by * i / 10, i * 40L)
            send(MotionEvent.ACTION_UP, 250f - by, 440)
            s.waitFor("it moved") { true }
        }
        move(60)
        assertFalse("When shall it come back?" in s.texts())
        move(200)
        s.waitFor("the question") { "When shall it come back?" in s.texts() }
        assertEquals(emptyList(), phone.did.toList())
        s.touch("In 1 hour")
        assertEquals(listOf("later site T-1"), phone.did.toList())
        assertTrue(all(state(first, board = tasks.map { it.copy(can = setOf("task.answer")) })).texts().contains("Touch a card for its details."))
    }
}
