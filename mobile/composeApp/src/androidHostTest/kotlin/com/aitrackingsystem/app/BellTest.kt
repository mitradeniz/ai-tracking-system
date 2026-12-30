package com.aitrackingsystem.app

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.aitrackingsystem.shared.AskScope
import com.aitrackingsystem.shared.AskState
import com.aitrackingsystem.shared.BrowserAsk
import com.aitrackingsystem.shared.AskTarget
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.ComputerView
import com.aitrackingsystem.shared.HeldBack
import com.aitrackingsystem.shared.Jwk
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.RequestBy
import com.aitrackingsystem.shared.ShownRequest
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultAsk
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultQuestion
import com.aitrackingsystem.shared.VaultSide
import com.aitrackingsystem.shared.VaultText
import com.aitrackingsystem.shared.VaultView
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
@Config(sdk = [31, 35], qualifiers = "en")
class BellTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val prefs = object : Prefs {
        val map = java.util.concurrent.ConcurrentHashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun set(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }
    private val taps = java.util.concurrent.CopyOnWriteArrayList<Opening?>()
    private val bell = Bell(context, prefs, Settings(prefs), android.R.drawable.star_on) { taps += it; PendingIntent.getActivity(context, 0, Intent(), PendingIntent.FLAG_IMMUTABLE) }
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

    private val folder = ChatRequest("mac", "Mac mini", RequestAction.Folder, 5, ShownRequest("0123456789abcdef", "", "folder", RequestBy("claude-a", "Claude A", "Secret shop"), "Secret shop", folder = "~/Secret/x", why = "Secret reason"))
    private fun prepared(vararg requests: ChatRequest, questions: IntArray = intArrayOf(), link: Link = Link.Live) =
        state(*questions).let { s -> s.copy(link = link, computers = listOf(ComputerView("Mac mini", "code", "mac")), projects = listOf(s.projects.single().copy(requests = requests.toList(), requestsRead = setOf("mac")))) }

    /** A request: what it is for whoever unlocked the phone, nothing on the lock screen, and nothing to decide it with. */
    @Test
    fun aRequestIsToldWithoutDetailsOnTheLockScreen() = runBlocking<Unit> {
        val key = "p/req/mac/${folder.id}"
        val states = MutableStateFlow(prepared())
        val follow = CoroutineScope(Dispatchers.Default).launch { bell.follow(states, { false }, locked, false) }
        states.value = prepared(folder)
        until("the request") { there().keys == setOf(key) }
        val n = there().getValue(key)
        assertEquals("Claude A asks for your approval", n.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals("Secret shop", n.extras.getCharSequence(Notification.EXTRA_SUB_TEXT).toString())
        assertEquals("On Mac mini, make ~/Secret/x the code folder. The project's chats then work there.", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertTrue(n.says().none { "reason" in it }, "the chat's own words are not told as if they were what is approved")
        assertEquals(Notification.VISIBILITY_SECRET to null, n.visibility to n.publicVersion)
        assertTrue(n.actions.isNullOrEmpty(), "nothing is decided from here")
        assertEquals(Opening("p", request = folder.id), taps.last { it != null })
        assertEquals("waiting", n.channelId)

        // Locked, with a question beside it: neither says what it is, nor does the one that holds them together.
        states.value = prepared(folder, questions = intArrayOf(1))
        until("both") { there().size == 2 }
        locked.value = true
        until("no details") { there().values.none { it.detailed() } }
        assertEquals(listOf("Something waits for you"), there().values.flatMap { it.says() }.distinct())
        assertEquals(setOf(Notification.VISIBILITY_PUBLIC), there().values.map { it.visibility }.toSet())
        until("the group") { manager.activeNotifications.any { it.tag == null } }
        assertEquals(listOf("2 things wait for you"), manager.activeNotifications.filter { it.tag == null }.flatMap { it.notification.says() })

        // Settled on the computer: gone, and the question stays.
        states.value = prepared(questions = intArrayOf(1))
        until("only the question") { there().keys == setOf("p/w1") }
        follow.cancelAndJoin()
    }

    @Test
    fun aRequestGoesWhenItIsDecidedOnThePhoneAndIsNotToldTwice() = runBlocking<Unit> {
        val key = "p/req/mac/${folder.id}"
        val states = MutableStateFlow(prepared(folder))
        suspend fun following(then: suspend () -> Unit) {
            val follow = CoroutineScope(Dispatchers.Default).launch { bell.follow(states, { false }, locked, false) }
            then()
            follow.cancelAndJoin()
        }
        following { until("the request") { key in there() } }
        // Swiped away, and the app starts anew: it does not come back. The question that comes says when everything was looked at.
        manager.cancelAll()
        states.value = prepared(folder, questions = intArrayOf(1))
        following {
            until("the question") { "p/w1" in there() }
            assertEquals(setOf("p/w1"), there().keys)
            // Another one, decided here: its computer has not written so yet.
            val next = folder.copy(shown = folder.shown.copy(id = "1123456789abcdef"))
            states.value = prepared(folder, next, questions = intArrayOf(1))
            until("the next one") { there().keys == setOf("p/w1", "p/req/mac/${next.id}") }
            states.value = states.value.copy(answered = setOf(next.id))
            until("decided") { there().keys == setOf("p/w1") }
        }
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

    private fun used(at: Long?, stage: VaultView.Stage = VaultView.Stage.Ready) = VaultView(stage = stage, kitUsed = at, items = listOf(VaultEntry("i", listOf(VaultSide("v", "d", 1, VaultText("Secret shop", "me@example.com"), emptyMap())), false, null, emptyList(), false)))

    /** Somebody opened the vault with its page: said once, without a name of what is in it, and on the lock screen like all others. */
    @Test
    fun aUsedRecoveryPageIsTold() = runBlocking<Unit> {
        val scope = CoroutineScope(Dispatchers.Default)
        val views = MutableStateFlow(used(null))
        var tell = scope.launch { bell.vault(views, { false }, locked, false) }
        views.value = used(5)
        until("told") { "vault" in there() }
        val n = there().getValue("vault")
        assertEquals("Your vault's recovery page was used", n.says().first())
        assertTrue(n.says().none { "Secret" in it || "example.com" in it }, "${n.says()}")
        assertEquals("waiting", n.channelId)
        assertEquals(Notification.VISIBILITY_SECRET, n.visibility)
        assertTrue(n.actions.isNullOrEmpty())
        locked.value = true
        until("no details") { there()["vault"]?.says() == listOf("Something waits for you") }
        locked.value = false
        until("the details again") { there()["vault"]?.says()?.size == 3 }

        // Swiped away: not again for the same time, also when the app started anew in between; again for another one.
        manager.cancelAll()
        tell.cancelAndJoin()
        views.value = used(null, VaultView.Stage.Loading)
        tell = scope.launch { bell.vault(views, { false }, locked, false) }
        views.value = used(5)
        delay(300)
        assertEquals(emptySet(), there().keys)
        views.value = used(9)
        until("the next time") { "vault" in there() }
        // The tasks' notifications come and go beside it.
        val states = MutableStateFlow(state(1))
        val follow = scope.launch { bell.follow(states, { false }, locked, false) }
        until("both") { there().keys == setOf("vault", "p/w1") }
        states.value = state()
        until("the task's is settled") { there().keys == setOf("vault") }
        // The person said in the app that they know.
        views.value = used(null)
        until("gone") { there().isEmpty() }
        follow.cancelAndJoin()
        tell.cancelAndJoin()
    }

    @Test
    fun aUsedRecoveryPageIsNotToldToWhoeverHasTheAppOpen() = runBlocking<Unit> {
        val tell = CoroutineScope(Dispatchers.Default).launch { bell.vault(MutableStateFlow(used(5)), { true }, locked, false) }
        delay(300)
        assertEquals(emptySet(), there().keys)
        tell.cancelAndJoin()
    }

    private fun held(vararg reqs: String) = VaultView(stage = VaultView.Stage.Ready, open = true, held = if (reqs.isEmpty()) emptyList() else listOf(HeldBack("i", "Secret shop", reqs.size, 100L + reqs.size, reqs.toSet())))

    /** An answer was held back: a sound once for each request, no word of which item, and on the lock screen like all others. */
    @Test
    fun anAnswerThatWasHeldBackIsToldOnce() = runBlocking<Unit> {
        val scope = CoroutineScope(Dispatchers.Default)
        val views = MutableStateFlow(held())
        var looking = false
        var tell = scope.launch { bell.vaultHeld(views, { looking }, locked, false) }
        views.value = held("a")
        until("told") { "vault-held" in there() }
        val n = there().getValue("vault-held")
        assertEquals(listOf("The vault held back an answer", "Your approval ended. Open the app to see why and what to do."), n.says().distinct())
        assertEquals("waiting" to Notification.VISIBILITY_SECRET, n.channelId to n.visibility)
        assertTrue(n.extras.keySet().none { "Secret shop" in "${n.extras.get(it)}" })
        locked.value = true
        until("no details") { there()["vault-held"]?.says() == listOf("Something waits for you") }
        assertEquals(Notification.VISIBILITY_PUBLIC, there().getValue("vault-held").visibility)
        locked.value = false
        until("again") { there()["vault-held"]?.says()?.first() == "The vault held back an answer" }

        // Swiped away: not again for the same, also when the app or the connection started anew.
        manager.cancelAll()
        tell.cancelAndJoin()
        views.value = VaultView()
        tell = scope.launch { bell.vaultHeld(views, { looking }, locked, false) }
        views.value = held("a")
        delay(300)
        assertEquals(emptySet(), there().keys)
        // The phone started anew and took it away: back without a sound.
        tell.cancelAndJoin()
        tell = scope.launch { bell.vaultHeld(views, { looking }, locked, true) }
        until("back") { there()["vault-held"]?.channelId == "waiting-quiet" }
        views.value = held("a", "b")
        until("the next one") { there()["vault-held"]?.channelId == "waiting" }
        // Read in the app.
        views.value = held()
        until("gone") { there().isEmpty() }
        // In front of the person it stands on the first page.
        looking = true
        views.value = held("c")
        delay(300)
        assertEquals(emptySet(), there().keys)
        tell.cancelAndJoin()
    }

    @Test
    @Config(qualifiers = "tr")
    fun anAnswerThatWasHeldBackIsToldInTurkish() = runBlocking<Unit> {
        val tell = CoroutineScope(Dispatchers.Default).launch { bell.vaultHeld(MutableStateFlow(held("a")), { false }, locked, false) }
        until("told") { "vault-held" in there() }
        assertEquals(listOf("Kasa bir cevabı kesti", "Onayın bitti. Nedenini ve ne yapacağını görmek için uygulamayı aç."), there().getValue("vault-held").says().distinct())
        tell.cancelAndJoin()
    }

    /** Nobody is left to hide it when the phone is locked. */
    @Test
    fun anAnswerThatWasHeldBackIsCoveredWithTheOthers() = runBlocking<Unit> {
        val tell = CoroutineScope(Dispatchers.Default).launch { bell.vaultHeld(MutableStateFlow(held("a")), { false }, locked, false) }
        until("told") { "vault-held" in there() }
        tell.cancelAndJoin()
        bell.coverAll(ending = true)
        assertEquals(listOf("Something waits for you"), there().getValue("vault-held").says())
        bell.clear()
        assertEquals(emptySet(), there().keys)
    }

    private fun asked(vararg reqs: String) = VaultView(stage = VaultView.Stage.Ready, asks = reqs.mapIndexed { i, r ->
        VaultAsk(VaultQuestion(r, "d", "i", "v", "p", AskTarget("GET", "secret-shop.example.com", "/v1/hidden"), null, AskScope(1, 120), "landing-page", "writer", "LP-3", "the reason", Jwk(x = "x", y = "y"), 100L + i, 9_000), AskState.Fits, "Secret shop", "me@example.com")
    })

    /** Of what a chat asks for with a secret nothing is told, on the lock screen or off it; and nothing in the notification approves it. */
    @Test
    fun aRequestForASecretIsToldWithoutAWordOfIt() = runBlocking<Unit> {
        val scope = CoroutineScope(Dispatchers.Default)
        val views = MutableStateFlow(asked())
        var looking = false
        var tell = scope.launch { bell.vaultAsks(views, { looking }, locked) }
        views.value = asked("a")
        until("told") { "vault-asks" in there() }
        val n = there().getValue("vault-asks")
        assertEquals(listOf("A vault request waits for you", "Open the app to look at it. It is approved only there."), n.says().distinct())
        assertEquals("waiting", n.channelId)
        assertEquals(Notification.VISIBILITY_SECRET, n.visibility)
        assertTrue(n.actions.isNullOrEmpty())
        val all = n.extras.keySet().joinToString { "${n.extras.get(it)}" }
        for (word in listOf("secret-shop", "hidden", "Secret shop", "me@example.com", "writer", "landing-page", "LP-3", "the reason")) assertTrue(word !in all, word)
        locked.value = true
        until("no details") { there()["vault-asks"]?.says() == listOf("Something waits for you") }
        assertTrue(there().getValue("vault-asks").actions.isNullOrEmpty())
        locked.value = false
        until("again") { there()["vault-asks"]?.says()?.first() == "A vault request waits for you" }

        // Swiped away: only another one brings it back.
        manager.cancelAll()
        locked.value = true
        delay(300)
        assertEquals(emptySet(), there().keys)
        views.value = asked("a", "b")
        until("the next one") { there()["vault-asks"]?.channelId == "waiting" }
        locked.value = false
        views.value = asked()
        until("settled") { there().isEmpty() }
        // While the person looks at the app it is on its first page.
        looking = true
        views.value = asked("c")
        delay(300)
        assertEquals(emptySet(), there().keys)

        // The app started anew, and the service asks for the same again: it is there, without a sound.
        looking = false
        tell.cancelAndJoin()
        views.value = asked()
        tell = scope.launch { bell.vaultAsks(views, { looking }, locked) }
        views.value = asked("c")
        until("back") { there()["vault-asks"]?.channelId == "waiting-quiet" }
        // What the person's browser asks for is told in the same words.
        views.value = VaultView(stage = VaultView.Stage.Ready, browser = listOf(BrowserAsk.Form("d", "d", "secret-shop.example.com", 200, 9_000, Jwk(x = "x", y = "y"))))
        until("the browser") { there()["vault-asks"]?.channelId == "waiting" }
        assertEquals("A vault request waits for you", there().getValue("vault-asks").says().first())
        assertTrue(there().getValue("vault-asks").extras.let { x -> x.keySet().none { "secret-shop" in "${x.get(it)}" } })
        tell.cancelAndJoin()
        bell.clear()
        assertEquals(emptySet(), there().keys)
    }
}
