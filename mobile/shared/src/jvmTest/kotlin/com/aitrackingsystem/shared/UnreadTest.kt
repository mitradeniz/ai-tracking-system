package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TestTimeSource

class UnreadTest {
    private val clock = TestTimeSource()
    private val unread = Unread(clock)
    private val a = Unread.Place("a", "board")
    private val b = Unread.Place("b", "board")

    @Test
    fun waitsTwiceAsLongEachTimeUpToHalfAMinute() {
        val waits = List(8) {
            unread.failed(a)
            unread.next()!!.second.also { clock += it }.inWholeSeconds
        }
        assertEquals(listOf(1L, 2, 4, 8, 16, 30, 30, 30), waits)
        // Read: the next time begins at one second again.
        unread.settled(a)
        assertNull(unread.next())
        unread.failed(a)
        assertEquals(a to 1.seconds, unread.next())
    }

    @Test
    fun eachHasAWaitOfItsOwn() {
        repeat(6) { unread.failed(a) }
        unread.failed(b)
        assertEquals(b to 1.seconds, unread.next())
        clock += 5.seconds
        assertEquals(b to 0.seconds, unread.next())
        unread.settled(b)
        assertEquals(a to 25.seconds, unread.next())
        unread.clear()
        assertNull(unread.next())
    }
}
