package com.aitrackingsystem.app

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.mapSaver
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.MAX_IMAGES
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.Phone
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

/** An image in what is being written: one the message had, by its id, or a new one, by its bytes. */
data class Shot(val key: String, val attached: Attached)

/** What is being written to a project's manager. */
data class Draft(
    val text: String = "",
    val images: List<Shot> = emptyList(),
    /** Images still being made ready, by their number. */
    val preparing: Set<Int> = emptySet(),
    /** The message being changed, instead of a new one. */
    val editing: String? = null,
    /** It began as a message that cannot be changed any more: it goes as a new one. */
    val anew: Boolean = false,
    /** What was being written before the person started to change a message. */
    val before: Draft? = null,
    /** An image that was chosen could not be read, or was one too many. */
    val problem: Problem? = null,
) {
    enum class Problem { Unreadable, TooMany }

    val empty get() = text.isBlank() && images.isEmpty()

    /** Something is half written here, or being made ready. */
    val begun get() = !empty || preparing.isNotEmpty()
    val room get() = (MAX_IMAGES - images.size - preparing.size).coerceAtLeast(0)

    /** An image is ready (null: it could not be read): for what it was chosen for, which may be put aside by now, or be gone. */
    fun ready(n: Int, shot: Shot?): Draft =
        if (n in preparing) copy(preparing = preparing - n, images = images + listOfNotNull(shot), problem = if (shot == null) Problem.Unreadable else problem)
        else copy(before = before?.ready(n, shot))
}

/**
 * What is half written, by project, for as long as the app runs: it outlives the screen (a turned phone, the
 * camera in front of the app), and goes only when the computer took it. The images are nowhere but here.
 * "number": which pairing they belong to, since the app started; the screens start anew with another.
 */
class Drafts(val number: Int = 0) {
    /** What is open and being written in the vault: in memory only, like the images. */
    val vault = VaultPages()
    private val all = mutableStateMapOf<String, Draft>()
    private val scope = MainScope()
    private var made = 0

    // Apart from what is written: it stays on when that is sent. Off again when the app starts anew.
    private val fingers = mutableStateMapOf<String, Boolean>()

    /** Whether what goes to this project's manager is to be signed with the fingerprint key. */
    fun finger(project: String): Boolean = fingers[project] == true

    fun finger(project: String, on: Boolean) {
        fingers[project] = on
    }

    fun of(project: String): Draft = all[project] ?: Draft()

    fun change(project: String, to: (Draft) -> Draft) {
        all[project] = to(of(project))
    }

    fun attach(project: String, picked: List<Picked>) {
        // Counted at once: a second choice meanwhile has only the room that is left.
        val room = of(project).room
        val taken = picked.take(room).map { made++ to it }
        change(project) { d -> d.copy(preparing = d.preparing + taken.map { it.first }, problem = if (picked.size > room) Draft.Problem.TooMany else null) }
        // One after the other: a large photo takes much memory while it is made smaller.
        scope.launch {
            for ((n, read) in taken) {
                val shot = read()?.let { Shot("new-$n", Attached.New(it)) }
                change(project) { it.ready(n, shot) }
            }
        }
    }

    fun remove(project: String, shot: Shot) = change(project) { it.copy(images = it.images - shot, problem = null) }

    /** Puts a message into the field, to change it where it is or to send it once more in other words. */
    fun edit(project: String, m: PersonMessage, inPlace: Boolean) = change(project) { d ->
        Draft(
            m.text, m.images.map { Shot(it, Attached.Kept(it)) }, editing = m.id.takeIf { inPlace }, anew = !inPlace,
            before = if (d.editing != null || d.anew) d.before else d.takeIf { !it.empty || it.preparing.isNotEmpty() }?.copy(problem = null),
        )
    }

    /** Back to what was being written before. */
    fun drop(project: String) = change(project) { it.before ?: Draft() }

    /** "editing": the message to change, while it still can be; else it goes as a new one. */
    fun send(phone: Phone, project: String, editing: String?, answerFirst: Boolean = false) {
        val d = of(project)
        if (d.empty || d.preparing.isNotEmpty()) return
        scope.launch { if (phone.write(project, d.text.trim(), d.images.map { it.attached }, editing, answerFirst, finger(project))) drop(project) }
    }

    fun unsend(phone: Phone, project: String, id: String) {
        scope.launch { if (phone.unsend(project, id) && of(project).editing == id) drop(project) }
    }

    /** Sends a message once more as it is: in its place while it waits, else as a new one. */
    fun again(phone: Phone, project: String, m: PersonMessage, inPlace: Boolean) {
        scope.launch { phone.write(project, m.text, m.images.map { Attached.Kept(it) }, m.id.takeIf { inPlace }, finger = finger(project)) }
    }

    fun stop(phone: Phone, project: String) {
        scope.launch { phone.stopLook(project) }
    }

    /** The words stay even when the system ends the app in the background; the images do not. */
    val saver: Saver<Drafts, Any> = mapSaver(
        save = { it.all.mapValues { (_, d) -> d.text }.filterValues { t -> t.isNotBlank() } },
        restore = { saved ->
            for ((p, t) in saved) if (p !in all) all[p] = Draft(t as String)
            this
        },
    )
}
