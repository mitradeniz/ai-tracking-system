package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ToldTest {
    private val kept = mutableMapOf<String, String>()
    private val prefs = object : Prefs {
        override fun get(key: String) = kept[key]
        override fun set(key: String, value: String?) { if (value == null) kept.remove(key) else kept[key] = value }
    }

    private fun ask(id: String, task: String = "T-$id") = Waiting(id, task, WaitingKind.Decision, since = id.last().code.toLong())
    private fun board(vararg w: Waiting) = BoardDoc(waiting = w.toList())
    private fun state(vararg projects: Pair<String, BoardDoc?>, link: Link = Link.Live) =
        UiState(UiState.Stage.Ready, link = link, projects = projects.map { (id, b) -> ProjectView(id, id, b) })
    private fun Told.Change?.new() = this?.new?.map { it.key }

    @Test
    fun tellsEachQuestionOnce() {
        val told = Told(prefs)
        assertEquals(listOf("p/a", "p/b"), told.next(state("p" to board(ask("b"), ask("a"))), false).new(), "the oldest first")
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"), ask("b"))), false).new())
        assertEquals(listOf("p/c"), told.next(state("p" to board(ask("a"), ask("b"), ask("c"))), false).new())
        // The app ended and came back.
        assertEquals(emptyList(), Told(prefs).next(state("p" to board(ask("a"), ask("b"), ask("c"))), false).new())
        // The same id in another project is another question.
        assertEquals(listOf("q/a"), Told(prefs).next(state("p" to board(ask("a"), ask("b"), ask("c")), "q" to board(ask("a"))), false).new())
    }

    @Test
    fun takesBackWhatIsSettled() {
        val told = Told(prefs)
        told.next(state("p" to board(ask("a"), ask("b"))), false)
        assertEquals(setOf("p/a"), told.next(state("p" to board(ask("b"))), false)!!.settled)
        // Answered on this phone: the board that says so is still on its way.
        val c = told.next(state("p" to board(ask("b"))).copy(answered = setOf("b")), false)!!
        assertEquals(setOf("p/b"), c.settled)
        assertTrue(c.open.isEmpty())
        // The project is gone from the hub.
        told.next(state("p" to board(ask("d"))), false)
        assertEquals(setOf("p/d"), told.next(state(), false)!!.settled)
        assertEquals("[]", kept[Told.TOLD])
    }

    @Test
    fun believesOnlyALivingConnection() {
        val told = Told(prefs)
        assertNull(told.next(state("p" to board(ask("a")), link = Link.Connecting), false), "the kept board may be old")
        told.next(state("p" to board(ask("a"))), false)
        assertNull(told.next(state("p" to board(), link = Link.Lost), false))
        assertNull(told.next(UiState(), false))
        // Not known what waits: neither new nor settled.
        for (b in listOf(null, BoardDoc())) assertEquals(emptySet(), told.next(state("p" to b), false)!!.settled)
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"))), false).new())
    }

    @Test
    fun saysNothingToWhoLooks() {
        val told = Told(prefs)
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"))), true).new())
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"))), false).new(), "seen already")
    }

    @Test
    fun knowsTheQuietHours() {
        val night = Quiet(23 * 60, 8 * 60)
        for (m in listOf(23 * 60, 0, 7 * 60 + 59)) assertTrue(night.holds(m))
        for (m in listOf(8 * 60, 12 * 60, 22 * 60 + 59)) assertFalse(night.holds(m))
        assertTrue(Quiet(60, 120).holds(60) && !Quiet(60, 120).holds(120) && !Quiet(60, 60).holds(60))
        assertEquals(night, Quiet.of(night.toString()))
        for (bad in listOf(null, "", "5", "1-2-3", "a-b", "-1-5", "0-1440")) assertNull(Quiet.of(bad))
    }
}
