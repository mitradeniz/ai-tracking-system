package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlin.math.ceil

/**
 * What the person is told beside the fingerprint, in the app's language. "lead" is what decides (whose chat, the answer, the
 * code), each on a line of its own, and stands in the dialog in any case; "text" is the rest. "own": only the app's own short words, nothing that came from elsewhere.
 */
data class PersonWords(val title: String, val subtitle: String? = null, val lead: String? = null, val text: String? = null, val cancel: String, val own: Boolean = false) {
    /** What stands under the two lines at the top. */
    val body: String? get() = listOfNotNull(lead, text).joinToString("\n").ifEmpty { null }

    /**
     * Whether the system's dialog shows all of it at once. It has one line each for the title and the subtitle, and says nothing
     * when it cuts something (Android 12); so this counts carefully. "scale": the phone's type size.
     */
    fun fits(scale: Float): Boolean {
        if (own) return true
        val s = scale.coerceAtLeast(1f)
        val lines = body.orEmpty().split('\n').sumOf { ceil(it.length * s / LINE).toInt().coerceAtLeast(1) }
        return title.length * s <= TITLE && subtitle.orEmpty().length * s <= SUBTITLE && lines * s <= LINES && listOfNotNull(title, subtitle).none { '\n' in it }
    }

    /** For the dialog after all of it was read on a page. "read" says that. What is cut is seen to be cut. */
    fun short(read: String) = copy(subtitle = subtitle?.let { cut(it, SUBTITLE) }, lead = lead?.lines()?.joinToString("\n") { cut(it, LINE) }, text = read)

    private fun cut(s: String, most: Int) = s.replace('\n', ' ').let { if (it.length <= most) it else it.take(most - 1).trimEnd() + "…" }

    private companion object {
        const val TITLE = 28
        const val SUBTITLE = 38
        const val LINE = 38
        const val LINES = 6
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
