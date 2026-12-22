package com.aitrackingsystem.shared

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
