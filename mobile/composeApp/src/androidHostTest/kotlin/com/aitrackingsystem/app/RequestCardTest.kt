package com.aitrackingsystem.app

import androidx.compose.runtime.mutableStateMapOf
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.PlanChange
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.RequestBy
import com.aitrackingsystem.shared.ShownRequest
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Undecided
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.runBlocking
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** What a chat prepared: the card and the page before the fingerprint say who asks, what is done and what changes. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class RequestCardTest {
    private val by = RequestBy("claude-a", "Claude A", "Landing", "MacBook")
    private val cowork = ChatRequest("d_mac", "Mac mini", RequestAction.Cowork, 0, ShownRequest("0123456789abcdef", "", "cowork", by, "Landing", changes = listOf(PlanChange("T-06", listOf("web/a", "web/b"), listOf("T-04"), true)), why = "They do not meet."))
    private val folder = ChatRequest("d_mac", "Mac mini", RequestAction.Folder, 0, ShownRequest("1123456789abcdef", "", "folder", by.copy(computer = null), "Landing", folder = "~/code/x"))
    private val on = StrongView(StrongView.Stage.On, Biometry.Ready)
    private val decided = mutableListOf<Pair<String, Boolean>>()
    private val phone = object : Phone by noPhone() {
        override suspend fun decide(project: String, request: ChatRequest, approve: Boolean): Boolean = decided.add(request.id to approve)
    }
    private fun state(strong: StrongView? = on, link: Link = Link.Live) = UiState(stage = UiState.Stage.Ready, link = link, strong = strong)
    private fun card(r: ChatRequest, state: UiState = state()) = Screen(Look.entries.first()) { RequestCard(ProjectView("p", "Landing"), r, state, Desk(phone, mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})) }

    @Test
    fun saysWhatIsApprovedAndSendsBothAnswers() {
        val c = card(cowork)
        val texts = c.texts()
        for (t in listOf("From Claude A · claude-a (Landing, on MacBook)", "T-06 · works in web/a, web/b · waits for T-04 · only on the main computer", "They do not meet.")) assertTrue(t in texts, "$t in $texts")
        c.touch("Approve")
        c.touch("Reject")
        assertEquals(listOf(cowork.id to true, cowork.id to false), decided)
        assertTrue("On Mac mini, make ~/code/x the code folder. The project's chats then work there." in card(folder).texts())
    }

    @Test
    fun hasNoButtonsWhereItCannotBeDecided() {
        for ((r, strong, says) in listOf(
            Triple(cowork.copy(not = Undecided.Cut), on, "Not all of this request"),
            Triple(cowork.copy(not = Undecided.Computer), on, "Mac mini does not take"),
            Triple(cowork, StrongView(StrongView.Stage.Off, Biometry.Ready), "Deciding here needs the fingerprint key"),
            Triple(cowork, StrongView(StrongView.Stage.Waiting, Biometry.Ready), "Your fingerprint key still waits"),
            Triple(cowork, null, "This phone cannot ask"),
        )) {
            val texts = card(r, state(strong)).texts()
            assertTrue(texts.any { it.startsWith(says) }, "$says in $texts")
            assertFalse("Approve" in texts || "Reject" in texts)
        }
    }

    @Test
    fun theFingerprintPageSaysTheSame() = runBlocking {
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val yes = personWords(Confirm.Request("Landing", cowork, true), settings)
        assertEquals("Approve a chat's request" to "Landing", yes.title to yes.subtitle)
        assertTrue(yes.lead!!.startsWith("Let your computers work together") && "Mac mini" in yes.lead!!)
        assertEquals("T-06 · works in web/a, web/b · waits for T-04 · only on the main computer\nFrom Claude A · claude-a (Landing, on MacBook)", yes.text)
        val no = personWords(Confirm.Request("Landing", folder, false), settings)
        assertEquals("Reject a chat's request", no.title)
        assertEquals("Will not be done: On Mac mini, make ~/code/x the code folder. The project's chats then work there.", no.lead)
    }

    @Test
    fun theEyeSaysThatSomethingWaits() {
        fun home(vararg waiting: Waiting): List<String> {
            val state = state().copy(projects = listOf(ProjectView("p", "Landing", board = BoardDoc(tasks = listOf(BoardTask("T-01", "Prices", "in_progress")), waiting = waiting.toList()), requests = listOf(folder))))
            return drawnTexts(Look.entries.first()) { HomeScreen(state, Desk(phone, mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})) }
        }
        home().let { assertTrue("1 request waits for you" in it && "Nothing waits for you" !in it, "$it") }
        // Beside a task, too.
        home(Waiting("q", "T-01", WaitingKind.SignIn, since = 0)).let { assertTrue("1 task waits for you" in it && "1 request waits for you" in it, "$it") }
    }
}
