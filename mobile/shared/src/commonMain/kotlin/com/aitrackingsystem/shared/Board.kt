package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlin.time.Instant

/**
 * The hub document "board" as the phone reads it: the same rules as packages/core/src/phone.ts, tested on the
 * same examples (protocol/vectors/phone.json). What this version does not know is left out; the rest counts.
 */
@Serializable
data class BoardProject(val id: String = "", val name: String = "")

data class BoardDoc(
    val v: Int = 1,
    val project: BoardProject? = null,
    val chats: List<BoardChat> = emptyList(),
    val tasks: List<BoardTask> = emptyList(),
    /** What only the person can move on, oldest first. Null: this computer cannot tell, which is not "nothing". */
    val waiting: List<Waiting>? = null,
    /** The commands about the project itself that this computer takes. An older one names none. */
    val can: Set<String> = emptySet(),
) {
    /** The tasks in "waiting": one may be there more than once. */
    val needsPerson: Set<String>? get() = waiting?.mapTo(mutableSetOf()) { it.task }

    /** Written by an app that means something else by it than this one understands. */
    val newer: Boolean get() = v > BOARD_VERSION

    /** A chat's name; its id when it has none here. */
    fun chat(id: String?): String? = id?.let { chats.find { c -> c.id == it }?.name ?: it }
}

/** How much a chat may do without asking (ACCESS_LEVELS in packages/core/src/phone.ts), from the least to the most. */
enum class Access(val wire: String) { ReadOnly("readonly"), Edit("edit"), Full("full") }

/** Why the computer's access setting says nothing of a chat: the person runs it, a command of its own does, or another computer. */
enum class NoAccess { Manual, Custom, Elsewhere }

data class BoardChat(
    val id: String,
    val name: String,
    /** What its next run may do. Null: the setting has no effect ("without"), or this computer does not say. */
    val access: Access? = null,
    val without: NoAccess? = null,
    /** The computer takes a change of it from the phone. */
    val changes: Boolean = false,
)

const val BOARD_VERSION = 1

@Serializable
data class BoardTask(
    val id: String,
    val title: String,
    val status: String,
    /** As the desktop app shows it: the status, or "watching" or "needs_you". */
    val shown: String? = null,
    val agent: String? = null,
    val waitsFor: List<String> = emptyList(),
    val reason: String? = null,
    /** What its chat wrote last. */
    val last: String? = null,
    val at: String? = null,
    val later: Later? = null,
    /** The computer its chat is on, when that is not the one that wrote the board. */
    val computer: String? = null,
    /** Why it is ready and waits for another computer, one for each. Empty: it does not, or this computer cannot say so. */
    @Transient val away: List<AwayWait> = emptyList(),
    /** The person works on it with its chat themselves. Null: they do not, or this computer does not say. */
    @Transient val withPerson: WithPerson? = null,
    /** What its chat waits for. To be shown only while it counts: see "still". */
    @Transient val watching: Watching? = null,
    /** What its chat left open when it finished. Null: nothing, it is not done, or this computer does not say. */
    @Transient val leftOpen: LeftOpen? = null,
    /** The commands that do something for it now. Null: a computer from before they were told, which writes no "waiting" either. */
    val can: Set<String>? = null,
) {
    fun can(action: String): Boolean = can?.contains(action) ?: (action == "task.handBack" && (status == "blocked" || status == "review"))
}

/** Why a computer does not take a ready task (AWAY_WHY in packages/core/src/computers.ts). */
enum class AwayWhy(val wire: String) {
    Setup("setup"), Auto("auto"), Busy("busy"), Full("full"), Limit("limit"), Access("access"), Main("main"), Apart("apart"),
    Failed("failed"), Load("load"), Paths("paths"), Asked("asked"), Sent("sent"), Off("off"), Refused("refused"), Old("old"), Hub("hub")
}

/** One computer that a ready task waits for. "why" null: a reason this version does not know. "until": epoch ms. */
data class AwayWait(val why: AwayWhy?, val name: String? = null, val until: Long? = null)

/** The manager leaves the task to the person. "since": epoch ms, null when the computer does not know. "kept": until they hand it back, whatever becomes of it. */
data class WithPerson(val agent: String, val since: Long? = null, val kept: Boolean = false)

/** The chat waits for something it started (CI, a deploy) and goes on by itself. "what" null: it did not say. "until": epoch ms, at the latest. */
data class Watching(val what: String?, val until: Long? = null) {
    /** Once the time is over nobody here knows whether it still waits. */
    fun still(now: Long): Boolean = until == null || until > now
}

/**
 * What is still open on a finished task: "n" notes, "asks" those of them that ask the person something. It is only shown: the task is
 * done, so it is in no other number and tells nobody.
 */
data class LeftOpen(val n: Int, val asks: List<LeftAsk> = emptyList())

/** In the chat's words. Without "question": steps it was refused, which "detail" lists. */
data class LeftAsk(val question: String? = null, val detail: String? = null)

/** Held back until a time. */
@Serializable
data class Later(val at: String, val by: String = "person", val note: String? = null)

/** What the person is needed for (packages/core/src/phone.ts); one this version does not know is a decision. */
enum class WaitingKind { Decision, Approval, SignIn, Review, Failed }

/** The sort of right that is asked for. */
enum class Need { Command, Network, Folder, ComputerUse }

/** "approve": the app's own option, which the phone says in its own language. */
data class Choice(val label: String, val recommended: Boolean = false, val approve: Boolean = false)

data class Waiting(
    /** Names this question; an answer goes to it and to no other. */
    val id: String,
    val task: String,
    val kind: WaitingKind,
    val agent: String? = null,
    /** Epoch ms. */
    val since: Long,
    val question: String? = null,
    val detail: String? = null,
    /** What the manager wrote to the person about it. */
    val note: String? = null,
    /** In the chat's order: they are picked by their place. */
    val choices: List<Choice> = emptyList(),
    /** An answer in words is taken too. */
    val text: Boolean = false,
    /** Picking an option gives a chat a right: only with a key that asks for the person, which this phone has not yet. */
    val strong: Boolean = false,
    val need: Need? = null,
)

/** What is to be read before a question is answered. */
enum class Part { Need, Question, Detail, Note }

/** All of it that this one has, in the order it is read; the same wherever it is shown whole. A note that only says the question again is left out. */
fun Waiting.parts(): List<Part> = listOfNotNull(Part.Need.takeIf { need != null }, Part.Question, Part.Detail.takeIf { detail != null }, Part.Note.takeIf { note != null && !noteRepeats() })

/** Shorter words of a note are its own, also when the question has them too: "Merge." is what the manager advises. */
private const val LONG_ENOUGH = 24
private val SENTENCE_END = Regex("""(?<=[.!?…:])\s+|\n+""")

/** Whether every sentence of the note stands in the question or its detail already. One word that is not there, and it is shown. */
fun Waiting.noteRepeats(): Boolean {
    fun plain(s: String) = plainLine(s).lowercase().filter { it.isLetterOrDigit() || it.isWhitespace() }.split(' ').filter { it.isNotEmpty() }.joinToString(" ")
    fun sentences(s: String) = s.split(SENTENCE_END).map(::plain).filter { it.isNotEmpty() }
    val said = listOfNotNull(question, detail)
    val asked = said.flatMap(::sentences).toSet()
    val whole = said.map { " ${plain(it)} " }
    val note = sentences(note ?: return false).filter { it != plain(task) }
    return note.isNotEmpty() && note.all { n -> n in asked || (n.length >= LONG_ENOUGH && whole.any { " $n " in it }) }
}

/** The commands about a task that this version has buttons for. */
val TASK_ACTIONS = setOf("task.run", "task.reply", "task.handBack", "task.answer", "task.show", "task.later", "task.stop")

/** These go to the computer the task's chat is on; all others to the one that wrote the board. */
val CHAT_ACTIONS = setOf("task.answer", "task.reply", "task.show", "task.stop")

/** A longer answer is refused by the computer, not cut. */
const val MAX_ANSWER_CHARS = 4000
const val MAX_REPLY_CHARS = 20_000

private val json = Json { ignoreUnknownKeys = true }
private val taskId = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,79}")
private val waitingId = Regex("[A-Za-z0-9_-]{22,64}")

/** ISO 8601 with its offset → epoch ms; null when it is not that. */
fun epochMs(iso: String): Long? = runCatching { Instant.parse(iso).toEpochMilliseconds() }.getOrNull()

internal fun word(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content

/** What can be read of a list; an entry that cannot is left out. */
internal fun <T> readable(list: JsonElement?, read: (JsonElement) -> T?): List<T>? = (list as? JsonArray)?.mapNotNull { runCatching { read(it) }.getOrNull() }

/** The board; null when it is not one. */
fun readBoard(value: JsonElement): BoardDoc? {
    val o = value as? JsonObject ?: return null
    val tasks = readable(o["tasks"], ::readTask) ?: return null
    return BoardDoc(
        v = (o["v"] as? JsonPrimitive)?.intOrNull ?: return null,
        project = o["project"]?.let { runCatching { json.decodeFromJsonElement<BoardProject>(it) }.getOrNull() },
        chats = readable(o["chats"], ::readChat).orEmpty().distinctBy { it.id },
        // A computer that tells what waits leaves "can" out when there is nothing to do for a task.
        tasks = if (o["waiting"] == null) tasks else tasks.map { if (it.can == null) it.copy(can = emptySet()) else it },
        waiting = readable(o["waiting"], ::readWaiting),
        can = readable((o["project"] as? JsonObject)?.get("can"), ::word).orEmpty().toSet() intersect setOf(REFRESH),
    )
}

private fun readChat(e: JsonElement): BoardChat {
    val (id, name) = json.decodeFromJsonElement<BoardProject>(e)
    val o = e as JsonObject
    // A level that this version does not know is none it could show as the one before, so nothing is offered then.
    val access = word(o["access"])?.let { w -> Access.entries.find { it.wire == w } }
    val without = when (word(o["runs"])) { "manual" -> NoAccess.Manual; "custom" -> NoAccess.Custom; "elsewhere" -> NoAccess.Elsewhere; else -> null }
    val can = (o["can"] as? JsonArray)?.any { word(it) == "access.set" } == true
    return BoardChat(id, name, access, without, changes = can && access != null && without == null && taskId.matches(id))
}

private fun readTask(e: JsonElement): BoardTask? {
    val t = json.decodeFromJsonElement<BoardTask>(e)
    if (!taskId.matches(t.id) || (t.at != null && epochMs(t.at) == null) || (t.later != null && epochMs(t.later.at) == null)) return null
    // Read on its own: one that cannot be read does not take the task with it.
    val o = e as JsonObject
    return t.copy(can = t.can?.intersect(TASK_ACTIONS), reason = seen(t.reason), away = readable(o["away"], ::readAway).orEmpty(), withPerson = readWithPerson(o["withPerson"]), watching = readWatching(o["watching"]), leftOpen = if (t.status == "done") readLeftOpen(o["leftOpen"]) else null)
}

private fun readWithPerson(e: JsonElement?): WithPerson? {
    val o = e as? JsonObject ?: return null
    val since = word(o["since"])?.let(::epochMs) ?: return null
    // The computer writes 1970 when it does not know since when.
    return WithPerson(seen(word(o["agent"])) ?: return null, since.takeIf { it > 0 }, (o["kept"] as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true)
}

/** What the computer writes when the chat did not say what it waits for (watchOf in packages/server/src/cloud/board.ts). */
private const val UNSAID = "what it started"

private fun readWatching(e: JsonElement?): Watching? {
    val o = e as? JsonObject ?: return null
    val what = seen(word(o["what"])) ?: return null
    return Watching(what.takeIf { it != UNSAID }, word(o["until"])?.let(::epochMs))
}

private fun readLeftOpen(e: JsonElement?): LeftOpen? {
    val o = e as? JsonObject ?: return null
    val n = (o["n"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it > 0 } ?: return null
    return LeftOpen(n, readable(o["asks"]) { a -> (a as? JsonObject)?.let { LeftAsk(seen(word(it["question"])), seen(word(it["detail"]))) } }.orEmpty())
}

private fun readAway(e: JsonElement): AwayWait? {
    val o = e as? JsonObject ?: return null
    return AwayWait(word(o["why"])?.let { w -> AwayWhy.entries.find { it.wire == w } }, seen(word(o["name"])), word(o["until"])?.let(::epochMs))
}

@Serializable
private class WaitingWire(
    val id: String,
    val task: String,
    val kind: JsonElement? = null,
    val agent: String? = null,
    val since: String,
    val question: String? = null,
    val detail: String? = null,
    val note: String? = null,
    val choices: JsonElement? = null,
    val text: Boolean = false,
    val strong: Boolean = false,
    val need: JsonElement? = null,
)

@Serializable
private class ChoiceWire(val label: String, val recommended: Boolean = false, val act: JsonElement? = null)

/** What a chat wrote, without what nobody sees in it: the card, the notification and the page before the fingerprint show the same. */
private fun seen(text: String?): String? = text?.let(::seenText)?.ifEmpty { null }

private fun readWaiting(e: JsonElement): Waiting? {
    val w = json.decodeFromJsonElement<WaitingWire>(e)
    if (!waitingId.matches(w.id) || !taskId.matches(w.task)) return null
    return Waiting(
        id = w.id,
        task = w.task,
        kind = when (word(w.kind)) {
            "approval" -> WaitingKind.Approval
            "signIn" -> WaitingKind.SignIn
            "review" -> WaitingKind.Review
            "failed" -> WaitingKind.Failed
            else -> WaitingKind.Decision
        },
        agent = w.agent,
        since = epochMs(w.since) ?: return null,
        question = seen(w.question),
        detail = seen(w.detail),
        note = seen(w.note),
        // All of them or none: one left out would move the others up.
        choices = w.choices?.let { runCatching { json.decodeFromJsonElement<List<ChoiceWire>>(it) }.getOrNull() }
            ?.map { Choice(seenText(it.label), it.recommended, word(it.act) == "approve") }?.takeIf { all -> all.none { it.label.isEmpty() } }.orEmpty(),
        text = w.text,
        strong = w.strong,
        need = when (word(w.need)) {
            "command" -> Need.Command
            "network" -> Need.Network
            "folder" -> Need.Folder
            "computer-use" -> Need.ComputerUse
            else -> null
        },
    )
}

/** What the commands of the task screen take. */
object TaskArgs {
    fun of(task: String): JsonObject = buildJsonObject { put("task", task) }

    /** Either an option, by its place, or words. */
    fun answer(waiting: Waiting, choice: Int? = null, text: String? = null): JsonObject {
        require((choice == null) != (text == null)) { "either an option or words" }
        return buildJsonObject {
            put("task", waiting.task)
            put("id", waiting.id)
            if (choice != null) put("choice", choice) else put("text", text)
        }
    }

    fun reply(task: String, text: String): JsonObject = buildJsonObject { put("task", task); put("text", text) }

    fun access(chat: String, access: Access): JsonObject = buildJsonObject { put("chat", chat); put("access", access.wire) }

    /** Until a time (epoch ms); null lets it go. */
    fun later(task: String, at: Long?): JsonObject = buildJsonObject {
        put("task", task)
        put("at", if (at == null) JsonNull else JsonPrimitive(Instant.fromEpochMilliseconds(at).toString()))
    }
}
