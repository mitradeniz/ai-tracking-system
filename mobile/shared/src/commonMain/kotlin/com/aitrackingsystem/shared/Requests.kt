package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put

/*
 * What the chats prepared on a computer and the person decides (docs/cloud/protocol.md, "What a chat prepared"): the same
 * rules as packages/core/src/phone-requests.ts, tested on the same examples (protocol/vectors/phone.json).
 */

/** Which documents these are; the rest of the name is made from the computer's id. */
const val REQUESTS = "req-"

/** The document of a computer. */
fun requestsName(kid: String): String = REQUESTS + Sha256.digest(kid.encodeToByteArray()).copyOf(16).joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

/** What a chat can prepare: opening a project of the hub, its code folder, cowork, automatic dispatch, taking it off the list. */
enum class RequestAction(val wire: String) { Open("open"), Folder("folder"), Cowork("cowork"), Dispatch("dispatch"), Remove("remove") }

/** The chat that prepared it, its project, and the computer it is on when that is not the one where it waits. */
@Serializable
data class RequestBy(val chat: String, val name: String, val project: String, val computer: String? = null)

/** What a task of the plan would get. */
@Serializable
data class PlanChange(val id: String, val allowedPaths: List<String>? = null, val dependsOn: List<String>? = null, val mainOnly: Boolean? = null)

/** A request with all that this version shows of it, in the names it has on the way: this is what goes back with the person's word. */
@Serializable
data class ShownRequest(
    val id: String,
    val at: String,
    val action: String,
    val by: RequestBy,
    /** The project as the computer calls it; for one that is not open there "hub", its id. */
    val project: String? = null,
    val hub: String? = null,
    val folder: String? = null,
    val auto: String? = null,
    val changes: List<PlanChange>? = null,
    /** The chat's own words. They are not what is approved. */
    val why: String? = null,
    /** Something of it was cut or hidden. */
    val cut: Boolean? = null,
)

/** Why this phone does not offer to decide it. */
enum class Undecided { /** Not all of it can be seen here. */ Cut, /** The computer does not take that from a phone. */ Computer }

data class ChatRequest(
    /** The computer it waits on, by its signature: the person's word goes there. */
    val from: String,
    val computer: String,
    val action: RequestAction,
    /** Epoch ms. */
    val since: Long,
    val shown: ShownRequest,
    /** Null: it can be decided here. */
    val not: Undecided? = null,
) {
    val id: String get() = shown.id
}

private val json = Json { ignoreUnknownKeys = true }
private val requestId = Regex("[0-9a-f]{16}")

/** What a request of this sort has: with less there is nothing to show, and with more something would not be shown. */
private fun ShownRequest.fits(action: RequestAction): Boolean {
    val has = listOf(project != null, hub != null, folder != null, auto != null, changes != null)
    return when (action) {
        RequestAction.Open -> has == listOf(false, true, true, false, false) && isProjectId(hub!!)
        RequestAction.Folder -> has == listOf(true, false, true, false, false)
        RequestAction.Cowork -> has.dropLast(1) == listOf(true, false, false, false)
        RequestAction.Dispatch -> has == listOf(true, false, false, true, false) && (auto == "on" || auto == "off")
        RequestAction.Remove -> has == listOf(true, false, false, false, false)
    }
}

/** All its texts, but the chat's reason: that is shown without what nobody sees in it, as nothing hangs on it. */
private val ShownRequest.texts: List<String>
    get() = listOfNotNull(by.chat, by.name, by.project, by.computer, project, folder) + changes.orEmpty().flatMap { c -> listOf(c.id) + c.allowedPaths.orEmpty() + c.dependsOn.orEmpty() }

/** What waits in the document of a computer. One that cannot be read, or is of a sort this version does not know, is left out. */
fun readRequests(value: JsonElement, from: String, computer: String): List<ChatRequest> = readable((value as? JsonObject)?.get("requests")) { e ->
    val shown = json.decodeFromJsonElement<ShownRequest>(e)
    val action = RequestAction.entries.find { it.wire == shown.action }
    val since = epochMs(shown.at)
    if (action == null || since == null || !requestId.matches(shown.id)) return@readable null
    val o = e as JsonObject
    val not = when {
        // Something in it is not known here, or cannot be seen: what is approved has to be what was shown.
        shown.cut == true || !shown.fits(action) || JsonObject(o - "can") != shown.wire() || shown.texts.any { it.isEmpty() || seenText(it) != it } -> Undecided.Cut
        (o["can"] as? JsonArray)?.any { word(it) == DECIDE } != true -> Undecided.Computer
        else -> null
    }
    ChatRequest(from, computer, action, since, shown, not)
}.orEmpty().distinctBy { it.id }

const val DECIDE = "request.decide"

private fun ShownRequest.wire(): JsonObject = json.encodeToJsonElement(ShownRequest.serializer(), this) as JsonObject

/** What "request.decide" takes: the person's word, and what it is about, as it was shown. */
fun decideArgs(request: ChatRequest, approve: Boolean): JsonObject = buildJsonObject {
    put("approve", approve)
    put("shown", request.shown.wire())
}

/** The project it is about, as it is named where the person decides: with its id when it is not open on that computer. */
fun UiState.about(view: ProjectView, r: ChatRequest): String {
    val hub = r.shown.hub ?: return r.shown.project ?: view.name.ifEmpty { view.id }
    val name = projects.find { it.id == hub }?.name?.let(::seenText)?.replace(Regex("\\s+"), " ").orEmpty()
    return if (name.isEmpty() || name == hub) hub else "$name · $hub"
}

/** The chat as it is named there: two may have the same name. */
fun RequestBy.called(): String = if (name == chat) chat else "$name · $chat"
