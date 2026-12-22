package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put

@Serializable
data class BoardTask(val id: String, val title: String = "", val status: String, val agent: String? = null, val reason: String? = null, val last: String? = null)

@Serializable
data class BoardProject(val id: String = "", val name: String = "")

@Serializable
data class BoardDoc(val v: Int = 1, val project: BoardProject? = null, val counts: Map<String, Int> = emptyMap(), val tasks: List<BoardTask> = emptyList())

@Serializable
data class ManagerRunDoc(
    val id: String,
    val state: String,
    val startedAt: String,
    val message: String? = null,
    val messages: List<PersonMessage> = emptyList(),
    val reply: String? = null,
    val summary: String? = null,
    val error: String? = null,
)

@Serializable
data class ManagerLiveDoc(val startedAt: String = "", val about: List<String> = emptyList(), val last: String? = null, val steps: Int = 0, val acting: Boolean = false)

@Serializable
data class LeftDoc(val task: String, val message: String = "")

@Serializable
data class ManagerDoc(
    val v: Int = 1,
    val enabled: Boolean = false,
    val running: Boolean = false,
    val live: ManagerLiveDoc? = null,
    /** Messages it has not read yet: they can still be changed or taken back. */
    val queued: List<PersonMessage> = emptyList(),
    val log: List<ManagerRunDoc> = emptyList(),
    /** What it left for the person. */
    val left: List<LeftDoc> = emptyList(),
)

data class ProjectView(
    val id: String,
    /** As the computer calls it; the hub only knows the id. */
    val name: String,
    val board: BoardDoc? = null,
    val manager: ManagerDoc? = null,
    /** The computer that wrote the board, by its signature: commands go to it. */
    val computer: String? = null,
    val computerName: String? = null,
    /** When the computer wrote the board (epoch ms): a hub that holds back news shows here. */
    val at: Long? = null,
)

data class UiState(
    val stage: Stage = Stage.Setup,
    val hubUrl: String = "",
    val name: String = "",
    /** Made from the phone's own key; the person types it on their computer to approve the phone. */
    val code: String = "",
    val projects: List<ProjectView> = emptyList(),
    val selected: String? = null,
    val message: String? = null,
    val connected: Boolean = false,
) {
    enum class Stage { Setup, Waiting, Ready }
}

/** What the screens show and do. All network work runs off the main thread. */
class AppModel(signer: DeviceSigner, crypto: DeviceCrypto, private val prefs: Prefs, private val transport: Transport = KtorTransport()) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val json = Json { ignoreUnknownKeys = true }
    private val envelopes = EnvelopeSigner(signer, crypto)
    private val sealer = Sealer(crypto, envelopes.kid)
    private val trust = PhoneTrust(prefs, sealer)
    /** Keys of the computers' content, given to this phone; asked for again when the app starts. */
    private val keys = mutableMapOf<String, ContentKey>()
    /** The newest seen of each document and writer: an older one put back in its place is not shown. */
    private val newest: MutableMap<String, Long> =
        prefs.get("newest")?.let { runCatching { json.decodeFromString<Map<String, Long>>(it) }.getOrNull() }.orEmpty().toMutableMap()
    private val lock = Mutex()
    private var hub: Hub? = null
    private var work: Job? = null
    /** Commands this phone sent and has no answer to yet, and the computer each went to. */
    private val sent = mutableMapOf<String, String>()
    /** The ones whose answer something here waits for, instead of it being shown. */
    private val asked = mutableMapOf<String, CompletableDeferred<CommandResult>>()
    /** Images of the conversation this phone has: the ones it sent, and the ones it asked for. */
    private val images = LinkedHashMap<String, ByteArray>()
    private val _state = MutableStateFlow(UiState(hubUrl = prefs.get("hub") ?: "", name = prefs.get("name") ?: "", code = envelopes.code))
    val state: StateFlow<UiState> = _state

    init {
        if (prefs.get("active") == "1" && _state.value.hubUrl.isNotBlank() && trust.list().isNotEmpty()) connect()
    }

    private fun hubIdOf(url: String) = url.substringAfter("://").substringBefore("/").substringBefore(":")

    private fun say(message: String) = _state.update { it.copy(message = message) }

    /**
     * Registers the phone on the hub and waits for a computer to approve it. "computerCode" is the
     * code on that computer's screen: with it the phone knows the computer, whatever the hub says.
     */
    fun register(url: String, name: String, computerCode: String, hubId: String = hubIdOf(url)) {
        val local = url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost") || url.startsWith("http://10.0.2.2")
        if (!url.startsWith("https://") && !local) return say("The hub's address must start with https://")
        val code = parseDeviceCode(computerCode) ?: return say("Type the code your computer shows under Settings, Cloud (16 characters).")
        if (code == envelopes.code) return say("That is this phone's own code. Type the one on your computer.")
        prefs.set("hub", url)
        prefs.set("hubId", hubId)
        prefs.set("name", name)
        _state.update { it.copy(hubUrl = url, name = name, message = null) }
        work?.cancel()
        work = scope.launch {
            try {
                val h = newHub()
                if (h.register(name).state != "active") {
                    _state.update { it.copy(stage = UiState.Stage.Waiting) }
                    // Until a computer approves it: then signing in works. A registration waits ten minutes.
                    while (runCatching { h.signIn() }.isFailure) {
                        // Slower than the hub's limit for one address, which the computer at home shares.
                        delay(5000)
                        runCatching { h.register(name) }
                    }
                }
                if (trust.addByCode(h.devices(), code, nowMillis()) == null) {
                    _state.update { it.copy(stage = UiState.Stage.Setup) }
                    say("No computer on the hub has that code. Check it on your computer's own screen; if it is the same there, do not use this hub.")
                    return@launch
                }
                prefs.set("active", "1")
                connect()
            } catch (e: Exception) {
                _state.update { it.copy(stage = UiState.Stage.Setup) }
                say(e.message ?: "could not register")
            }
        }
    }

    private fun newHub(): Hub {
        val url = prefs.get("hub") ?: ""
        return Hub(url, prefs.get("hubId") ?: hubIdOf(url), envelopes, sealer, transport).also { hub = it }
    }

    private fun connect() {
        val h = hub ?: newHub()
        _state.update { it.copy(stage = UiState.Stage.Ready) }
        scope.launch {
            var wait = 1000L
            while (true) {
                try {
                    refresh(h)
                    _state.update { it.copy(connected = true, message = null) }
                    h.stream { e -> onEvent(h, e) }
                    wait = 1000
                } catch (e: Exception) {
                    say(e.message ?: "connection lost")
                }
                _state.update { it.copy(connected = false) }
                delay(wait)
                wait = (wait * 2).coerceAtMost(60_000)
            }
        }
    }

    private suspend fun refresh(h: Hub) = lock.withLock {
        trust.sync(h.devices(), nowMillis())
        val projects = h.projects().map { p -> load(h, ProjectView(p.id, p.id)) }
        _state.update { it.copy(projects = projects) }
    }

    private suspend fun takeKeys(h: Hub, project: String) {
        for (g in h.grants(project)) {
            val k = sealer.openGrant(g, trust.jwkOf(g.kid), nowMillis()) ?: continue
            if (k.project == project) keys["${k.project}/${k.from}/${k.id}"] = k
        }
    }

    /** A document, opened: only what a trusted computer wrote for this place, and nothing older than seen before. */
    private suspend fun read(h: Hub, project: String, name: String): Content? {
        val body = h.doc(project, name).body ?: return null
        fun open() = sealer.openContent(body, project, "doc:$name", trust::jwkOf) { from, id -> keys["$project/$from/$id"] }
        val c = open() ?: run {
            takeKeys(h, project)
            open()
        } ?: return null
        val place = "$project/$name/${c.by}"
        if (c.seq < (newest[place] ?: 0)) return null
        if (newest.put(place, c.seq) != c.seq) prefs.set("newest", json.encodeToString(newest.toMap()))
        return c
    }

    private suspend fun load(h: Hub, view: ProjectView): ProjectView {
        val board = runCatching { read(h, view.id, "board") }.getOrNull()
        val manager = runCatching { read(h, view.id, "manager") }.getOrNull()
        val doc = board?.let { runCatching { json.decodeFromJsonElement<BoardDoc>(it.body) }.getOrNull() }
        return view.copy(
            name = doc?.project?.name?.ifBlank { null } ?: view.name,
            board = doc ?: view.board,
            manager = manager?.let { runCatching { json.decodeFromJsonElement<ManagerDoc>(it.body) }.getOrNull() } ?: view.manager,
            computer = board?.by ?: view.computer,
            computerName = board?.let { trust.get(it.by)?.name } ?: view.computerName,
            at = board?.at ?: view.at,
        )
    }

    private fun text(o: JsonObject, name: String): String? = (o[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private suspend fun onEvent(h: Hub, e: HubEvent) {
        val data = runCatching { json.parseToJsonElement(e.data) as? JsonObject }.getOrNull() ?: return
        when (e.name) {
            "device" -> refresh(h)
            "doc", "key" -> lock.withLock {
                val project = text(data, "project") ?: return
                val view = _state.value.projects.find { it.id == project } ?: ProjectView(project, project)
                val fresh = load(h, view)
                _state.update { s -> s.copy(projects = s.projects.filter { it.id != project } + fresh) }
            }
            "result" -> lock.withLock {
                // Only an answer to something this phone asked, signed by the computer it asked.
                val jti = text(data, "jti") ?: return
                val from = sent[jti]?.let { trust.get(it) } ?: return
                val record = runCatching { json.decodeFromJsonElement<Envelope>(data.getValue("record")) }.getOrNull()
                val r = sealer.openResult(record, from.jwk, jti, nowMillis()) ?: return
                sent.remove(jti)
                asked.remove(jti)?.let {
                    it.complete(r)
                    return
                }
                say(r.detail.ifBlank { if (r.ok) "done" else "it did not work" })
            }
        }
    }

    fun select(project: String?) = _state.update { it.copy(selected = project) }

    private fun managerOf(project: String): TrustedComputer? = _state.value.projects.find { it.id == project }?.computer?.let { trust.get(it) }

    /** Sends a command to the computer that manages the project; what it answers is shown. */
    fun send(project: String, action: String, args: Map<String, String> = emptyMap()) {
        val h = hub ?: return
        val to = managerOf(project) ?: return say("No computer publishes this project yet.")
        scope.launch {
            try {
                // Held until its id is known: the answer may come before this returns.
                lock.withLock { sent[h.command(to, project, action, JsonObject(args.mapValues { JsonPrimitive(it.value) }))] = to.kid }
            } catch (e: Exception) {
                say(e.message ?: "could not send")
            }
        }
    }

    /** Sends a command and waits for the answer; null when the computer does not answer in time. */
    private suspend fun ask(project: String, action: String, args: JsonObject, wait: Long = 90_000): CommandResult? {
        val h = hub ?: return null
        val to = managerOf(project) ?: throw HubException(409, "No computer publishes this project yet.")
        val answer = CompletableDeferred<CommandResult>()
        val jti = lock.withLock {
            h.command(to, project, action, args).also {
                sent[it] = to.kid
                asked[it] = answer
            }
        }
        return withTimeoutOrNull(wait) { answer.await() } ?: null.also { lock.withLock { asked.remove(jti) } }
    }

    /**
     * Writes to the manager, or changes a message it has not answered ("editing": its id). Images are
     * the ones it had, by their id, and new ones. True when the computer took it.
     */
    suspend fun write(project: String, text: String, attached: List<Attached> = emptyList(), editing: String? = null): Boolean {
        val h = hub ?: return false
        return try {
            val refs = attached.map { a ->
                when (a) {
                    is Attached.Kept -> buildJsonObject { put("id", a.id) }
                    is Attached.New -> h.putFile(project, a.bytes).let { r -> buildJsonObject { put("file", r.file); put("key", r.key) } }
                }
            }
            val r = ask(project, if (editing == null) "manager.message" else "manager.edit", buildJsonObject {
                if (editing != null) put("id", editing)
                put("text", text)
                put("images", JsonArray(refs))
            })
            if (r == null) say("The computer has not answered yet. It may be off.") else if (!r.ok) say(r.detail)
            r?.ok == true
        } catch (e: Exception) {
            say(e.message ?: "could not send")
            false
        }
    }

    /** Takes back a message the manager has not read yet. */
    fun unsend(project: String, id: String) = send(project, "manager.unsend", mapOf("id" to id))

    /** Stops what the manager is looking at now ("answer": and it answers the waiting message first). */
    fun stopLook(project: String, then: String = "leave") = send(project, "manager.stop", mapOf("then" to then))

    /** An image of the conversation: asked of the computer the first time, null when it is not there any more. */
    suspend fun image(project: String, id: String): ByteArray? {
        val place = "$project/$id"
        lock.withLock { images[place] }?.let { return it }
        val h = hub ?: return null
        return try {
            val r = ask(project, "manager.image", buildJsonObject { put("id", id) }) ?: return null
            if (!r.ok) return null
            h.takeFile(project, json.decodeFromString<FileRef>(r.detail))?.also { bytes ->
                lock.withLock {
                    images[place] = bytes
                    if (images.size > 30) images.remove(images.keys.first())
                }
            }
        } catch (e: Exception) {
            null
        }
    }

    fun dismissMessage() = _state.update { it.copy(message = null) }

    /** Ends its work (tests; the app keeps it as long as it runs). */
    fun close() = scope.cancel()
}
