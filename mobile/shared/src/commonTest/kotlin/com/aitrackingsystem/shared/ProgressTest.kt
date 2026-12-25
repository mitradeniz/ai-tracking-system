package com.aitrackingsystem.shared

import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ProgressTest {
    private fun task(id: String, status: String, at: String? = null, shown: String? = null) = BoardTask(id, id, status, shown, at = at)

    private fun near(expected: Float, actual: Float) = assertTrue(abs(expected - actual) < 0.01f, "expected $expected, was $actual")

    @Test
    fun theDesignsProject() {
        val p = Progress(done = 128, run = 3, you = 1, bad = 1, wait = 17)
        assertEquals(listOf(150, 22, 85), listOf(p.total, p.left, p.percent))
        val (done, run) = p.arcs()
        assertEquals(RingPart.Done to RingPart.Run, done.part to run.part)
        near(0f, done.start); near(360f * 128 / 150, done.sweep)
        near(done.sweep, run.start); near(360f * 3 / 150, run.sweep)
    }

    @Test
    fun aProjectWithoutATaskIsNotDone() {
        val p = progressOf(emptyList())
        assertEquals(listOf(0, 0, 0), listOf(p.total, p.left, p.percent))
        assertEquals(emptyList(), p.arcs())
        assertEquals(emptyList(), p.parts())
    }

    @Test
    fun whereAllIsDoneTheRingIsClosed() {
        val p = progressOf(List(20) { task("T-$it", "done") })
        assertEquals(listOf(20, 0, 100), listOf(p.total, p.left, p.percent))
        assertEquals(listOf(RingArc(RingPart.Done, 0f, 360f)), p.arcs())
    }

    @Test
    fun roundedAsTheDesktopDoes() {
        // Math.round in eyeOverview.ts: a half goes up.
        for ((done, total, percent) in listOf(Triple(1, 8, 13), Triple(3, 8, 38), Triple(1, 3, 33), Triple(2, 3, 67), Triple(1, 200, 1), Triple(1, 201, 0), Triple(0, 5, 0))) {
            assertEquals(percent, Progress(done = done, wait = total - done).percent, "$done of $total")
        }
    }

    @Test
    fun whatIsDoneStaysDone() {
        val tasks = listOf(task("A", "done"), task("B", "review"), task("C", "blocked"), task("D", "failed"), task("E", "ready"), task("F", "paused"), task("G", "blocked", shown = "waiting"))
        assertEquals(Progress(done = 1, run = 1, you = 1, bad = 1, wait = 3), progressOf(tasks, setOf("A", "C")))
    }

    @Test
    fun theBarShowsTheSmallestPartToo() {
        val w = barWidths(listOf(128, 3, 1, 1, 17), 300f, 4f)
        near(300f, w.sum())
        near(4f, w[2]); near(4f, w[3])
        assertTrue(w[0] > w[4] && w[4] > w[1] && w[1] > 4f, "$w")
        near(100f, barWidths(listOf(1, 1, 1), 300f, 4f)[0])
        assertEquals(listOf(300f), barWidths(listOf(7), 300f, 4f))
        assertEquals(emptyList(), barWidths(emptyList(), 300f, 4f))
        // No room for the least: all the same.
        assertEquals(listOf(2f, 2f, 2f), barWidths(listOf(90, 1, 1), 6f, 4f))
        for (n in 1..400) barWidths(listOf(n, 1, 2, 3, 400 - n + 1), 320f, 4f).let { near(320f, it.sum()); assertTrue(it.all { x -> x >= 3.99f }) }
    }

    @Test
    fun theLastFinishedComesFirst() {
        val tasks = listOf(
            task("A", "done", "2026-12-24T10:00:00.000Z"), task("B", "done"), task("C", "done", "2026-12-25T09:00:00.000+03:00"),
            task("D", "ready", "2026-12-25T12:00:00.000Z"), task("E", "done"), task("F", "done", "2026-12-25T07:00:00.000Z"),
        )
        assertEquals(listOf("F", "C", "A", "E", "B"), lastDone(tasks).map { it.id })
    }

    @Test
    fun whatCanBeginComesNext() {
        val held = task("C", "ready").copy(later = Later("2026-12-26T09:00:00.000Z"))
        assertEquals(listOf("B", "E", "A", "C", "D"), nextUp(listOf(task("A", "waiting"), task("B", "ready"), held, task("D", "waiting"), task("E", "ready"))).map { it.id })
    }
}
