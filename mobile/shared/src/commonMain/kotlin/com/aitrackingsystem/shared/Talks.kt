package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable

/** Something the person wrote to the manager. */
@Serializable
data class PersonMessage(
    val id: String,
    val text: String = "",
    val at: String = "",
    val images: List<String> = emptyList(),
    val edited: Boolean = false,
    /** The app wrote it for the person (a button): it cannot be changed. */
    val brief: Boolean = false,
)

/** An image in a message being written: one it already had, or a new one of the phone. */
sealed interface Attached {
    data class Kept(val id: String) : Attached
    class New(val bytes: ByteArray) : Attached
}

/** What the person wrote and what became of it. */
data class Talk(
    val key: String,
    val messages: List<PersonMessage>,
    /** The look that read it, unless it waits. */
    val run: ManagerRunDoc? = null,
    /** It has not been read yet. */
    val queued: Boolean = false,
    /** It waits because the look that read it did not end well. */
    val last: ManagerRunDoc? = null,
) {
    /** What can be done with the message where it is; after that it can only be written anew. */
    fun canEdit(live: ManagerLiveDoc?): Boolean = queued || (run?.state == "running" && live?.acting != true)
    val canUnsend: Boolean get() = queued
    val canStop: Boolean get() = run?.state == "running"
    val canResend: Boolean get() = !queued && (run?.state == "failed" || run?.state == "stopped")
}

/**
 * The conversation with the manager, oldest first: each message once, with the look that read it last,
 * then the messages that wait. The same as managerTalks in packages/ui/src/model.ts.
 */
fun talksOf(doc: ManagerDoc): List<Talk> {
    val later = doc.queued.mapTo(mutableSetOf()) { it.id }
    val talks = mutableListOf<Talk>()
    // Newest first, as the log is.
    for (run in doc.log) {
        if (run.message == null) continue
        val messages = run.messages.ifEmpty { listOf(PersonMessage(run.id, run.message, run.startedAt)) }
        val rest = messages.filter { it.id !in later }
        messages.forEach { later += it.id }
        if (rest.isNotEmpty()) talks += Talk(run.id, rest, run)
    }
    talks.reverse()
    for (m in doc.queued) talks += Talk(m.id, listOf(m), queued = true, last = doc.log.find { r -> r.state != "running" && r.messages.any { it.id == m.id } })
    return talks
}
