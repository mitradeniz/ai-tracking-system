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
    fun stopLook(project: String, then: String = "leave")
    suspend fun write(project: String, text: String, attached: List<Attached> = emptyList(), editing: String? = null): Boolean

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

/** The name in UiState.busy of a command on its way. */
fun busyKey(project: String, task: String, action: String) = "$project/$task/$action"
