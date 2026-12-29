package com.aitrackingsystem.shared

import kotlinx.coroutines.flow.StateFlow

/** What the screens show and ask for. AppModel does it with a hub; the example of the debug build plays it. */
interface Phone {
    val state: StateFlow<UiState>

    /** The person's vault on this phone; null: this build has none. */
    val vault: VaultModel? get() = null

    fun register(url: String, name: String, computerCode: String)
    fun cancelPairing()
    fun retry()
    suspend fun leave(hereOnly: Boolean = false): Boolean
    fun select(project: String?)
    /** Takes a notice away; null: all of them. */
    fun dismissNotice(notice: Notice? = null)

    /**
     * Writes to the manager, or changes a message it has not answered ("editing": its id). Images are the ones it
     * had, by their id, and new ones. True when the computer took it; UiState.writing says how far it is.
     * "answerFirst": the look going on is stopped and the manager answers this first. "finger": signed with the key that asks for the
     * person, so that it counts like one written at the computer; without that nothing is sent, also not with the everyday key.
     */
    suspend fun write(project: String, text: String, attached: List<Attached> = emptyList(), editing: String? = null, answerFirst: Boolean = false, finger: Boolean = false): Boolean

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

    /**
     * Sets how much a chat may do from its next run on, signed by the person. Nothing is sent without that key, or when the
     * computer does not take it. True when the computer did it.
     */
    suspend fun setAccess(project: String, chat: String, access: Access): Boolean

    /**
     * Approves what a chat prepared, or declines it, signed by the person. Only what they were shown: when it is not the one
     * that waits any more, nothing is sent. True when the computer did it; until it says so the request is in UiState.answered.
     */
    suspend fun decide(project: String, request: ChatRequest, approve: Boolean): Boolean

    /** Has the computer collect again what the project is made of. True when it did; the new information comes by itself. */
    suspend fun refreshInfo(project: String): Boolean

    /**
     * Makes the key that asks for the person at each signature, and registers it under this name. A computer lets it in with
     * the code in UiState.strong. False: it was not made.
     */
    suspend fun setUpStrong(name: String): Boolean

    /** Takes that key out and deletes it. "hereOnly": without telling the hub. */
    suspend fun turnOffStrong(hereOnly: Boolean = false): Boolean

    /** The device that waits with this code; null: there is none (the notice says why). */
    suspend fun findDevice(code: String): Newcomer?

    /** Lets a device in, or takes one out: signed by the person. */
    suspend fun letIn(device: Newcomer): Boolean
    suspend fun takeOut(device: DeviceView): Boolean

    /** Keeps UiState.present up to date for as long as this runs: while the person looks at the devices. */
    suspend fun watchPresence()

    /** The same for UiState.doing, and for present with it: while the person looks at how the computers are doing. */
    suspend fun watchVitals()

    /** Deletes on the hub a project that no computer shares any more (UiState.left), for all devices: signed by the person. */
    suspend fun removeProject(project: String): Boolean

    /** Stops everything in these projects. One that did not stop is named, whatever the others answered. */
    suspend fun stopAll(projects: List<String>): Boolean
}

/** The names in UiState.busy of what is done with the manager's conversation. */
fun unsendKey(project: String, id: String) = "$project/unsend/$id"
fun stopKey(project: String) = "$project/stop"

/** The name in UiState.busy of what is done with the phone's strong key itself, or with it to devices. */
const val STRONG_KEY = "strong"

/** The name in UiState.busy of a change of a chat's access. */
fun accessKey(project: String, chat: String) = "$project/access/$chat"

/** The name in UiState.busy of a command on its way. */
fun busyKey(project: String, task: String, action: String) = "$project/$task/$action"
