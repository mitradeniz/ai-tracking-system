package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Watching
import com.aitrackingsystem.shared.WithPerson
import com.aitrackingsystem.shared.nowMillis
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** That a task is with the person, and what its chat waits for: a mark in the project's list, a sentence on the task's page. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h2400dp-mdpi")
class TaskMarksTest {
    private val now = nowMillis()
    private val until = now + 25 * 60_000
    private val since = now - 3_600_000
    private val task = BoardTask("T-1", "Prices", "in_progress", shown = "watching", agent = "ui", last = "The build runs.")
    private val both = task.copy(withPerson = WithPerson("ui", since), watching = Watching("CI of the pull request", until))

    private fun view(t: BoardTask) = ProjectView("site", "Landing page", BoardDoc(chats = listOf(BoardChat("ui", "Interface")), tasks = listOf(t), waiting = emptyList()), on = true)
    private fun state(t: BoardTask) = UiState(UiState.Stage.Ready, projects = listOf(view(t)), link = Link.Live)
    private fun desk() = Desk(noPhone(), mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})
    private fun at(time: Long, look: Look = Look.Ra, large: Boolean = false, content: @Composable () -> Unit): Screen {
        val shown = @Composable { CompositionLocalProvider(LocalNow provides time) { content() } }
        return Screen(look) { if (large) Large(shown) else shown() }
    }
    private fun list(t: BoardTask, time: Long = now, look: Look = Look.Ra, large: Boolean = false) = at(time, look, large) { ProjectScreen(view(t), state(t), desk()) }
    private fun page(t: BoardTask, time: Long = now, look: Look = Look.Ra, large: Boolean = false) = at(time, look, large) { TaskScreen(view(t), t, state(t), desk()) }
    private fun Screen.strips() = nodes().filter { it.config.getOrNull(SemanticsProperties.Role) == Role.Checkbox }
    private fun Screen.has(vararg all: String) { for (t in all) assertTrue(t in texts(), "$t: ${texts()}") }

    @Test
    fun theListHasAShortMark() {
        for (look in Look.entries) list(both, look = look).has("With you", "The chat waits (until ${clockText(until)}): CI of the pull request")
        list(task.copy(watching = Watching("CI"))).has("The chat waits for: CI")
        list(task.copy(watching = Watching(null))).has("The chat waits for: Something it started")
        // One that stands still has a card of its own.
        list(both.copy(status = "blocked", shown = "blocked", watching = null, reason = "No key")).has("With you", "T-1 · No key")
    }

    @Test
    fun thePageSaysItInASentence() {
        for (look in Look.entries) page(both, look = look).has(
            "With you", "You work on this task with Interface yourself. The manager leaves it alone until you hand it over, or until the work is finished and you write no more.", "With you since: ${clockText(since)}",
            "The chat waits for", "CI of the pull request", "Until ${clockText(until)} at the latest. It goes on by itself when that is done.",
        )
        page(task.copy(withPerson = WithPerson("ui", kept = true), watching = Watching(null))).let { s ->
            s.has("You work on this task with Interface yourself. The manager leaves it alone until you hand it over.", "Something it started", "It goes on by itself when that is done.")
            assertTrue(s.texts().none { "since" in it }, "it is not known since when: ${s.texts()}")
        }
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun inTurkishToo() {
        list(both).has("Sende", "Sohbet bekliyor (en geç ${clockText(until)}): CI of the pull request")
        list(task.copy(watching = Watching(null))).has("Sohbet bekliyor: Kendi başlattığı bir iş")
        page(both).has(
            "Sende", "Bu görevi Interface ile kendin yürütüyorsun. Sen bırakana ya da iş bitip yazışman durana kadar yönetici karışmıyor.", "Şu zamandan beri sende: ${clockText(since)}",
            "Sohbetin beklediği", "En geç şu zamana kadar: ${clockText(until)}. Bitince kendiliğinden devam eder.",
        )
        page(task.copy(withPerson = WithPerson("ui", kept = true))).has("Bu görevi Interface ile kendin yürütüyorsun. Sen bırakana kadar yönetici karışmıyor.")
    }

    @Test
    fun aWaitWhoseTimeIsOverIsNotShown() {
        val watched = task.copy(watching = Watching("CI", until))
        for (time in listOf(until, until + 1)) {
            assertEquals(list(task, time).texts(), list(watched, time).texts())
            assertEquals(page(task, time).texts(), page(watched, time).texts())
        }
        list(watched, until - 1).has("The chat waits (until ${clockText(until)}): CI")
        page(watched, until - 1).has("CI")
    }

    @Test
    fun withoutThemNothingIsSaidOfThem() {
        for (texts in listOf(list(task).texts(), page(task).texts())) assertTrue(texts.none { "With you" in it || "waits" in it }, "$texts")
    }

    /** What a chat writes can be 200 characters long. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    fun aLongOneFitsOnTheNarrowestPhone() {
        val long = both.copy(watching = Watching("the preview build ".repeat(11).trim(), until))
        for (look in Look.entries) for (large in listOf(false, true)) {
            list(long, look = look, large = large).let { it.fits(320, it.strips()) }
            page(long, look = look, large = large).let { it.fits(320, it.strips()) }
        }
    }
}
