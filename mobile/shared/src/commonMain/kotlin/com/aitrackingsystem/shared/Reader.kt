package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * How much stands under the two lines at the top of the system's dialog, and how wide the subtitle and a line may be, in letters
 * like "n".
 */
enum class Room(internal val lines: Int, internal val subtitle: Int, internal val line: Int) {
    /** Several lines (seen on Android 15). */
    Lines(6, 36, 40),

    /**
     * One line, and the rest is cut without a sign (seen on Android 12). From the layout and the font of a phone with it: on a screen
     * 360 dp wide 34.4 and 39.3 fit, less the 3 % by which some letters are wider than counted here.
     */
    Line(1, 33, 38),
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
     * what it cut; so this counts carefully, and what has a character of unknown width never fits. "scale": the phone's type size.
     */
    fun fits(scale: Float, room: Room): Boolean {
        if (own) return true
        val s = scale.coerceAtLeast(1f)
        if (!listOfNotNull(title, subtitle, body(room)).flatMap(::linesOf).all { it.all(::measured) }) return false
        val lines = linesOf(body(room).orEmpty()).sumOf { rows(it, s, room.line) }
        return width(title) * s <= TITLE && width(subtitle.orEmpty()) * s <= room.subtitle && (if (room == Room.Line) lines == 1 else lines * s <= room.lines) &&
            listOfNotNull(title, subtitle).all { linesOf(it).size == 1 }
    }

    /** For the dialog after all of it was read on a page. "read" says that, where there is room. What is cut is seen to be cut. */
    fun short(read: String, room: Room) = copy(
        subtitle = subtitle?.let { cut(it, room.subtitle) },
        lead = (brief ?: lead)?.let { l -> if (room == Room.Line) cut(l.replace("\n", " · "), room.line) else l.lines().joinToString("\n") { cut(it, room.line) } },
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
        /** Only the app's own words stand there. */
        const val TITLE = 25

        /** How many rows one line takes: a word that has no room any more goes to the next row whole, and one longer than a row is broken. */
        fun rows(line: String, scale: Float, most: Int): Int {
            var rows = 1
            var at = 0f
            for ((n, word) in line.replace("\t", " ".repeat(8)).split(' ').withIndex()) {
                val space = if (n == 0) 0f else width(" ") * scale
                val w = width(word) * scale
                if (at > 0 && at + space + w > most) {
                    rows++
                    at = w
                } else at += space + w
                while (at > most) {
                    rows++
                    at -= most
                }
            }
            return rows
        }

        /**
         * Whether "width" knows the character: letters of western Europe and Turkey, Greek, Russian, Chinese, Japanese and Korean, usual
         * marks, and pictures. Letters of other scripts can be many times as wide.
         */
        fun measured(c: Char): Boolean = c in ' '..'~' || c in '\u00A0'..'\u017F' || c == '\t' || c in MARKS || greek(c) || russian(c) || full(c) || picture(c)

        private const val MARKS = "\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC"
        private fun greek(c: Char) = c in '\u0386'..'\u03CE'
        private fun russian(c: Char) = c in '\u0410'..'\u044F' || c == '\u0401' || c == '\u0451'
        private fun full(c: Char) = c in '\u3000'..'\u30FF' || c in '\u3400'..'\u4DBF' || c in '\u4E00'..'\u9FFF' || c in '\uAC00'..'\uD7A3' || c in '\uFF01'..'\uFF60'
        private fun picture(c: Char) = c in '\u2600'..'\u27BF' || c in '\uD83C'..'\uD83E' || c.isLowSurrogate() || c == '\uFE0F' || c == '\u200D'

        /** In letters like "n". Measured in Android's own font (Roboto, regular and medium): none is wider than here by more than 4 %. */
        fun width(s: String): Float = s.fold(0f) { w, c ->
            w + when {
                c in " .,:;'|!iıljtI-·" -> 0.6f
                c in "fr" -> 0.63f
                c in "MW@" -> 1.65f
                c == 'm' -> 1.6f
                c in "w%Ĳ©®¤¼½¾" -> 1.55f
                c in "ÆŒæœŴŵ—…" -> 2f
                c in "~#&" || c <= '\u017F' && c.isUpperCase() -> 1.3f
                c <= '~' || c in "şğçöü" -> 1f
                c <= '\u017F' -> 1.15f
                greek(c) || russian(c) -> 1.9f
                measured(c) -> 2.5f
                // One of these is a whole sentence.
                c in '\uFB50'..'\uFDFF' -> 20f
                else -> 5f
            }
        }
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
