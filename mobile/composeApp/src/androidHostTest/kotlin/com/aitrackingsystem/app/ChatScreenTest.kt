package com.aitrackingsystem.app

import android.app.Application
import android.content.ClipboardManager
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.ManagerLiveDoc
import com.aitrackingsystem.shared.ManagerRunDoc
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.nowMillis
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The chat with the manager: a long touch opens what can be done with a message, the field is in sight, and what waits is a touch away. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "en-w360dp-h1400dp-mdpi")
class ChatScreenTest {
    private val stopped = PersonMessage("m2", "Look at the colours too.", "2026-12-30T08:00:00Z")
    private val talks = ManagerDoc(
        enabled = true, running = true, live = ManagerLiveDoc("2026-12-31T09:00:00Z"),
        queued = listOf(PersonMessage("m4", "Try the price table on a phone", "2026-12-31T09:01:00Z"), PersonMessage("b1", "Go over the plan", "2026-12-31T09:02:00Z", brief = true)),
        log = listOf(
            ManagerRunDoc("r3", "running", "2026-12-31T09:00:00Z", "Can it be read?", listOf(PersonMessage("m3", "Can it be read?", "2026-12-31T09:00:00Z"))),
            ManagerRunDoc("r2", "stopped", stopped.at, stopped.text, listOf(stopped)),
            ManagerRunDoc("r1", "done", "2026-12-30T07:00:00Z", "What is done?", listOf(PersonMessage("m1", "What is done?", "2026-12-30T07:00:00Z")), "**Two** drafts."),
        ),
    )
    private val board = BoardDoc(
        tasks = listOf(BoardTask("T-1", "The top of the page", "blocked"), BoardTask("T-2", "The form", "blocked")),
        waiting = listOf(Waiting("q1", "T-1", WaitingKind.Decision, "a", nowMillis() - 600_000, "Which picture?"), Waiting("q2", "T-2", WaitingKind.Review, "a", nowMillis() - 300_000, "Merge it?")),
    )
    private fun state(m: ManagerDoc = talks, strong: StrongView.Stage? = StrongView.Stage.On) = UiState(
        UiState.Stage.Ready, link = Link.Live, strong = strong?.let { StrongView(it, Biometry.Ready) },
        projects = listOf(ProjectView("site", "Landing page", board, m, on = true), ProjectView("shop", "Shop", BoardDoc(tasks = listOf(BoardTask("T-1", "t", "done")), waiting = emptyList()), ManagerDoc(enabled = true), on = true)),
    )

    /** Notes what is asked of it. */
    private class Asked(first: UiState) : Phone by noPhone() {
        val did = CopyOnWriteArrayList<String>()
        override val state = MutableStateFlow(first)
        override fun select(project: String?) { did += "select $project" }
        override suspend fun write(project: String, text: String, attached: List<Attached>, editing: String?, answerFirst: Boolean, finger: Boolean): Boolean =
            did.add(listOfNotNull("write $text", editing?.let { "instead of $it" }, "${attached.size} images".takeIf { attached.isNotEmpty() }, "first".takeIf { answerFirst }, "signed".takeIf { finger }).joinToString(", "))
        override suspend fun unsend(project: String, id: String): Boolean = did.add("unsend $id")
        override suspend fun stopLook(project: String): Boolean = did.add("stop $project")
    }

    private val drafts = Drafts()
    private fun chat(phone: Asked, look: Look = Look.Ra, type: Float = 1f, height: Int = 1300) = Screen(look) {
        CompositionLocalProvider(LocalDensity provides Density(1f, type)) {
            val s by phone.state.collectAsState()
            Box(Modifier.fillMaxWidth().height(height.dp)) { ChatScreen(s.projects[0], s, phone, drafts) { phone.did += "seek $it" } }
        }
    }

    private fun Screen.mine(text: String): SemanticsNode = nodes().single { n -> SemanticsActions.OnLongClick in n.config && n.children.any { c -> c.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == text } } }
    private fun SemanticsNode.can() = config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }
    private fun Screen.does(n: SemanticsNode, name: String) {
        n.config[SemanticsActions.CustomActions].single { it.label == name }.action()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        texts()
    }
    private fun clip() = (RuntimeEnvironment.getApplication().getSystemService(Application.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip!!.getItemAt(0).text.toString()

    /** A finger on the glass that stays until this is so. The waiting for a long touch goes by the computer's own time. */
    private fun Screen.press(n: SemanticsNode, until: () -> Boolean) {
        val at = SystemClock.uptimeMillis()
        val (x, y) = n.boundsInWindow.center.let { it.x to it.y }
        fun send(what: Int) = MotionEvent.obtain(at, SystemClock.uptimeMillis(), what, x, y, 0).let { activity.window.decorView.dispatchTouchEvent(it); it.recycle() }
        send(MotionEvent.ACTION_DOWN)
        waitFor("what a touch does", until)
        send(MotionEvent.ACTION_UP)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))
    }

    private val hold = "What you can do with this message"

    @Test
    fun aLongTouchOpensWhatCanBeDone() {
        val phone = Asked(state())
        val s = chat(phone)
        for (t in listOf("Edit", "Edit and send", "Copy")) assertFalse(t in s.texts(), t)
        s.press(s.mine("What is done?")) { true }
        Thread.sleep(700)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        assertFalse(hold in s.texts(), "a short touch does nothing")
        s.press(s.mine("What is done?")) { hold in s.texts() }
        assertTrue(hold in s.texts(), "${s.texts()}")
        s.touch("Copy")
        assertEquals("What is done?", clip())
        assertTrue("Copied" in s.texts() && hold !in s.texts(), "${s.texts()}")
        // The manager's answer, as it was written.
        s.press(s.nodes().single { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == "Two drafts." } }) { hold in s.texts() }
        assertTrue("Copy" in s.texts() && "Edit" !in s.texts() && "Edit and send" !in s.texts())
        s.touch("Copy")
        assertEquals("**Two** drafts.", clip())
    }

    /** A screen reader opens the same like a button, and has each of them in its own menu. */
    @Test
    fun aScreenReaderReachesAllOfIt() {
        val phone = Asked(state())
        val s = chat(phone)
        val can = mapOf(
            "What is done?" to listOf("Edit and send", "Copy"), stopped.text to listOf("Edit and send", "Copy", "Send again"), "Can it be read?" to listOf("Edit", "Copy"),
            "Try the price table on a phone" to listOf("Edit", "Copy", "Take back"), "Go over the plan" to listOf("Take back"),
        )
        for ((text, names) in can) {
            val n = s.mine(text)
            assertEquals(names, n.can(), text)
            assertEquals(listOf(hold, hold), listOf(n.config[SemanticsActions.OnClick].label, n.config[SemanticsActions.OnLongClick].label))
            s.touch(n)
            for (x in names) s.button(x)
            s.touch("Cancel")
        }
        val answer = s.button("The manager's answer")
        assertEquals(listOf("Copy"), answer.can())
        assertEquals(hold, answer.config[SemanticsActions.OnLongClick].label)
        s.does(answer, "Copy")
        assertEquals("**Two** drafts.", clip())
        s.does(s.mine("Try the price table on a phone"), "Take back")
        s.waitFor("taken back") { phone.did.toList() == listOf("unsend m4") }
        s.does(s.mine("What is done?"), "Edit and send")
        s.waitFor("in the field") { s.field().config[SemanticsProperties.EditableText].text == "What is done?" }
    }

    @Test
    fun messagesAreChangedTakenBackSentAgainAndTheLookIsStopped() {
        val phone = Asked(state())
        val s = chat(phone)
        s.write("Something else")
        s.touch(s.mine("Try the price table on a phone"))
        s.touch("Edit")
        assertTrue("You are changing a message that waits." in s.texts())
        s.write("Try it on two phones")
        s.touch("Save")
        s.waitFor("saved") { phone.did.toList() == listOf("write Try it on two phones, instead of m4") }
        assertEquals("Something else", s.field().config[SemanticsProperties.EditableText].text, "what was being written is back")
        s.touch(s.mine("What is done?"))
        s.touch("Edit and send")
        assertTrue("It goes as a new message." in s.texts())
        s.touch("Cancel")
        s.write("")
        // What is only possible for now needs no long touch.
        s.touch("Send again")
        s.waitFor("sent again") { phone.did.last() == "write ${stopped.text}" }
        s.touch(s.nodes().first { n -> SemanticsActions.OnClick in n.config && SemanticsActions.OnLongClick !in n.config && n.children.any { c -> c.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == "Take back" } } })
        s.waitFor("taken back") { phone.did.last() == "unsend b1" }
        s.touch("Stop")
        s.waitFor("stopped") { phone.did.last() == "stop site" }
    }

    @Test
    fun theFingerprintIsInTheField() {
        for (look in listOf(Look.Ra, Look.RaLight)) {
            val phone = Asked(state())
            val s = chat(phone, look)
            val name = "With my fingerprint"
            fun switch() = s.nodes().single { name in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }
            val (field, finger, send) = listOf(s.field(), switch(), s.button("Send")).map { it.boundsInRoot }
            assertTrue(finger.left > field.left && finger.right <= field.right + 1 && finger.right < send.left && finger.height >= 48 && finger.width >= 48, "$finger in $field")
            drafts.finger("site", false)
            s.write("Merge it")
            s.touch(switch())
            assertEquals(ToggleableState.On, switch().config[SemanticsProperties.ToggleableState])
            assertTrue(s.texts().any { it.startsWith("It counts like a message written at your computer") })
            s.touch("Send")
            s.waitFor("signed") { phone.did.toList() == listOf("write Merge it, signed") }
        }
        // Without the key nothing goes with the other one instead.
        val phone = Asked(state(strong = StrongView.Stage.Off))
        drafts.finger("site", true)
        val s = chat(phone)
        s.write("Merge it")
        assertTrue(SemanticsProperties.Disabled in s.button("Send").config && s.texts().any { it.startsWith("This needs the fingerprint key.") })
        // A phone that knows of no such key has no switch.
        assertFalse("With my fingerprint" in chat(Asked(state(strong = null))).says())
    }

    @Test
    fun anImageGoesAlong() {
        val phone = Asked(state())
        val s = chat(phone)
        s.button("Attach an image")
        drafts.attach("site", listOf({ byteArrayOf(1) }, { byteArrayOf(2) }))
        s.waitFor("two images") { s.says().count { it == "Remove the image" } == 2 }
        s.touch("Remove the image")
        s.write("This one")
        s.touch("Send")
        s.waitFor("sent") { phone.did.toList() == listOf("write This one, 1 images") }
    }

    @Test
    fun whatWaitsIsATouchAway() {
        val phone = Asked(state())
        val s = chat(phone)
        assertTrue("2 tasks wait for you" in s.texts() || "2 tasks are waiting for you" in s.texts(), "${s.texts()}")
        assertTrue("Which picture? · Merge it?" in s.texts(), "${s.texts()}")
        s.touch("Answer")
        assertEquals(listOf("seek q1"), phone.did.toList())
        val none = state().let { x -> x.copy(projects = x.projects.map { it.copy(board = it.board!!.copy(waiting = emptyList())) }) }
        assertFalse("Answer" in chat(Asked(none)).texts())
    }

    @Test
    fun eachDayIsNamedOnce() {
        val s = chat(Asked(state()))
        assertEquals(1, s.texts().count { it == "December 30, 2026" })
        assertEquals(1, s.texts().count { it == "December 31, 2026" })
    }

    /** What the keyboard leaves of a phone: the field and its buttons are wholly there, also with all that can stand above it. */
    private fun inSight(send: String, finger: String) {
        for (look in Look.entries) for (type in listOf(1f, 1.5f, 2f)) for (height in listOf(330, 260, 180, 110)) for (signed in listOf(false, true)) {
            drafts.finger("site", signed)
            val s = chat(Asked(state()), look, type, height)
            s.write("A line that is long enough to go on in the next one, and in one more after that")
            for (n in listOf(s.button(send), s.nodes().single { finger in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() })) {
                assertTrue(n.boundsInRoot.height >= 48 && n.boundsInRoot.bottom <= height, "$look, type $type, $height dp, signed $signed: ${n.boundsInRoot}")
            }
            assertTrue(s.field().boundsInRoot.height >= 48, "$look, type $type, $height dp: ${s.field().boundsInRoot}")
            s.fits(360, s.nodes().filter { SemanticsProperties.HorizontalScrollAxisRange in it.config })
        }
    }

    @Test
    fun theFieldIsInSightAboveTheKeyboard() = inSight("Send", "With my fingerprint")

    @Test
    @Config(qualifiers = "tr-w360dp-h1400dp-mdpi")
    fun inTurkishToo() = inSight("Gönder", "Parmak izimle")

    /** One line while nothing is written, whatever the project is called. */
    @Test
    @Config(qualifiers = "tr-w320dp-h1400dp-mdpi")
    fun theEmptyFieldIsOneLine() {
        val long = state().let { x -> x.copy(projects = x.projects.map { it.copy(name = "The shop of the second floor with everything in it") }) }
        for (look in Look.entries) for (type in listOf(1f, 2f)) {
            val s = chat(Asked(long), look, type)
            assertEquals(listOf(1), s.lines("Yaz: The shop of the second floor with everything in it"))
            s.fits(320, s.nodes().filter { SemanticsProperties.HorizontalScrollAxisRange in it.config })
        }
    }
}
