package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json

/** A phone sleeps when its screen is off: this keeps it going for that long, from now. */
fun interface Awake {
    fun stay(ms: Long)
}

/** What waits for the person, and in which project. */
sealed interface Asked {
    val view: ProjectView

    /** Epoch ms. */
    val since: Long

    /** Names it on this phone: the project's id, a stroke, and what follows. (An id of a project or a question has none.) */
    val key: String

    /** What a chat asks, or something else about a task. */
    data class Question(override val view: ProjectView, val waiting: Waiting) : Asked {
        override val since get() = waiting.since
        override val key get() = "${view.id}/${waiting.id}"
    }

    /** What a chat prepared, on the computer where it waits. "about": the project it is about (UiState.about). */
    data class Prepared(override val view: ProjectView, val request: ChatRequest, val about: String) : Asked {
        override val since get() = request.since
        override val key get() = "${view.id}/$REQUEST${request.from}/${request.id}"
    }
}

private const val REQUEST = "req/"

/** A request is the same one in another project's document: one that opens a project moves when the project it stood in is closed. */
private fun same(key: String): String = key.substringAfter('/').takeIf { it.startsWith(REQUEST) } ?: key

/**
 * What the person is told about while the app is closed: each question of the boards, and each request that a chat prepared,
 * once, also when the app or the phone started anew in between ("prefs" keeps which), and no more when it is settled, wherever that was.
 */
class Told(private val prefs: Prefs) {
    /**
     * "new": not told yet. "open": all that wait, by the last boards. "settled": the keys of those that wait no more.
     * "certain": the boards came over a living connection; else they are the kept ones, and nothing is new or settled.
     * "out": this phone was taken out here, and nothing it was told is for it. "refused": the hub does not let it in. That is
     * nobody's signature, so nothing is forgotten by it: what is there stays, without details, and does not ring again later.
     * "moved": told already, by the key that is given: it goes on under its new one. "unheard": told, and nothing says yet whether it still waits.
     */
    data class Change(val new: List<Asked> = emptyList(), val open: List<Asked> = emptyList(), val settled: Set<String> = emptySet(), val certain: Boolean = true, val out: Boolean = false, val refused: Boolean = false, val moved: Map<String, String> = emptyMap(), val unheard: Set<String> = emptySet()) {
        /**
         * What becomes of the notifications that are there now ("there": their keys). "hidden": anybody can read them,
         * so each one is written without details, also without a connection and when no board knows it.
         * "restore": those that still wait come back; "late": these too, whose word had not come yet when the others did.
         * "refused" hides them too.
         */
        fun notices(there: Set<String>, hidden: Boolean, restore: Boolean = false, late: Set<String> = emptySet()): Notices {
            if (out) return Notices(there, emptyList(), emptySet())
            val write = open.filter { it.key in there || it in new || moved[it.key] in there || certain && (restore || it.key in late) }
            return Notices(settled, write, if (hidden || refused) there - settled - write.mapTo(mutableSetOf()) { it.key } else emptySet())
        }
    }

    /** By their keys: "remove" goes, "write" is there and says what the board says, "cover" says no details any more. */
    data class Notices(val remove: Set<String>, val write: List<Asked>, val cover: Set<String>)

    private var known: Set<String> = prefs.get(TOLD)?.let { runCatching { Json.decodeFromString<Set<String>>(it) }.getOrNull() }.orEmpty()

    /** "looking": the person has the app in front of them, and so needs no telling. */
    fun next(state: UiState, looking: Boolean): Change {
        if (state.stage != UiState.Stage.Ready) {
            // Paired again, the phone is told anew: the notifications are gone.
            know(emptySet())
            return Change(out = true)
        }
        val open = state.projects.flatMap { p ->
            p.board?.waiting.orEmpty().filter { it.id !in state.answered }.map { Asked.Question(p, it) } +
                p.requests.filter { it.id !in state.answered }.map { Asked.Prepared(p, it, state.about(p, it)) }
            // For a moment one that moves stands in both places: it stays where it was told.
        }.sortedBy { it.key !in known }.distinctBy { same(it.key) }.sortedBy { it.since }
        if (state.link != Link.Live) return Change(open = open, certain = false, refused = state.link == Link.Refused)
        val keys = open.mapTo(mutableSetOf()) { it.key }
        val moved = keys.filter { it !in known }.mapNotNull { k -> known.find { same(it) == same(k) }?.let { k to it } }.toMap()
        val settled = known.filterTo(mutableSetOf()) { k -> k !in keys && (k in moved.values || state.settles(k)) }
        val new = if (looking) emptyList() else open.filter { it.key !in known && it.key !in moved }
        val unheard = known - settled - keys
        know(known - settled + keys)
        return Change(new, open, settled, moved = moved, unheard = unheard)
    }

    /** Whether this one, which does not stand there, waits no more: by the word of who would say so, and not because that is missing. */
    private fun UiState.settles(key: String): Boolean {
        val view = projects.find { it.id == key.substringBefore('/') }
        val rest = key.substringAfter('/')
        // Only a board that tells what waits: not one that cannot be read, nor a project that the hub does not name.
        if (!rest.startsWith(REQUEST)) return view?.board?.waiting != null
        val from = rest.removePrefix(REQUEST).substringBefore('/')
        // Of a computer that was taken out nothing can be decided any more.
        return computers.none { it.kid == from } || view != null && from in view.requestsRead
    }

    private fun know(now: Set<String>) {
        if (now == known) return
        known = now
        prefs.set(TOLD, Json.encodeToString(now))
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
