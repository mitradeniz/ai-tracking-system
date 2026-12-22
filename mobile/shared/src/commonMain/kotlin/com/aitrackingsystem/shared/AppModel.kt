package com.aitrackingsystem.shared

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement

/** The phone's own small settings (hub address, its name). */
interface Prefs {
    fun get(key: String): String?
    fun set(key: String, value: String?)
}

@Serializable
data class BoardTask(val id: String, val title: String = "", val status: String, val agent: String? = null, val reason: String? = null, val last: String? = null)

@Serializable
data class BoardDoc(val v: Int = 1, val counts: Map<String, Int> = emptyMap(), val tasks: List<BoardTask> = emptyList())

@Serializable
data class ManagerRunDoc(val id: String, val state: String, val startedAt: String, val message: String? = null, val reply: String? = null, val summary: String? = null, val error: String? = null)

@Serializable
data class ManagerDoc(val v: Int = 1, val enabled: Boolean = false, val running: Boolean = false, val log: List<ManagerRunDoc> = emptyList())

data class ProjectView(
    val project: HubProject,
    val board: BoardDoc? = null,
    val manager: ManagerDoc? = null,
    /** The computer that publishes this project's board: commands go to it. */
    val computer: String? = null,
)

data class UiState(
    val stage: Stage = Stage.Setup,
    val hubUrl: String = "",
    val name: String = "",
    val kid: String = "",
    /** Made from the phone's own key; the person types it on their computer to approve the phone. */
    val code: String = "",
    val projects: List<ProjectView> = emptyList(),
    val selected: String? = null,
    val message: String? = null,
) {
    enum class Stage { Setup, Waiting, Ready }
}

/** What the screens show and do. All network work runs off the main thread. */
class AppModel(private val signer: DeviceSigner, private val prefs: Prefs) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val json = Json { ignoreUnknownKeys = true }
    private val envelopes = EnvelopeSigner(signer)
    private var hub: Hub? = null
    private val _state = MutableStateFlow(UiState(hubUrl = prefs.get("hub") ?: "", name = prefs.get("name") ?: "", kid = envelopes.kid, code = envelopes.code))
    val state: StateFlow<UiState> = _state

    init {
        if (prefs.get("active") == "1" && _state.value.hubUrl.isNotBlank()) connect()
    }

    private fun hubIdOf(url: String) = url.substringAfter("://").substringBefore("/").substringBefore(":")

    private fun say(message: String) = _state.update { it.copy(message = message) }

    /** Registers the phone on the hub, then waits for a computer to approve it. */
    fun register(url: String, name: String) {
        prefs.set("hub", url)
        prefs.set("name", name)
        _state.update { it.copy(hubUrl = url, name = name, message = null) }
        scope.launch {
            try {
                val h = Hub(url, hubIdOf(url), envelopes)
                hub = h
                val r = h.register(name)
                if (r.state == "active") activated() else {
                    _state.update { it.copy(stage = UiState.Stage.Waiting) }
                    // Until a computer approves it: then signing in works.
                    while (true) {
                        delay(3000)
                        if (runCatching { h.signIn() }.isSuccess) break
                    }
                    activated()
                }
            } catch (e: Exception) {
                say(e.message ?: "could not register")
            }
        }
    }

    private fun activated() {
        prefs.set("active", "1")
        connect()
    }

    private fun connect() {
        val url = _state.value.hubUrl
        val h = hub ?: Hub(url, hubIdOf(url), envelopes).also { hub = it }
        _state.update { it.copy(stage = UiState.Stage.Ready) }
        scope.launch {
            var wait = 1000L
            while (true) {
                try {
                    refresh(h)
                    h.stream(emptyList()) { e -> onEvent(h, e) }
                    wait = 1000
                } catch (e: Exception) {
                    say(e.message ?: "connection lost")
                }
                delay(wait)
                wait = (wait * 2).coerceAtMost(60_000)
            }
        }
    }

    private suspend fun refresh(h: Hub) {
        val projects = h.projects().map { p -> load(h, ProjectView(p)) }
        _state.update { it.copy(projects = projects, message = null) }
    }

    private suspend fun load(h: Hub, view: ProjectView): ProjectView {
        val board = runCatching { h.doc(view.project.id, "board") }.getOrNull()
        val manager = runCatching { h.doc(view.project.id, "manager") }.getOrNull()
        return view.copy(
            board = board?.body?.let { runCatching { json.decodeFromJsonElement<BoardDoc>(it) }.getOrNull() },
            manager = manager?.body?.let { runCatching { json.decodeFromJsonElement<ManagerDoc>(it) }.getOrNull() },
            computer = board?.by?.ifBlank { null },
        )
    }

    private suspend fun onEvent(h: Hub, e: HubEvent) {
        when (e.name) {
            "doc" -> {
                val data = json.parseToJsonElement(e.data) as? kotlinx.serialization.json.JsonObject ?: return
                val project = data["project"]?.toString()?.trim('"') ?: return
                val view = _state.value.projects.find { it.project.id == project } ?: return
                val fresh = load(h, view)
                _state.update { s -> s.copy(projects = s.projects.map { if (it.project.id == project) fresh else it }) }
            }
            "result" -> {
                val data = json.parseToJsonElement(e.data) as? kotlinx.serialization.json.JsonObject ?: return
                say(data["detail"]?.toString()?.trim('"') ?: "done")
            }
        }
    }

    fun select(project: String?) = _state.update { it.copy(selected = project) }

    /** Sends a command to the computer that runs the project. */
    fun send(project: String, action: String, args: Map<String, String> = emptyMap()) {
        val h = hub ?: return
        val to = _state.value.projects.find { it.project.id == project }?.computer
        if (to == null) {
            say("No computer publishes this project yet.")
            return
        }
        scope.launch {
            try {
                h.command(to, project, action, args)
            } catch (e: Exception) {
                say(e.message ?: "could not send")
            }
        }
    }

    fun dismissMessage() = _state.update { it.copy(message = null) }
}
