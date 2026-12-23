package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json

/** A phone sleeps when its screen is off: this keeps it going for that long, from now. */
fun interface Awake {
    fun stay(ms: Long)
}

/** What waits for the person, and in which project. */
data class Asked(val view: ProjectView, val waiting: Waiting) {
    /** Names this question on this phone. */
    val key: String get() = "${view.id}/${waiting.id}"
}

/**
 * What of the boards the person is told about while the app is closed: each question once, also when the app or
 * the phone started anew in between ("prefs" keeps which), and no more when it is settled, wherever that was.
 */
class Told(private val prefs: Prefs) {
    /** "new": not told yet. "open": all that wait now. "settled": the keys of those that wait no more. */
    data class Change(val new: List<Asked>, val open: List<Asked>, val settled: Set<String>)

    private var known: Set<String> = prefs.get(TOLD)?.let { runCatching { Json.decodeFromString<Set<String>>(it) }.getOrNull() }.orEmpty()

    /**
     * Null while nothing certain is known: only a board that came over a living connection counts, not the kept
     * one. "looking": the person has the app in front of them, and so needs no telling.
     */
    fun next(state: UiState, looking: Boolean): Change? {
        if (state.stage != UiState.Stage.Ready || state.link != Link.Live) return null
        val open = state.projects.flatMap { p -> p.board?.waiting.orEmpty().filter { it.id !in state.answered }.map { Asked(p, it) } }.sortedBy { it.waiting.since }
        val keys = open.mapTo(mutableSetOf()) { it.key }
        // A board that cannot be read, or does not tell what waits, settles nothing.
        val silent = state.projects.filter { it.board?.waiting == null }.map { "${it.id}/" }
        val settled = known.filterTo(mutableSetOf()) { k -> k !in keys && silent.none { k.startsWith(it) } }
        val new = if (looking) emptyList() else open.filter { it.key !in known }
        val now = known - settled + keys
        if (now != known) {
            known = now
            prefs.set(TOLD, Json.encodeToString(now))
        }
        return Change(new, open, settled)
    }

    companion object {
        const val TOLD = "told"
    }
}

/** The hours without a sound, in minutes of the day; "to" is not in them. They may go over midnight. */
data class Quiet(val from: Int, val to: Int) {
    fun holds(minute: Int): Boolean = if (from <= to) minute in from until to else minute >= from || minute < to

    override fun toString() = "$from-$to"

    companion object {
        const val DAY = 24 * 60
        val Usual = Quiet(23 * 60, 8 * 60)

        fun of(text: String?): Quiet? = text?.let { Regex("(\\d{1,4})-(\\d{1,4})").matchEntire(it) }?.groupValues?.drop(1)?.map { it.toInt() }?.takeIf { l -> l.all { it < DAY } }?.let { Quiet(it[0], it[1]) }
    }
}
