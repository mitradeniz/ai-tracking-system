package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** How much stands under the two lines at the top of the system's dialog. */
enum class Room(internal val lines: Int) {
    /** Several lines (seen on Android 15). */
    Lines(6),

    /** One line, and the rest is cut (seen on Android 12). */
    Line(1),
}

/**
 * What the person is told beside the fingerprint, in the app's language. "lead" is what decides (the answer and whose chat, the
 * code), each on a line of its own and the first the most, and stands in the dialog in any case; "text" is the rest. "own": only
 * the app's own short words, nothing that came from elsewhere. "brief": stands in the dialog in place of "lead" once all was read
 * on a page, where "text" is what counts: how it begins.
 */
data class PersonWords(val title: String, val subtitle: String? = null, val lead: String? = null, val text: String? = null, val cancel: String, val own: Boolean = false, val brief: String? = null) {
    /** What stands under the two lines at the top. */
    fun body(room: Room): String? = listOfNotNull(lead, text).joinToString("\n").ifEmpty { null }?.let { if (room == Room.Line) it.replace("\n", " · ") else it }

    /**
     * Whether the system's dialog shows all of it at once. It has one line each for the title and the subtitle, and does not say
     * what it cut; so this counts carefully. "scale": the phone's type size.
     */
    fun fits(scale: Float, room: Room): Boolean {
        if (own) return true
        val s = scale.coerceAtLeast(1f)
        val lines = linesOf(body(room).orEmpty()).sumOf { rows(it, s) }
        return width(title) * s <= TITLE && width(subtitle.orEmpty()) * s <= SUBTITLE && (if (room == Room.Line) lines == 1 else lines * s <= room.lines) &&
            listOfNotNull(title, subtitle).all { linesOf(it).size == 1 }
    }

    /** For the dialog after all of it was read on a page. "read" says that, where there is room. What is cut is seen to be cut. */
    fun short(read: String, room: Room) = copy(
        subtitle = subtitle?.let { cut(it, SUBTITLE) },
        lead = (brief ?: lead)?.let { l -> if (room == Room.Line) cut(l.replace("\n", " · "), LINE) else l.lines().joinToString("\n") { cut(it, LINE) } },
        text = read.takeIf { room == Room.Lines || (brief ?: lead) == null },
    )

    private fun cut(s: String, most: Int): String {
        val one = s.replace('\n', ' ')
        if (width(one) <= most) return one
        var n = one.length
        while (n > 0 && width(one.take(n)) + width("…") > most) n--
        return one.take(n).trimEnd() + "…"
    }

    private companion object {
        // On a screen 360 dp wide, by what Android 12 showed.
        const val TITLE = 25
        const val SUBTITLE = 36
        const val LINE = 40

        /** How many rows one line takes: a word that has no room any more goes to the next row whole, and one longer than a row is broken. */
        fun rows(line: String, scale: Float): Int {
            var rows = 1
            var at = 0f
            for ((n, word) in line.replace("\t", " ".repeat(8)).split(' ').withIndex()) {
                val space = if (n == 0) 0f else width(" ") * scale
                val w = width(word) * scale
                if (at > 0 && at + space + w > LINE) {
                    rows++
                    at = w
                } else at += space + w
                while (at > LINE) {
                    rows++
                    at -= LINE
                }
            }
            return rows
        }

        /** In letters like "n": some are narrower, capitals are wider, and those of some scripts take twice as much. */
        fun width(s: String): Float = s.fold(0f) { w, c -> w + if (c.code >= 0x1100) 2.2f else if (c in "mwMW@%") 1.5f else if (c in " .,:;'|!iıljtfrI-·") 0.6f else if (c.isUpperCase()) 1.3f else 1f }
    }
}

/** Shows what does not fit into the system's dialog on a page of the app, and waits until the person has read it. */
class Reader {
    private val _page = MutableStateFlow<PersonWords?>(null)
    private var answer: CompletableDeferred<Boolean>? = null

    /** What is to be read now. */
    val page: StateFlow<PersonWords?> = _page

    /** Comes back when the person goes on. NoticeException: they did not. */
    suspend fun read(words: PersonWords) {
        val said = CompletableDeferred<Boolean>()
        answer = said
        _page.value = words
        try {
            if (!said.await()) throw NoticeException(Say.NotConfirmed)
        } finally {
            _page.value = null
        }
    }

    fun goOn() { answer?.complete(true) }

    fun goBack() { answer?.complete(false) }
}
