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
    private fun Told.Change.new() = new.map { it.key }
    private fun Told.Notices.write() = write.map { it.key }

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
        assertEquals(setOf("p/a"), told.next(state("p" to board(ask("b"))), false).settled)
        // Answered on this phone: the board that says so is still on its way.
        val c = told.next(state("p" to board(ask("b"))).copy(answered = setOf("b")), false)
        assertEquals(setOf("p/b"), c.settled)
        assertTrue(c.open.isEmpty())
        assertEquals("[]", kept[Told.TOLD])
    }

    @Test
    fun believesOnlyALivingConnection() {
        val told = Told(prefs)
        assertEquals(emptyList(), told.next(state("p" to board(ask("a")), link = Link.Connecting), false).new(), "the kept board may be old")
        assertEquals(listOf("p/a"), told.next(state("p" to board(ask("a"))), false).new())
        assertEquals(emptySet(), told.next(state("p" to board(), link = Link.Lost), false).settled)
        // Not known what waits: neither new nor settled.
        for (b in listOf(null, BoardDoc())) assertEquals(emptySet(), told.next(state("p" to b), false).settled)
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"))), false).new())
    }

    @Test
    fun hidesWithoutAConnectionToo() {
        val told = Told(prefs)
        val there = setOf("p/a", "p/b")
        told.next(state("p" to board(ask("a"), ask("b"))), false)
        for (link in listOf(Link.Lost, Link.Connecting)) {
            val c = told.next(state("p" to board(ask("a"), ask("b")), link = link), false)
            // All that are there are written, with the words for whoever asks: "hidden" chooses them.
            for (hidden in listOf(true, false)) assertEquals(Told.Notices(emptySet(), c.open, emptySet()), c.notices(there, hidden))
            assertEquals(listOf("p/a", "p/b"), c.open.map { it.key })
            // One that was swiped away does not come back, and nothing comes back by a board that may be old.
            assertEquals(listOf("p/a"), c.notices(setOf("p/a"), true).write())
            assertEquals(emptyList(), c.notices(emptySet(), true, restore = true).write())
        }
        // The app started anew without a connection, and what it kept knows less: that one is covered, and stays covered.
        val less = Told(prefs).next(state("p" to board(ask("a")), link = Link.Lost), false)
        assertEquals(setOf("p/b"), less.notices(there, true).cover)
        assertEquals(emptySet(), less.notices(there, false).cover)
        assertEquals(there, Told(prefs).next(state(link = Link.Lost), false).notices(there, true).cover)
    }

    @Test
    fun takesAllAwayWhenThePhoneIsTakenOut() {
        val there = setOf("p/a", "q/old")
        val full = state("p" to board(ask("a")))
        for (out in listOf(full.copy(stage = UiState.Stage.Setup), full.copy(stage = UiState.Stage.Waiting), UiState())) {
            val told = Told(prefs)
            told.next(full, false)
            val c = told.next(out, false)
            for (hidden in listOf(true, false)) assertEquals(Told.Notices(there, emptyList(), emptySet()), c.notices(there, hidden, restore = true))
            assertEquals("[]", kept[Told.TOLD])
            // Let in again, it is told again.
            assertEquals(listOf("p/a"), told.next(full, false).new())
        }
    }

    /** The hub refuses the phone, which nobody signed: details go, nothing else, and it is not told again afterwards. */
    @Test
    fun theHubsRefusalAloneTakesNothingAway() {
        val told = Told(prefs)
        val full = state("p" to board(ask("a"), ask("b")))
        val there = setOf("p/a", "p/b", "q/old")
        assertEquals(2, told.next(full, false).new.size)
        repeat(3) {
            val c = told.next(full.copy(link = Link.Refused), false)
            assertTrue(c.refused && !c.out && c.new.isEmpty() && c.settled.isEmpty())
            for (hidden in listOf(true, false)) c.notices(there, hidden, restore = true).let { n ->
                assertEquals(emptySet(), n.remove)
                assertEquals(there, n.write().toSet() + n.cover, "each one is written without details")
            }
            assertEquals(emptyList(), told.next(full, false).new(), "let in again it does not ring again")
        }
        // Also when the app started anew in between.
        assertEquals(emptyList(), Told(prefs).next(full, false).new())
        assertEquals(setOf("p/a"), Told(prefs).next(state("p" to board(ask("b"))), false).settled)
    }

    @Test
    fun aProjectThatIsMissingIsNotSettled() {
        val told = Told(prefs)
        val there = setOf("p/a", "q/b")
        told.next(state("p" to board(ask("a")), "q" to board(ask("b"))), false)
        val none = told.next(state(), false)
        assertEquals(emptySet(), none.settled)
        assertEquals(Told.Notices(emptySet(), emptyList(), there), none.notices(there, true), "it stays, without details on the lock screen")
        assertEquals(Told.Notices(emptySet(), emptyList(), emptySet()), none.notices(there, false))
        // One is back: nothing is told twice, and it is settled by its own board only.
        assertEquals(emptyList(), told.next(state("p" to board(ask("a"))), false).new())
        assertEquals(setOf("p/a"), told.next(state("p" to board()), false).settled)
        assertEquals(setOf("q/b"), told.next(state("p" to board(), "q" to board()), false).settled)
    }

    @Test
    fun bringsBackWhatStillWaits() {
        Told(prefs).next(state("p" to board(ask("a"))), false)
        val c = Told(prefs).next(state("p" to board(ask("a"), ask("b"))), false)
        assertEquals(listOf("p/a", "p/b"), c.notices(emptySet(), true, restore = true).write())
        assertEquals(listOf("p/b"), c.notices(emptySet(), true).write(), "only the new one")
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
