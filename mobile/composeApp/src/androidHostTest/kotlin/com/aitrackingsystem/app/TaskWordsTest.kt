package com.aitrackingsystem.app

import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.font.FontWeight
import com.aitrackingsystem.shared.AwayWait
import com.aitrackingsystem.shared.AwayWhy
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Later
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.busyKey
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** On a task's screen the words of its chat have no marks; the person's, and what asks for a right, are as they were written. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h2400dp-mdpi")
class TaskWordsTest {
    private val command = "npm run test -- --project landing-page --reporter verbose --and-more-that-is-wide"
    private val task = BoardTask("T-1", "Prices", "blocked", agent = "a", reason = "Waits for **you**", last = "The **table** is ready:\n\n- `Table.tsx`\n- two lines\n\n```sh\n$command\n```\nNext: **the for…", can = setOf("task.reply"))

    private fun screen(look: Look = Look.Ra, t: BoardTask = task, waiting: Waiting? = null, draft: String = "", large: Boolean = false): Screen {
        val view = ProjectView("site", "Landing page", BoardDoc(tasks = listOf(t), waiting = listOfNotNull(waiting)), on = true)
        val desk = Desk(noPhone(), mutableStateMapOf(busyKey("site", "T-1", "task.reply") to draft), MainScope(), {}, { _, _ -> }, {})
        val shown = @androidx.compose.runtime.Composable { TaskScreen(view, t, UiState(UiState.Stage.Ready, projects = listOf(view), link = Link.Live), desk) }
        return Screen(look) { if (large) Large(shown) else shown() }
    }

    private fun Screen.bold(start: String) = nodes().flatMap { it.config.getOrNull(SemanticsProperties.Text).orEmpty() }.single { it.text.startsWith(start) }
        .let { said -> said.spanStyles.filter { it.item.fontWeight == FontWeight.Bold }.map { said.text.substring(it.start, it.end) } }

    @Test
    fun theChatsWordsHaveNoMarks() {
        for (look in Look.entries) {
            val s = screen(look)
            for (t in listOf("Waits for you", "The table is ready:", "Table.tsx", "two lines", command, "Next: the for…")) assertTrue(t in s.texts(), "$t: ${s.texts()}")
            assertEquals(listOf("you"), s.bold("Waits"))
            assertEquals(listOf("table"), s.bold("The table"))
            assertEquals(listOf("the for…"), s.bold("Next"), "it was cut there")
        }
    }

    @Test
    fun aQuestionItsDetailAndTheManagersNoteToo() {
        val texts = screen(waiting = Waiting("w", "T-1", WaitingKind.Decision, "a", 0, "Red **or** blue?", "- `red.css`\n- blue", "I would take **red**")).texts()
        for (t in listOf("Red or blue?", "red.css", "blue", "I would take red")) assertTrue(t in texts, "$t: $texts")
    }

    /** Each reason to wait for another computer in its long and its short words; the last one is a reason of a later version. */
    private fun reasons() = (AwayWhy.entries + null).map { why ->
        why to drawnTexts(Look.Ra) { for (short in listOf(false, true)) Text(awayText(AwayWait(why, "Studio"), short)) }
    }.also { all -> assertEquals(all.size * 2, all.flatMap { it.second.map { t -> t.trimEnd('.') + it.second.indexOf(t) } }.toSet().size, "each has words of its own: $all") }.toMap()

    @Test
    fun aComputerAtItsLimitAndATaskInTheWayAreNamed() {
        val said = reasons()
        assertEquals(listOf("Studio: it is at its limit now, its processor or its memory.", "Studio: processor or memory full"), said[AwayWhy.Load])
        assertEquals(listOf("Studio: a task there changes the same paths.", "Studio: a task there changes the same paths"), said[AwayWhy.Paths])
        assertEquals(listOf("Studio: it cannot take the task now. The app on your computer says why.", "Studio: cannot take it now"), said[null], "one that this version does not know")
        // On the task's page, for each computer.
        val texts = screen(t = task.copy(status = "ready", reason = null, away = listOf(AwayWait(AwayWhy.Load, "Studio"), AwayWait(AwayWhy.Paths, "Mini")))).texts()
        assertTrue(listOf(said[AwayWhy.Load]!![0], "Mini: a task there changes the same paths.").all { t -> texts.any { t in it } }, "$texts")
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun theSameInTurkish() {
        val said = reasons()
        assertEquals(listOf("Studio: şu an sınırında, işlemcisi ya da belleği dolu.", "Studio: işlemci ya da bellek dolu"), said[AwayWhy.Load])
        assertEquals(listOf("Studio: orada aynı yolları değiştiren bir görev var.", "Studio: aynı yolları değiştiren görev var"), said[AwayWhy.Paths])
        assertEquals("Studio: şu an alamıyor", said[null]!![1])
    }

    /** There the marks may be a part of what is allowed. */
    @Test
    fun whatAsksForARightIsShownLetterForLetter() {
        val question = "May I run `rm`?"
        val detail = "It asks to run: rm -rf **/dist __cache__ | tee `log`\n# all of it"
        for (w in listOf(Waiting("w", "T-1", WaitingKind.Approval, "a", 0, question, detail, need = Need.Command, strong = true), Waiting("w", "T-1", WaitingKind.Decision, "a", 0, question, detail, strong = true))) {
            val texts = screen(waiting = w).texts()
            assertTrue(question in texts && detail in texts, "$texts")
        }
    }

    @Test
    fun whatThePersonWritesStays() {
        val s = screen(t = task.copy(later = Later("2026-12-25T08:00:00Z", note = "with **them**")), draft = "**No**, `blue`")
        assertEquals("**No**, `blue`", s.field().config.getOrNull(SemanticsProperties.EditableText)?.text)
        assertTrue(s.texts().any { it.endsWith("with **them**") }, "${s.texts()}")
        // The computer's own reasons are said in the phone's language, as before.
        assertFalse(screen(t = task.copy(reason = "Waiting for your reply.")).texts().any { "**" in it })
    }

    /** Its two ways on: beside each other, or one below the other where both do not fit. Neither gives up its room to the other. */
    private fun card(width: Int, below: (Look, Boolean) -> Boolean, most: Int) {
        val (back, open) = "Yöneticiye bırak" to "Göreve git"
        val t = task.copy(can = setOf("task.handBack"))
        val w = Waiting("w", "T-1", WaitingKind.Decision, "a", 0, "Kırmızı mı?")
        val view = ProjectView("site", "Landing page", BoardDoc(tasks = listOf(t), waiting = listOf(w)), on = true)
        val state = UiState(UiState.Stage.Ready, projects = listOf(view), link = Link.Live)
        val desk = Desk(noPhone(), mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})
        for (look in Look.entries) for (large in listOf(false, true)) {
            val shown = @androidx.compose.runtime.Composable { Scrolling { WaitingCard(view, w, state, desk) } }
            val s = Screen(look) { if (large) Large(shown) else shown() }
            val (a, b) = s.button(back).boundsInRoot to s.button(open).boundsInRoot
            assertTrue(if (below(look, large)) b.top >= a.bottom else b.top == a.top && b.left >= a.right, "$look, large: $large: $a $b")
            assertEquals(listOf(1), s.lines(open), "$look, large: $large")
            assertTrue(s.lines(back).single() <= if (large) most else 1, "$look, large: $large: ${s.lines(back)}")
            s.fits(width)
        }
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w411dp-h2400dp-mdpi")
    fun theCardsTwoButtonsStandBelowEachOtherInLargeType() = card(411, { _, large -> large }, most = 1)

    /** Holo's letters are wide: there it is so in normal type too. The longer one alone may take two lines, one for each word. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    fun norAreTheyBrokenOnTheNarrowestPhone() = card(320, { _, _ -> true }, most = 2)

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "en-w320dp-h4000dp-mdpi")
    fun nothingGoesOverTheEdge() {
        val w = Waiting("w", "T-1", WaitingKind.Decision, "a", 0, "Red **or** blue?", "```\n$command\n```\n`${"path/".repeat(20)}`")
        for (look in Look.entries) for (large in listOf(false, true)) screen(look, waiting = w, large = large).fits(320)
    }
}
