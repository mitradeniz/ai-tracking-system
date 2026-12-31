package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Choice
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.busyKey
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

/** A task's page: its answers at the foot, and everything that can be done behind the three dots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "en-w360dp-h744dp-mdpi")
class TaskScreenTest {
    private val everything = setOf("task.run", "task.reply", "task.handBack", "task.answer", "task.show", "task.later", "task.stop")
    private val task = BoardTask("T-1", "The top of the page", "blocked", agent = "a", last = "Two drafts are ready. ".repeat(12), can = everything)
    private val next = BoardTask("T-2", "The form", "waiting", agent = "a", waitsFor = listOf("T-1"))
    private val ask = Waiting("q", "T-1", WaitingKind.Decision, "a", nowMillis() - 300_000, "Which picture?", "The plain one loads faster.", choices = listOf(Choice("Plain", recommended = true), Choice("In colour")))
    private val long = ask.copy(
        question = "Which picture shall be at the top of the page where people pay, the plain one, the one in colour, or both of them for a week so that it can be measured?", detail = "The plain one loads faster on a phone. ".repeat(40), note = "I would take the plain one.",
        choices = listOf(Choice("Go on with the plain one and measure later", recommended = true), Choice("The one in colour"), Choice("Both of them for a week, then decide by the numbers")),
    )

    private fun state(t: BoardTask, vararg w: Waiting) = UiState(UiState.Stage.Ready, link = Link.Live, projects = listOf(ProjectView("site", "Landing", BoardDoc(tasks = listOf(t, next), waiting = w.toList(), chats = listOf(BoardChat("a", "Design"))), on = true)))

    /** Notes what is asked of it, and takes words after a moment. */
    private class Asked(first: UiState, private val takes: Boolean = true) : Phone by noPhone() {
        val did = CopyOnWriteArrayList<String>()
        override val state = MutableStateFlow(first)
        override suspend fun answer(project: String, waiting: Waiting, choice: Int?, text: String?): Boolean = did.add("answer ${waiting.id} ${choice ?: text}")
        override suspend fun act(project: String, task: String, action: String): Boolean = did.add("$action $task")
        override suspend fun later(project: String, task: String, at: Long?): Boolean = did.add("later $task")
        override suspend fun reply(project: String, task: String, text: String): Boolean {
            did += "reply $task $text"
            state.update { it.copy(busy = it.busy + busyKey(project, task, "task.reply")) }
            kotlinx.coroutines.delay(50)
            state.update { it.copy(busy = it.busy - busyKey(project, task, "task.reply")) }
            return takes
        }
    }

    private val went = mutableListOf<String>()
    private fun page(phone: Asked, look: Look = Look.Ra, type: Float = 1f, height: Int = 660): Screen {
        val desk = Desk(phone, mutableStateMapOf(), CoroutineScope(Dispatchers.Main), { went += "$it" }, { p, t -> went += "$p $t" }, {})
        return Screen(look) {
            CompositionLocalProvider(LocalDensity provides Density(1f, type)) {
                val s by phone.state.collectAsState()
                Box(Modifier.fillMaxWidth().height(height.dp)) { s.projects[0].let { v -> TaskScreen(v, v.board!!.tasks[0], s, desk) } }
            }
        }
    }

    /** Every answer is wholly in sight before anything is moved, and one touch sends it. */
    private fun answers(w: Waiting, heights: List<Int>, types: List<Float>) {
        for (look in Look.entries) for (type in types) for (height in heights) {
            val phone = Asked(state(task, w))
            val s = page(phone, look, type, height)
            w.choices.forEachIndexed { i, x ->
                val n = s.button(x.label)
                val at = n.boundsInRoot
                assertTrue(at.top >= 0 && at.bottom <= height && at.height >= 48f && at.height >= n.size.height - 1, "$look, type $type, $height dp: ${x.label} $at of ${n.size}")
                s.touch(x.label)
                assertEquals("answer q $i", phone.did.last())
            }
            s.fits(360)
        }
    }

    @Test
    fun theAnswersAreAtTheFoot() = answers(ask, listOf(660, 520), listOf(1f, 1.3f, 1.5f, 2f))

    @Test
    fun alsoBelowALongText() = answers(long, listOf(660), listOf(1f, 1.5f))

    @Test
    @Config(qualifiers = "tr-w360dp-h744dp-mdpi")
    fun inTurkishToo() = answers(ask.copy(question = "Üst bölümde hangi çizim kullanılsın?", detail = "Sade olan daha hızlı yükleniyor. ".repeat(40), choices = listOf(Choice("Sade çizim", recommended = true), Choice("Renkli çizim"))), listOf(660, 520), listOf(1f, 1.5f))

    /** Many long ones on a low screen: some of the page stays, and the foot is moved by itself. */
    @Test
    fun aHighFootLeavesSomeOfThePage() {
        val s = page(Asked(state(task, long)), type = 2f, height = 480)
        assertTrue(s.button("Go on with the plain one and measure later").boundsInRoot.top >= 100f)
        assertEquals(2, s.nodes().count { n -> (n.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)?.maxValue?.invoke() ?: 0f) > 0 })
        s.fits(360)
    }

    private val more = "More: everything you can do with this task"

    /** All of what the page could do before, one by one. */
    @Test
    fun everythingIsBehindTheThreeDots() {
        val phone = Asked(state(task, ask))
        val s = page(phone)
        fun pick(name: String) {
            s.touch(more)
            s.touch(name)
        }
        for ((name, does) in listOf("Start it" to "task.run T-1", "Leave to the manager" to "task.handBack T-1", "Open its window" to "task.show T-1", "Stop the chat" to "task.stop T-1")) {
            assertFalse(name in s.texts(), name)
            pick(name)
            s.waitFor(name) { phone.did.lastOrNull() == does }
        }
        for ((name, place) in listOf("Project info" to "Info", "What each chat may do" to "Access")) {
            pick(name)
            assertEquals(place, went.last())
        }
        pick("Look at it later")
        s.touch("In 1 hour")
        s.waitFor("put off") { phone.did.last() == "later T-1" }
        pick("Write to the chat")
        s.write("Take the plain one")
        s.touch("Send")
        s.waitFor("written") { phone.did.last() == "reply T-1 Take the plain one" }
        assertEquals(6, phone.did.size)
    }

    /** Only what the computer names now; what is about the project is always there. */
    @Test
    fun theMenuHasOnlyWhatIsPossible() {
        val s = page(Asked(state(task.copy(status = "done", can = emptySet()))))
        s.touch(more)
        for (t in listOf("Start it", "Write to the chat", "Look at it later", "Leave to the manager", "Open its window", "Stop the chat")) assertFalse(t in s.texts(), t)
        for (t in listOf("Project info", "What each chat may do")) assertTrue(t in s.texts(), t)
        // Nothing arrives there: it can be seen, and not be touched.
        val away = page(Asked(state(task).copy(link = Link.Lost)))
        away.touch(more)
        for (t in listOf("Start it", "Leave to the manager", "Open its window", "Stop the chat", "Look at it later")) assertTrue(SemanticsProperties.Disabled in away.button(t).config, t)
    }

    /** The field takes the place of the two buttons, the answers stay. What the computer did not take is not lost. */
    @Test
    fun writingIsBesideTheAnswers() {
        for (takes in listOf(true, false)) {
            val phone = Asked(state(task, ask), takes)
            val s = page(phone)
            assertTrue(s.nodes().none { SemanticsActions.SetText in it.config })
            s.touch("Write to the chat")
            assertTrue("Plain" in s.texts() && "Look at it later" !in s.texts())
            s.write("No")
            s.touch("Close")
            assertTrue(s.nodes().none { SemanticsActions.SetText in it.config })
            s.touch("Write to the chat")
            s.touch("Send")
            s.waitFor("it was sent") { phone.did.toList() == listOf("reply T-1 No") && phone.state.value.busy.isEmpty() }
            if (takes) s.waitFor("the buttons again") { "Look at it later" in s.texts() }
            else assertEquals("No", s.field().config[SemanticsProperties.EditableText].text)
        }
    }

    /** Where the chat itself takes no words, they go to the question. */
    @Test
    fun wordsCanGoToTheQuestion() {
        val phone = Asked(state(task.copy(can = setOf("task.answer")), ask.copy(text = true, choices = emptyList())))
        val s = page(phone)
        s.touch("Write your answer")
        s.write("The blue one")
        s.touch("Send")
        s.waitFor("answered") { phone.did.toList() == listOf("answer q The blue one") }
    }

    @Test
    fun whatCannotBePickedHereSaysWhere() {
        val right = ask.copy(kind = WaitingKind.Approval, strong = true)
        val s = page(Asked(state(task, right).copy(strong = StrongView(StrongView.Stage.Off, Biometry.Ready))))
        assertTrue("• Plain (recommended)" in s.texts() && "Plain" !in s.texts(), "${s.texts()}")
        val on = page(Asked(state(task, right).copy(strong = StrongView(StrongView.Stage.On, Biometry.Ready))))
        assertTrue("Plain" in on.texts() && "This gives the chat a right: your fingerprint is asked for." in on.texts(), "${on.texts()}")
    }

    @Test
    fun withoutAQuestionTheOneThingThatHelpsIsAtTheFoot() {
        val phone = Asked(state(task.copy(status = "failed", reason = "No key", can = setOf("task.run"))))
        val s = page(phone)
        s.touch("Start it again")
        s.waitFor("started") { phone.did.toList() == listOf("task.run T-1") }
        val sign = page(Asked(state(task.copy(can = setOf("task.show")), ask.copy(kind = WaitingKind.SignIn, choices = emptyList()))))
        assertTrue("Open its window" in sign.texts())
        // With nothing to do there is no foot.
        val done = page(Asked(state(task.copy(status = "done", can = emptySet()))))
        assertEquals(1, done.nodes().count { SemanticsProperties.VerticalScrollAxisRange in it.config && it.layoutInfo.isPlaced })
    }

    @Test
    fun theTasksThatWaitForItAreATouchAway() {
        val s = page(Asked(state(task, ask)))
        assertTrue("Waits for this one" in s.texts())
        s.touch("T-2 · The form")
        assertEquals("site T-2", went.last())
        // What its chat wrote is in two lines below a question, and whole when it is touched.
        val name = "What the chat wrote last"
        assertEquals(listOf(2), s.lines(s.texts().single { it.startsWith("Two drafts") }))
        assertTrue(SemanticsActions.Expand in s.button(name).config)
        s.touch(name)
        assertTrue(SemanticsActions.Collapse in s.button(name).config)
        assertEquals(1, s.texts().count { it.startsWith("Two drafts") })
    }
}
