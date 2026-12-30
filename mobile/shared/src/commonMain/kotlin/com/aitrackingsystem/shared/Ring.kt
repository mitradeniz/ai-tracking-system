package com.aitrackingsystem.shared

import kotlin.math.roundToInt

/** What one part of the ring around the eye says about its task. */
enum class RingPart {
    Done, Run, Wait,

    /** Waits for the person: thick. */
    You,

    /** Blocked or failed: thick. */
    Bad;

    val thick: Boolean get() = this == You || this == Bad
}

/** One part, in degrees: 0 is at the top, clockwise. */
data class RingArc(val part: RingPart, val start: Float, val sweep: Float)

private const val GAP = 7f
private const val GAP_ALONE = 12f
private const val THICK_SHARE = 8f

/**
 * The ring: every task is a part, in the plan's order and all of the same length. In a plan with many tasks
 * the gaps get narrower with the parts, and the thick ones keep a length that can be seen (at most half of
 * the ring for all of them), so that a task that waits for the person does not get lost among two hundred.
 */
fun ringArcs(ring: List<RingPart>): List<RingArc> {
    val n = ring.size
    if (n == 0) return emptyList()
    if (n == 1) return listOf(RingArc(ring[0], GAP_ALONE / 2, 360f - GAP_ALONE))
    val equal = 360f / n
    val thick = ring.count { it.thick }
    val mixed = thick in 1 until n
    val thickShare = if (mixed) maxOf(equal, minOf(THICK_SHARE, 180f / thick)) else equal
    val thinShare = if (mixed) (360f - thick * thickShare) / (n - thick) else equal
    var at = 0f
    return ring.map { part ->
        val share = if (part.thick) thickShare else thinShare
        val gap = minOf(GAP, share * 0.3f)
        RingArc(part, at + gap / 2, share - gap).also { at += share }
    }
}

/** The ring of a board; "needsPerson": the tasks that wait for the person, as the computer says. */
fun ringOf(tasks: List<BoardTask>, needsPerson: Set<String> = emptySet()): List<RingPart> = tasks.map { partOf(it, needsPerson) }

fun partOf(task: BoardTask, needsPerson: Set<String> = emptySet()): RingPart =
    if (task.id in needsPerson) RingPart.You else when (task.shown ?: task.status) {
        "needs_you" -> RingPart.You
        "done" -> RingPart.Done
        // Finished work the manager looks at goes on without the person, and so does what a chat watches.
        "in_progress", "dispatched", "review", "watching" -> RingPart.Run
        "blocked", "failed" -> RingPart.Bad
        else -> RingPart.Wait
    }

/**
 * How far a project is, from its tasks: done is what the board calls done, and the percentage is rounded as the desktop app does it,
 * so that both show the same. "left": all that is not done, whatever holds it up.
 */
data class Progress(val done: Int = 0, val run: Int = 0, val you: Int = 0, val bad: Int = 0, val wait: Int = 0) {
    val total: Int get() = done + run + you + bad + wait
    val left: Int get() = total - done
    val percent: Int get() = if (total == 0) 0 else (done * 100.0 / total).roundToInt()

    /** The ring as a bar: what is done from the top on, then what runs; what is left stays open. Each as long as its share. */
    fun arcs(): List<RingArc> {
        if (total == 0) return emptyList()
        val (d, r) = 360f * done / total to 360f * run / total
        return listOf(RingArc(RingPart.Done, 0f, d), RingArc(RingPart.Run, d, r)).filter { it.sweep > 0f }
    }

    /** Its parts, in the order of a bar; none is empty. */
    fun parts(): List<Pair<RingPart, Int>> =
        listOf(RingPart.Done to done, RingPart.Run to run, RingPart.You to you, RingPart.Bad to bad, RingPart.Wait to wait).filter { it.second > 0 }
}

/** The part a task belongs to on its project's page: as in the ring, but what is done stays done. */
fun progressPart(task: BoardTask, needsPerson: Set<String> = emptySet()): RingPart = if (task.status == "done") RingPart.Done else partOf(task, needsPerson).let { if (it == RingPart.Done) RingPart.Wait else it }

fun progressOf(tasks: List<BoardTask>, needsPerson: Set<String> = emptySet()): Progress {
    val n = tasks.groupingBy { progressPart(it, needsPerson) }.eachCount()
    fun of(part: RingPart) = n[part] ?: 0
    return Progress(of(RingPart.Done), of(RingPart.Run), of(RingPart.You), of(RingPart.Bad), of(RingPart.Wait))
}

/**
 * How long the parts of a bar are, of "room": by their counts, but none shorter than "least" (one task among two hundred has to be
 * seen); the others give that up by their size. "least" gives way when there is no room for it.
 */
fun barWidths(counts: List<Int>, room: Float, least: Float): List<Float> {
    if (counts.isEmpty() || room <= 0f) return counts.map { 0f }
    val floor = minOf(least, room / counts.size)
    // Those that are too short get the least; that makes the others shorter, so once more until none is.
    var short = emptySet<Int>()
    while (true) {
        val rest = room - short.size * floor
        val sum = counts.filterIndexed { i, _ -> i !in short }.sum().coerceAtLeast(1)
        val more = counts.indices.filter { it !in short && rest * counts[it] / sum < floor }
        if (more.isEmpty() || short.size + more.size == counts.size) return counts.mapIndexed { i, n -> if (i in short || short.size + more.size == counts.size && i in more) floor else rest * n / sum }
        short = short + more
    }
}

/** What was finished, the last first. One without a time is older than all that have one; among those the plan's order says it. */
fun lastDone(tasks: List<BoardTask>): List<BoardTask> = tasks.filter { it.status == "done" }.asReversed().sortedByDescending { t -> t.at?.let(::epochMs) ?: Long.MIN_VALUE }

/** What was finished and still asks the person something, the last first. */
fun doneAsking(tasks: List<BoardTask>): List<BoardTask> = lastDone(tasks).filter { it.leftOpen?.asks?.isNotEmpty() == true }

/** What comes next, in the plan's order: what could begin now, then what waits for something. */
fun nextUp(tasks: List<BoardTask>): List<BoardTask> = tasks.sortedBy { it.status != "ready" || it.later != null }
