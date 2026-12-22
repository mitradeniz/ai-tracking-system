package com.aitrackingsystem.shared

import com.aitrackingsystem.shared.RingPart.Bad
import com.aitrackingsystem.shared.RingPart.Done
import com.aitrackingsystem.shared.RingPart.Run
import com.aitrackingsystem.shared.RingPart.Wait
import com.aitrackingsystem.shared.RingPart.You
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RingTest {
    private fun near(expected: Float, actual: Float) = assertTrue(abs(expected - actual) < 0.01f, "expected $expected, was $actual")

    /** Parts follow each other, none is empty, and together with their gaps they close the ring. */
    private fun closes(arcs: List<RingArc>) {
        arcs.forEach { assertTrue(it.sweep > 0f) }
        for (i in 1 until arcs.size) assertTrue(arcs[i].start > arcs[i - 1].start + arcs[i - 1].sweep, "parts touch: ${arcs[i - 1]} ${arcs[i]}")
        near(360f, arcs.last().start + arcs.last().sweep + arcs.first().start)
    }

    @Test
    fun noTaskNoRing() = assertEquals(emptyList(), ringArcs(emptyList()))

    @Test
    fun oneTaskIsTheWholeRing() {
        val arc = ringArcs(listOf(You)).single()
        assertEquals(RingArc(You, 6f, 348f), arc)
    }

    @Test
    fun theDraftsNineTasks() {
        val ring = listOf(Done, Done, Done, You, Run, You, Wait, Wait, Wait)
        val arcs = ringArcs(ring)
        assertEquals(ring, arcs.map { it.part })
        arcs.forEachIndexed { i, a ->
            near(i * 40f + 3.5f, a.start)
            near(33f, a.sweep)
        }
        closes(arcs)
    }

    @Test
    fun twoTasksAreHalves() {
        val (a, b) = ringArcs(listOf(Done, Wait))
        near(3.5f, a.start); near(173f, a.sweep)
        near(183.5f, b.start); near(173f, b.sweep)
    }

    @Test
    fun everySizeOfPlanCloses() {
        for (n in 2..400) {
            closes(ringArcs(List(n) { Wait }))
            closes(ringArcs(List(n) { You }))
            closes(ringArcs(List(n) { if (it == n / 2) You else Done }))
            closes(ringArcs(List(n) { if (it == 0) Done else Bad }))
        }
    }

    @Test
    fun whatWaitsIsSeenInALargePlan() {
        val arcs = ringArcs(List(200) { if (it == 50) You else Done })
        near(5.6f, arcs[50].sweep)
        assertTrue(arcs[0].sweep < 1.8f)
        // Many of them take half of the ring at most.
        near(180f, ringArcs(List(200) { if (it < 60) Bad else Done })[60].let { it.start - (360f - 180f) / 140 * 0.15f })
    }

    @Test
    fun tasksToParts() {
        val tasks = listOf("done", "in_progress", "dispatched", "review", "ready", "waiting", "blocked", "failed", "something new", "blocked")
            .mapIndexed { i, s -> BoardTask(id = "T-$i", title = "", status = s) }
        assertEquals(listOf(Done, Run, Run, Run, Wait, Wait, Bad, Bad, Wait, You), ringOf(tasks, setOf("T-9")))
    }
}
