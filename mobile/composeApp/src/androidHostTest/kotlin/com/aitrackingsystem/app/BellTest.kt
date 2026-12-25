package com.aitrackingsystem.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** What Android is given to show, by its own list of notifications. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
class BellTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val prefs = object : Prefs {
        val map = java.util.concurrent.ConcurrentHashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun set(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }
    private val bell = Bell(context, prefs, Settings(prefs), android.R.drawable.star_on) { PendingIntent.getActivity(context, 0, Intent(), PendingIntent.FLAG_IMMUTABLE) }
    private val locked = MutableStateFlow(false)

    private fun state(vararg questions: Int) = UiState(
        stage = UiState.Stage.Ready, link = Link.Live,
        projects = listOf(ProjectView(id = "p", name = "p", board = BoardDoc(waiting = questions.map { Waiting(id = "w$it", task = "T-0$it", kind = WaitingKind.Decision, question = "Secret $it?", since = it.toLong()) }))),
    )

    private fun Notification.says() = listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT, Notification.EXTRA_SUB_TEXT).mapNotNull { extras.getCharSequence(it)?.toString() }
    private fun there() = manager.activeNotifications.filter { it.tag != null }.associate { it.tag to it.notification }
    private fun Notification.detailed() = says().any { "T-0" in it || "Secret" in it }

    private suspend fun until(what: String, ok: () -> Boolean) = try {
        withTimeout(5_000) { while (!ok()) delay(20) }
    } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
        throw AssertionError("not reached: $what; there is ${there().mapValues { it.value.says() }}")
    }

    /** One with details is kept from the lock screen by Android, so also when the app has ended and nobody rewrites it. */
    @Test
    fun whatHasDetailsIsNeverForTheLockScreen() = runBlocking<Unit> {
        val states = MutableStateFlow(state(1, 2))
        val follow = CoroutineScope(Dispatchers.Default).launch { bell.follow(states, { false }, locked, false) }
        until("both, with details") { there().size == 2 && there().values.all { it.detailed() } }
        assertTrue(there().values.all { it.visibility == Notification.VISIBILITY_SECRET && it.publicVersion == null })

        locked.value = true
        until("no details") { there().values.none { it.detailed() } }
        assertEquals(setOf(Notification.VISIBILITY_PUBLIC), there().values.map { it.visibility }.toSet())
        assertEquals(setOf("p/w1", "p/w2"), there().keys)

        // Also without a connection, and back.
        states.value = states.value.copy(link = Link.Lost)
        locked.value = false
        until("the details again") { there().values.all { it.detailed() } }
        assertTrue(there().values.all { it.visibility == Notification.VISIBILITY_SECRET })
        follow.cancelAndJoin()
        // What stays when nobody follows any more.
        assertTrue(there().values.none { it.detailed() && it.visibility != Notification.VISIBILITY_SECRET })
    }

    /** The words of a question without their marks; what asks for a right, or for a sign-in, as it was written. On the lock screen neither. */
    @Test
    fun aQuestionIsOneLineWithoutMarks() = runBlocking<Unit> {
        val written = "Secret **red** or `blue`?\n\n- `red.css`\n- blue"
        val plain = "Secret red or blue? red.css blue"
        fun w(id: String, kind: WaitingKind, strong: Boolean = false, need: Need? = null) = Waiting(id = id, task = "T-0$id", kind = kind, question = written, since = 1, strong = strong, need = need)
        val all = listOf(w("1", WaitingKind.Decision), w("2", WaitingKind.Review), w("3", WaitingKind.Failed), w("4", WaitingKind.Approval), w("5", WaitingKind.SignIn), w("6", WaitingKind.Decision, strong = true), w("7", WaitingKind.Decision, need = Need.Command))
        val states = MutableStateFlow(state().let { it.copy(projects = listOf(it.projects.single().copy(board = BoardDoc(waiting = all)))) })
        val follow = CoroutineScope(Dispatchers.Default).launch { bell.follow(states, { false }, locked, false) }
        until("all of them") { there().size == all.size }
        for (key in listOf(Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT)) {
            assertEquals(all.associate { "p/${it.id}" to if (it.id in listOf("1", "2", "3")) plain else written }, there().mapValues { it.value.extras.getCharSequence(key)?.toString() })
        }
        locked.value = true
        until("no details") { there().values.none { it.detailed() } }
        assertTrue(there().values.none { n -> n.says().any { "red" in it } }, "${there().mapValues { it.value.says() }}")
        follow.cancelAndJoin()
    }

    @Test
    fun theOtherQuestionStays() = runBlocking<Unit> {
        val states = MutableStateFlow(state(1, 2))
        val follow = CoroutineScope(Dispatchers.Default).launch { bell.follow(states, { false }, locked, false) }
        until("both") { there().size == 2 }
        states.value = state(2)
        until("one") { there().keys == setOf("p/w2") }
        assertTrue(there().getValue("p/w2").detailed())
        follow.cancelAndJoin()
    }
}
