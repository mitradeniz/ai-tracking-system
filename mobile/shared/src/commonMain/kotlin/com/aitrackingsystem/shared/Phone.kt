package com.aitrackingsystem.shared

import kotlinx.coroutines.flow.StateFlow

/** What the screens show and ask for. AppModel does it with a hub; the example of the debug build plays it. */
interface Phone {
    val state: StateFlow<UiState>

    fun register(url: String, name: String, computerCode: String)
    fun cancelPairing()
    fun retry()
    suspend fun leave(hereOnly: Boolean = false): Boolean
    fun select(project: String?)
    fun dismissNotice()

    /** Sends a command to the computer that manages the project; what it answers is shown. */
    fun send(project: String, action: String, args: Map<String, String> = emptyMap())

    /**
     * Writes to the manager, or changes a message it has not answered ("editing": its id). Images are the ones it
     * had, by their id, and new ones. True when the computer took it; UiState.writing says how far it is.
     * "answerFirst": the look going on is stopped and the manager answers this first.
     */
    suspend fun write(project: String, text: String, attached: List<Attached> = emptyList(), editing: String? = null, answerFirst: Boolean = false): Boolean

    /** Takes back a message the manager has not read yet. */
    suspend fun unsend(project: String, id: String): Boolean

    /** Stops what the manager is looking at now. */
    suspend fun stopLook(project: String): Boolean

    /** An image of the conversation, asked of the computer the first time; null when it did not come. */
    suspend fun image(project: String, id: String): ByteArray?

    /**
     * Answers what waits for the person, with one of its options (by its place) or in words. True when the
     * computer took it; until the next board says so the question is in UiState.answered.
     */
    suspend fun answer(project: String, waiting: Waiting, choice: Int? = null, text: String? = null): Boolean

    /** One of the other commands about a task (TASK_ACTIONS). True when the computer did it. */
    suspend fun act(project: String, task: String, action: String): Boolean

    /** Writes to the chat of a task. */
    suspend fun reply(project: String, task: String, text: String): Boolean

    /** Holds a task back until a time (epoch ms); null lets it go. */
    suspend fun later(project: String, task: String, at: Long?): Boolean

    /** Stops everything in these projects. One that did not stop is named, whatever the others answered. */
    suspend fun stopAll(projects: List<String>): Boolean
}

/** The names in UiState.busy of what is done with the manager's conversation. */
fun unsendKey(project: String, id: String) = "$project/unsend/$id"
fun stopKey(project: String) = "$project/stop"

/** The name in UiState.busy of a command on its way. */
fun busyKey(project: String, task: String, action: String) = "$project/$task/$action"
