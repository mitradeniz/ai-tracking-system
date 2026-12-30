package com.aitrackingsystem.shared

import kotlin.concurrent.Volatile
import kotlin.time.Duration
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import kotlin.time.TimeSource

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
    /** As the computer calls it, or its id once a board of it was opened; empty before that: an id is only the hub's word then. */
    val name: String = "",
    val board: BoardDoc? = null,
    val manager: ManagerDoc? = null,
    /** The computer that wrote the board, by its signature: commands go to it. */
    val computer: String? = null,
    val computerName: String? = null,
    /** When the computer wrote the board (epoch ms): a hub that holds back news shows here. */
    val at: Long? = null,
    /** A computer manages it now, as the hub says; null when that is not known yet. */
    val on: Boolean? = null,
    /** What the project is made of; null: nothing came yet, and whether there is something is not known. */
    val info: InfoDoc? = null,
    /** The computer that collected it, by its signature: not always the one that manages the project now. */
    val infoFrom: String? = null,
    /** What chats prepared for the person, of every computer that has the project open, oldest first. */
    val requests: List<ChatRequest> = emptyList(),
    /** The computers whose own word on that was read since the app started: only then it is known that something waits no more. */
    val requestsRead: Set<String> = emptySet(),
)

/** A hub on this computer, or on the one the emulator runs on: the only ones that need no https. By the whole name, as "localhost.example.com" is somebody else's. */
private val LOCAL = Regex("http://(localhost|127\\.0\\.0\\.1|10\\.0\\.2\\.2)(:[0-9]{1,5})?(/.*)?")

internal fun isLocal(url: String) = LOCAL.matches(url)

/** How often the hub is asked who is connected while the person looks at it, and how long its answer holds (ms). */
private const val PRESENCE_CHECK = 30_000L
internal const val PRESENCE_HOLDS = 90_000L

/** The way to the hub. */
enum class Link { Connecting, Live, Lost, /** The hub does not know this phone (any more). */ Refused }

/** Why the eye is closed: nothing new comes, and nothing that is written goes. */
enum class Away { Hub, Computer, Refused, /** The hub does not let the phone in, because its clock is wrong. */ Clock }

/** This phone's clock against the hub's. More than a minute apart, neither takes what the other signs. */
enum class Clock { Right, Ahead, Behind }

/** A computer this phone believes, the code that its screen shows, and its id. */
data class ComputerView(val name: String, val code: String, val kid: String = "")

/** A message on its way: its new images go to the hub first ("sent" of "images"), then the computer is asked to take it. "confirming": the person is asked first, and nothing is on its way yet. */
data class Writing(val sent: Int, val images: Int, val asked: Boolean = false, val confirming: Boolean = false)

data class UiState(
    val stage: Stage = Stage.Setup,
    val hubUrl: String = "",
    val name: String = "",
    /** Made from the phone's own key; the person types it on their computer to approve the phone. */
    val code: String = "",
    val projects: List<ProjectView> = emptyList(),
    val selected: String? = null,
    /** What the app has to say, the newest last: one for each thing it is about. */
    val notices: List<Notice> = emptyList(),
    val link: Link = Link.Connecting,
    /** By the hub's last answer; without a connection nothing is known, and nothing said. */
    val clock: Clock = Clock.Right,
    /** When the computer was last known to be on (epoch ms). */
    val seen: Long? = null,
    val computers: List<ComputerView> = emptyList(),
    /** Commands on their way (busyKey, or the id of what is answered): not sent twice. */
    val busy: Set<String> = emptySet(),
    /** What the person answered and the computer took, by its id, until a board comes without it. */
    val answered: Set<String> = emptySet(),
    /** Messages to the manager on their way, by project. */
    val writing: Map<String, Writing> = emptyMap(),
    /** The key for what is risky; null: this app has none on this phone's system. */
    val strong: StrongView? = null,
    /** The devices the hub lets in now, this phone's own too. */
    val devices: List<DeviceView> = emptyList(),
    /** Which of them are connected, by their ids, and when the hub said so (epoch ms): see present. */
    val presence: Map<String, Presence> = emptyMap(),
    val presenceAt: Long? = null,
    /** What each computer said last of itself, by its id, and why the hub's last answer brought nothing (null: it did): see doing. */
    val told: Map<String, SaidVitals> = emptyMap(),
    val untold: Unsaid? = Unsaid.Asking,
) {
    enum class Stage { Setup, Waiting, Ready }

    /** The newest of them. */
    val notice: Notice? get() = notices.lastOrNull()

    val away: Away?
        get() = when {
            link == Link.Lost -> if (clock == Clock.Right) Away.Hub else Away.Clock
            link == Link.Refused -> Away.Refused
            link == Link.Live && projects.isNotEmpty() && projects.all { it.on == false } -> Away.Computer
            else -> null
        }

    /**
     * No computer that is let in shares this project, as far as this phone sees: none manages it, and none wrote its board. The hub
     * looks at it itself before it deletes one.
     */
    fun left(project: ProjectView): Boolean = link == Link.Live && project.on == false && devices.none { it.kid == project.computer && it.computer }

    /**
     * Whether a device is connected now, or when it was seen last. Null: the hub does not say. Who was connected when the hub was
     * asked last is called so only for a short time, and not without a connection: after that it was seen then.
     */
    fun present(kid: String, now: Long): Presence? {
        val said = presence[kid] ?: return null
        val asked = presenceAt ?: return null
        return if (!said.on || link == Link.Live && now - asked < PRESENCE_HOLDS) said else Presence(false, asked)
    }

    /**
     * How a computer is doing. It is so now only while the hub calls it connected and it has said it a short time ago; else it was
     * so then, and is shown with its time.
     */
    fun doing(kid: String, now: Long): Doing {
        val on = present(kid, now)?.on
        val said = told[kid]
        if (said != null) return Doing(said, on == true && link == Link.Live && now - said.at < VITALS_OLD, null)
        return Doing(null, false, if (link != Link.Live) (if (link == Link.Connecting) Unsaid.Asking else Unsaid.NoHub) else untold ?: if (on == false) Unsaid.Off else Unsaid.Silent)
    }

    /** What is written now for this project goes to its computer. */
    fun reaches(project: String): Boolean = link == Link.Live && projects.find { it.id == project }?.on != false
}

/**
 * What the screens show and do. All network work runs off the main thread. "cache" keeps the last board for
 * when there is no connection, closed as it came from the hub: only this phone's own key opens it. "patience": how
 * long a computer has to answer (ms). "opening": how long the hub has for the first word of its stream (ms).
 * "silence": how long it may then say nothing at all (ms). "kept": how long after a command was signed its answer is still
 * heard (ms): it holds for a minute, and what comes five minutes after that is about nothing the person still has
 * in mind. "awake" keeps the phone from sleeping while it works.
 * "person": the key that asks for the person; only what a computer takes from no other key is signed with it.
 * "dispatcher": where its work runs, and by whose time it waits; "clock": by which it asks again for what could not be read.
 * A test has both of its own. "vaultKeys", "vaultFiles": the vault's own keys and its closed copy; without them there is no vault.
 */
class AppModel(signer: DeviceSigner, crypto: DeviceCrypto, private val prefs: Prefs, private val transport: Transport = KtorTransport(), private val cache: Prefs? = null, private val patience: Long = 90_000, private val opening: Long = 20_000, private val silence: Long = 60_000, private val kept: Long = 6 * 60_000, person: PersonKey? = null, private val dispatcher: CoroutineDispatcher = Dispatchers.Default, clock: TimeSource.WithComparableMarks = TimeSource.Monotonic, vaultKeys: VaultKeys? = null, vaultFiles: VaultFiles? = null, awake: Awake = Awake {}) : Phone {
    private val awake = WakeBudget(awake)
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val json = Json { ignoreUnknownKeys = true }
    private val envelopes = EnvelopeSigner(signer, crypto)
    private val sealer = Sealer(crypto, envelopes.kid)
    private val trust = PhoneTrust(prefs, sealer)
    private val strong = person?.let { Strong(it, crypto, prefs, patience, ::hubOf) }
    /** Keys of the computers' content, given to this phone; asked for again when the app starts. */
    private val keys = mutableMapOf<String, ContentKey>()
    /** The newest seen of each document and writer: an older one put back in its place is not shown. */
    private val newest: MutableMap<String, Long> =
        prefs.get("newest")?.let { runCatching { json.decodeFromString<Map<String, Long>>(it) }.getOrNull() }.orEmpty().toMutableMap()
    private val lock = Mutex()
    /** Boards the hub could not give when they were asked for; used under the lock. */
    private val unread = Unread(clock)
    private val unreadMore = Channel<Unit>(Channel.CONFLATED)
    private var hub: Hub? = null
    private var work: Job? = null
    private var connection: Job? = null
    /** Do not wait any longer before the next try. */
    private val again = Channel<Unit>(Channel.CONFLATED)
    private val foreground = MutableStateFlow(true)
    private var hiddenAt = 0L
    /** When the hub was last heard. */
    @Volatile private var heard = 0L

    /** The network the phone is on (null: none), and how often what goes over it was given up. */
    private data class Net(val id: String?, val n: Int = 0)
    private class NetworkChanged : Exception()
    private class SilentHub : Exception()
    private val net = MutableStateFlow(Net(""))
    /** A command of this phone, and the id of the computer it is for. */
    private class Sent(val to: String, val what: Earlier)
    /** The commands without an answer, by their ids, from before they leave the phone; used under the lock. */
    private val sent = mutableMapOf<String, Sent>()
    /** The last one, as long as the person has asked for nothing after it: only then a late answer is told. */
    @Volatile private var latest: String? = null
    /** The ones whose answer something here waits for, instead of it being shown. */
    private val asked = mutableMapOf<String, CompletableDeferred<CommandResult>>()
    /** Images of the conversation this phone has: the ones it sent, and the ones it asked for. */
    private val images = LinkedHashMap<String, ByteArray>()
    private val loading = mutableMapOf<String, Deferred<ByteArray?>>()
    private val _state = MutableStateFlow(UiState(hubUrl = prefs.get("hub") ?: "", name = prefs.get("name") ?: "", code = envelopes.code, seen = prefs.get("seen")?.toLongOrNull(), computers = computers(), strong = strong?.view?.value))
    override val state: StateFlow<UiState> = _state

    /** Works with the hub only while the stream is there: with a hub that does not answer nobody has to wait for anything of the vault. */
    override val vault: VaultModel? = if (strong == null || vaultKeys == null || vaultFiles == null) null
    else VaultModel(crypto, envelopes.jwk, strong, vaultKeys, vaultFiles, { hub?.takeIf { _state.value.link == Link.Live } }, { prefs.get("hub") ?: "" }, dispatcher)

    init {
        strong?.let { s ->
            scope.launch {
                s.view.collect {
                    _state.update { it.withKey() }
                    vault?.look()
                }
            }
        }
        if (prefs.get("active") == "1" && _state.value.hubUrl.isNotBlank() && trust.list().isNotEmpty()) connect()
        // The app was closed while it waited for the approval: it waits on.
        else if (_state.value.hubUrl.isNotBlank()) prefs.get(WAITS_FOR)?.let { code ->
            _state.update { it.copy(stage = UiState.Stage.Waiting) }
            pair(_state.value.name, code, resumed = true)
        }
    }

    /**
     * With the strong key as it is now. The collector above follows a little later, on a busy phone too late: whoever did
     * something with the key puts it in before saying so. Read anew each time, so none can put back an older one.
     */
    private fun UiState.withKey() = copy(strong = this@AppModel.strong?.view?.value)

    private fun hubIdOf(url: String) = url.substringAfter("://").substringBefore("/").substringBefore(":")

    private fun computers() = trust.list().map { ComputerView(it.name, deviceCode(it.jwk), it.kid) }

    private fun say(notice: Notice, of: Earlier? = null) = _state.update { it.copy(notices = it.notices.with(notice.copy(of = of))) }

    private fun say(say: Say, of: Earlier? = null) = say(Notice(say), of)

    /** What to tell of something that went wrong. */
    private fun failed(e: Exception): Say = when (e) {
        is NoticeException -> e.say
        is HubException -> sayOf(e)
        else -> Say.Unreachable.also { unheard() }
    }

    /** What the person asks for, as the notices about it name it. */
    private fun asks(action: String, project: String, task: String? = null) =
        Earlier(action, _state.value.projects.find { it.id == project }?.name.orEmpty(), task, nowMillis())

    /** What is signed with a wrong clock it refuses too. */
    private fun sayOf(e: HubException) = if (e.status in 400..401 && _state.value.clock != Clock.Right) Say.ClockWrong else if (e.status == 429 || e.status >= 500) Say.HubLater else Say.HubRefused

    /** The hub has said when it is (Hub.clock): the person is told when this phone's clock is too far from it, and until it is not. */
    private fun clock(off: Long) {
        val clock = if (off > Protocol.CLOCK_SKEW_MS) Clock.Ahead else if (off < -Protocol.CLOCK_SKEW_MS) Clock.Behind else Clock.Right
        val was = _state.getAndUpdate { if (it.clock == clock) it else it.copy(clock = clock, notices = it.notices.filter { n -> clock != Clock.Right || n.say != Say.ClockWrong }) }
        // What the phone did not believe meanwhile, because it seemed to come from the future, is read again.
        if (was.clock != Clock.Right && clock == Clock.Right && was.link == Link.Live) net.update { it.copy(n = it.n + 1) }
    }

    /** The hub cannot be reached: nobody says any more whether the clock is wrong. */
    private fun unheard() = _state.update { if (it.clock == Clock.Right) it else it.copy(clock = Clock.Right) }

    /** The app is on the screen (again), or not: it connects at once, and asks whether the computer is on only then. */
    fun foreground(on: Boolean) {
        val was = foreground.getAndUpdate { on }
        if (!on && was) hiddenAt = nowMillis()
        // The phone may have slept, and its connection ended without a word: not trusted after the hub's own pause.
        if (on && !was && nowMillis() - maxOf(hiddenAt, heard) > HUB_PAUSE) anew()
        if (on) {
            strong?.look()
            vault?.look()
            retry()
        } else vault?.lock()
    }

    /** Gives up what goes over the present connections, and connects again. */
    private fun anew() {
        transport.renew()
        net.update { it.copy(n = it.n + 1) }
    }

    /**
     * To be called now and then while the app is in the background, by a clock that wakes the phone: while it
     * sleeps the waits here stand still, so a connection that ended without a word would go unnoticed.
     */
    fun tick() {
        awake.stay(CONNECTING, alarm = true)
        if (_state.value.link != Link.Live) return retry()
        scope.launch {
            // What came while the phone slept is read first.
            delay(TICK_READS)
            if (_state.value.link == Link.Live && nowMillis() - heard > silence) anew() else awake.stay(AFTER)
        }
    }

    /**
     * The phone's network, as the system tells it: any name for it, null for none. Without this the app would
     * find out only when the hub has been silent for a minute, and what is sent meanwhile would be lost.
     */
    fun network(id: String?) {
        if (net.value.id == id) return
        if (id != null) transport.renew()
        net.update { Net(id, it.n + 1) }
    }

    /** Tries to connect now instead of after the wait. */
    override fun retry() {
        again.trySend(Unit)
    }

    /**
     * Registers the phone on the hub and waits for a computer to approve it. "computerCode" is the
     * code on that computer's screen: with it the phone knows the computer, whatever the hub says.
     */
    override fun register(url: String, name: String, computerCode: String) = register(url, name, computerCode, hubIdOf(url))

    fun register(url: String, name: String, computerCode: String, hubId: String) {
        if (!url.startsWith("https://") && !isLocal(url)) return say(Say.HttpsOnly)
        val code = parseDeviceCode(computerCode) ?: return say(Say.NotACode)
        if (code == envelopes.code) return say(Say.OwnCode)
        prefs.set("hub", url)
        prefs.set("hubId", hubId)
        prefs.set("name", name)
        prefs.set(WAITS_FOR, code)
        _state.update { it.copy(hubUrl = url, name = name, notices = emptyList()) }
        pair(name, code, resumed = false)
    }

    /** "code": the computer's. "resumed": registered before the app was closed; there may be no network yet. */
    private fun pair(name: String, code: String, resumed: Boolean) {
        val before = work
        before?.cancel()
        work = scope.launch {
            // Two at once would write in one list of trusted devices.
            before?.join()
            try {
                val h = newHub()
                if (resumed) approved(h, name, anew = true)
                else if (inTurn { h.register(name) }.state != "active") {
                    pairing { it.copy(stage = UiState.Stage.Waiting, notices = emptyList()) }
                    approved(h, name)
                }
                val listed = inTurn { h.devices() }
                currentCoroutineContext().ensureActive()
                if (trust.addByCode(listed, code, nowMillis()) == null) throw NoticeException(Say.UnknownComputer)
                pairing { it.copy(notices = emptyList(), computers = computers()) }
                prefs.set("active", "1")
                prefs.set(WAITS_FOR, null)
                connect()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The hub says 403 to a key that was revoked, and to nothing else here.
                val why = if (e is HubException && e.status == 403) Say.Revoked
                // No hub says 404 to these: something else is at that address.
                else if (e is HubException && e.status == 404) Say.Unreachable else failed(e)
                pairing { it.copy(stage = UiState.Stage.Setup, notices = it.notices.with(Notice(why))) }
                prefs.set(WAITS_FOR, null)
            }
        }
    }

    /** Changes the screen for a pairing, and ends it here when the person has stopped it: what was on its way then changes nothing any more. */
    private suspend fun pairing(change: (UiState) -> UiState) {
        val job = currentCoroutineContext().job
        _state.update { if (job.isActive) change(it) else it }
        job.ensureActive()
    }

    /** The hub takes only so many requests a minute from one address, and the computer at home shares it: this one waits. */
    private suspend fun <T> inTurn(ask: suspend () -> T): T {
        while (true) {
            try {
                return ask()
            } catch (e: HubException) {
                if (e.status != 429) throw e
                pairing { it.copy(notices = it.notices.with(Notice(Say.HubBusy))) }
                delay(POLL)
            }
        }
    }

    /** Waits until a computer approves the phone: then signing in works. A registration waits ten minutes: it is renewed each minute. "anew": it may be over already, so it is renewed first. */
    private suspend fun approved(h: Hub, name: String, anew: Boolean = false) {
        var round = if (anew) RENEWED - 1 else 0
        while (true) {
            try {
                return h.signIn()
            } catch (e: HubException) {
                // Not yet; but the hub answers.
                pairing { it.copy(notices = it.notices.filter { n -> n.say != Say.Unreachable }) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val why = Notice(failed(e))
                pairing { it.copy(notices = it.notices.with(why)) }
            }
            // Slower than the hub's limit for one address, which the computer at home shares.
            delay(POLL)
            if (++round % RENEWED != 0) continue
            try {
                h.register(name)
                pairing { it.copy(notices = emptyList()) }
            } catch (e: HubException) {
                if (e.status == 403) throw e
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val why = Notice(failed(e))
                pairing { it.copy(notices = it.notices.with(why)) }
            }
        }
    }

    /** Back to typing the codes, instead of waiting for the approval. */
    override fun cancelPairing() {
        work?.cancel()
        prefs.set(WAITS_FOR, null)
        _state.update { it.copy(stage = UiState.Stage.Setup, notices = emptyList()) }
    }

    private fun newHub(): Hub = hubOf(envelopes, sealer).also { hub = it }

    private fun hubOf(signer: HubSigner, sealer: Sealer): Hub {
        val url = prefs.get("hub") ?: ""
        return Hub(url, prefs.get("hubId") ?: hubIdOf(url), signer, sealer, transport, ::clock)
    }

    private fun connect() {
        val h = hub ?: newHub()
        _state.update { it.copy(stage = UiState.Stage.Ready, link = Link.Connecting) }
        connection?.cancel()
        connection = scope.launch {
            openCached()
            launch { watchComputers(h) }
            launch { waitForStrong(h) }
            var wait = FIRST_WAIT
            while (true) {
                val on = net.value
                if (on.id == null) {
                    unheard()
                    _state.update { it.copy(link = if (it.link == Link.Refused) it.link else Link.Lost) }
                    net.first { it.id != null }
                    wait = FIRST_WAIT
                    continue
                }
                try {
                    awake.stay(CONNECTING)
                    whileOn(on) {
                        follow(h)
                        wait = FIRST_WAIT
                        delay(500)
                    }
                    continue
                } catch (e: NetworkChanged) {
                    wait = FIRST_WAIT
                    continue
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (e !is HubException) unheard()
                    // With a wrong clock nobody can sign in.
                    val refused = e is HubException && (e.status == 403 || e.status == 401 && _state.value.clock == Clock.Right)
                    _state.update { it.copy(link = if (refused) Link.Refused else Link.Lost) }
                }
                if (wait <= SHORT_WAIT) awake.stay(wait + AFTER) else awake.stay(AFTER)
                withTimeoutOrNull(wait) { again.receive() }
                wait = (wait * 2).coerceAtMost(if (foreground.value) LONGEST_WAIT else LONGEST_HIDDEN)
            }
        }
    }

    /**
     * The hub's stream, from its first word to its end. The stream first, the device list after it: a device
     * taken out while the phone connects is in one of them. The other way round it was in neither, and believed
     * until the list was read again. Without the list the phone is not live: this throws, and it is tried again.
     * So it is when the list cannot be had later, as a device is let in or taken out: the stream ends with it.
     */
    private suspend fun follow(h: Hub) {
        var live = false
        var problem: Exception? = null
        // All is read anew at the stream's first word.
        lock.withLock { unread.clear() }
        try {
            coroutineScope {
                val reading = launch { readAgain(h) }
                val silent = launch {
                    delay(opening)
                    throw SilentHub()
                }
                h.stream { e ->
                    heard = nowMillis()
                    if (e.name == PING) return@stream
                    awake.stay(CONNECTING)
                    if (e.name == "hello") {
                        silent.cancel()
                        try {
                            refresh(h)
                            seen(h)
                        } catch (x: Exception) {
                            // Kept: on its way out the stream makes another one of it.
                            problem = x
                            throw x
                        }
                        live = true
                        _state.update { it.copy(link = Link.Live) }
                    }
                    onEvent(h, e)
                    // The vault reads by itself, and the person may have to be told of what it finds.
                    awake.stay(if (e.name == "vault" || e.name == "command" || e.name == "hello" && vault?.view?.value?.phones?.isNotEmpty() == true) VAULT_READS else AFTER)
                }
                silent.cancel()
                reading.cancel()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!live) throw problem ?: e
            // Whether the hub is gone, the next try says.
        }
        if (!live) throw SilentHub()
    }

    /** As long as the stream is there: what could not be read is asked for again, without a word of the hub about it. */
    private suspend fun readAgain(h: Hub) {
        while (true) {
            val (place, wait) = lock.withLock { unread.next() } ?: run {
                unreadMore.receive()
                null
            } ?: continue
            if (wait > Duration.ZERO) {
                // As between two tries to connect: for a long one the phone may sleep.
                awake.stay(if (wait.inWholeMilliseconds <= SHORT_WAIT) wait.inWholeMilliseconds + AFTER else AFTER)
                // Another one may be due before it.
                withTimeoutOrNull(wait) { unreadMore.receive() }
                continue
            }
            awake.stay(CONNECTING)
            // Unless it was read meanwhile, because the hub told of a change.
            lock.withLock { if (unread.next()?.let { it.first == place && it.second == Duration.ZERO } == true) show(h, place.project, listOf(place.name)) }
            awake.stay(AFTER)
        }
    }

    /** Reads a project's documents and shows them; under the lock. */
    private suspend fun show(h: Hub, project: String, names: List<String> = ALL) {
        val known = _state.value.projects.any { it.id == project }
        if (!known && (!isProjectId(project) || _state.value.projects.size >= MAX_PROJECTS)) return
        if (!known) _state.update { it.copy(projects = it.projects + ProjectView(project)) }
        val fresh = load(Live(h), _state.value.projects.first { it.id == project }, if (known) names else ALL)
        // Whether its computer is on may have changed meanwhile, outside the lock.
        _state.update { s -> s.copy(projects = s.projects.map { if (it.id == project) fresh.copy(on = it.on) else it }).settled() }
    }

    /** Does it, and gives it up when the network is another one. */
    private suspend fun whileOn(on: Net, work: suspend () -> Unit) = coroutineScope {
        val watch = launch {
            net.first { it != on }
            throw NetworkChanged()
        }
        work()
        watch.cancel()
    }

    /** What was answered while there was no stream: the hub keeps it for a while. */
    private suspend fun missedResults(h: Hub) {
        for (jti in lock.withLock { waiting() }) {
            val r = try {
                h.result(jti)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The hub may not have it yet, or not any more.
                null
            }
            if (r != null) onEvent(h, HubEvent("result", r.toString()))
        }
    }

    private suspend fun watchComputers(h: Hub) {
        while (true) {
            delay(COMPUTER_CHECK)
            foreground.first { it }
            if (_state.value.link == Link.Live) seen(h)
        }
    }

    /** Asks the hub which projects a computer manages now. It holds that for 30 seconds at a time. */
    private suspend fun seen(h: Hub) {
        for (p in _state.value.projects) {
            val on = try {
                h.lead(p.id) != null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                continue
            }
            computerIs(p.id, on)
        }
    }

    private fun computerIs(project: String, on: Boolean) {
        val now = nowMillis()
        if (on) prefs.set("seen", now.toString())
        _state.update { s -> s.copy(projects = s.projects.map { if (it.id == project) it.copy(on = on) else it }, seen = if (on) now else s.seen) }
    }

    private suspend fun refresh(h: Hub) = lock.withLock {
        val listed = fewer(h.devices(), (trust.all().map { it.kid } + envelopes.kid + listOfNotNull(strong?.kid)).toSet())
        trust.sync(listed, nowMillis())
        devices(listed)
        val from = Live(h)
        val ids = h.projects()
        // Asked for again, one that is gone would be shown as a project without a name.
        unread.only(ids.toSet())
        val projects = ids.map { id -> load(from, _state.value.projects.find { it.id == id } ?: ProjectView(id)) }
        cache?.let { c ->
            for (gone in cachedProjects() - ids.toSet()) for (k in kept(gone)) c.set(k, null)
            c.set("projects", json.encodeToString(ids))
        }
        // Whether a computer is on may have changed meanwhile, outside the lock.
        _state.update { s -> s.copy(projects = projects.map { p -> p.copy(on = s.projects.find { it.id == p.id }?.on) }, computers = computers()).settled() }
    }

    private fun devices(listed: List<HubDevice>) {
        if (strong?.seen(listed, trust::tookOut) == true) say(Say.KeyTakenOut)
        val known = trust.all().associateBy { it.kid }
        val shown = listed.filter { it.state == "active" }.mapNotNull { d ->
            runCatching {
                val kid = deviceId(d.jwk)
                val code = deviceCode(d.jwk)
                val t = known[kid]
                when {
                    kid == envelopes.kid -> DeviceView(kid, plainName(_state.value.name), code, computer = false, strong = false, own = true)
                    kid == strong?.kid -> DeviceView(kid, plainName(strong?.name.orEmpty()), code, computer = false, strong = true, own = true)
                    t != null -> DeviceView(kid, t.name, code, t.computer, strong = t.changesDevices && !t.computer)
                    else -> DeviceView(kid, "", code, computer = false, strong = false, known = false, vault = d.kind == "vault")
                }
            }.getOrNull()
        }
        // Who goes with whom, when the key that asks for the person takes one out: that key signs it.
        val by = strong?.kid.orEmpty()
        val brought = Brought(listed.mapNotNull { d -> runCatching { deviceId(d.jwk) to d.approvedBy }.getOrNull() }.toMap())
        val all = shown.map { d ->
            val out = brought.goesWith(d.kid, by) + d.kid
            val along = shown.filter { it.kid in out && it.kid != d.kid }
            d.copy(along = along, stranded = along.any { it.own } && shown.none { it.kid !in out && it.kid != by && (it.computer || it.strong) })
        }
        _state.update { it.copy(devices = all).withKey() }
    }

    override suspend fun watchPresence() = whileLookedAt { presence(it) }

    override suspend fun watchVitals() = whileLookedAt {
        presence(it)
        vitals(it)
    }

    /** Asks the hub at once and then every half a minute, as long as the app is in front and connected. */
    private suspend fun whileLookedAt(ask: suspend (Hub) -> Unit) = withContext(dispatcher) {
        combine(foreground, _state.map { it.link == Link.Live }) { here, live -> here && live }.distinctUntilChanged().collectLatest { on ->
            while (on) {
                hub?.let { ask(it) }
                delay(PRESENCE_CHECK)
            }
        }
    }

    private suspend fun presence(h: Hub) {
        try {
            val all = h.presence()
            _state.update { s -> s.copy(presence = all.filterKeys { k -> s.devices.any { it.kid == k } }, presenceAt = nowMillis()) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Nobody is called connected by a list that could not be read again.
            _state.update { s -> s.copy(presence = s.presence.mapValues { (_, p) -> if (p.on) Presence(false, s.presenceAt) else p }) }
        }
    }

    private suspend fun vitals(h: Hub) {
        val records = try {
            h.statuses()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return _state.update { it.copy(untold = Unsaid.Later) }
        }
        val now = nowMillis()
        val said = records.orEmpty().take(MAX_DEVICES).mapNotNull { r -> trust.get(r.kid)?.let { from -> sealer.openStatus(r, from, now) }?.let { r.kid to it } }.sortedBy { it.second.at }
        // The hub may hold one back or bring an old one: it never takes the place of a newer one.
        _state.update { s -> s.copy(told = s.told + said.filter { (kid, t) -> t.at > (s.told[kid]?.at ?: Long.MIN_VALUE) }, untold = if (records == null) Unsaid.HubOld else null) }
    }

    /** While a computer has not let the second key in: it stays registered, and the hub's list is looked at now and then. */
    private suspend fun waitForStrong(h: Hub) {
        val s = strong ?: return
        while (true) {
            s.view.first { it.stage == StrongView.Stage.Waiting }
            foreground.first { it }
            try {
                s.register()
                refresh(h)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Again in a while. The hub's stream tells of the approval too.
            }
            withTimeoutOrNull(STRONG_WAIT) { s.view.first { it.stage != StrongView.Stage.Waiting } }
        }
    }

    /** The names in the cache of what is kept of a project. */
    private fun kept(project: String) = DOCS.map { "doc/$project/$it" } + "grants/$project"

    private fun cachedProjects(): List<String> = cache?.get("projects")?.let { runCatching { json.decodeFromString<List<String>>(it) }.getOrNull() }.orEmpty()

    /** The last board, until there is a newer one. */
    private suspend fun openCached() = lock.withLock {
        val known = _state.value.projects.map { it.id }.toSet()
        val projects = (cachedProjects() - known).map { load(Cached(), ProjectView(it), DOCS) }
        if (projects.isNotEmpty()) _state.update { it.copy(projects = it.projects + projects) }
    }

    /** Where closed content and the keys to it come from. */
    private interface Source {
        suspend fun doc(project: String, name: String): JsonElement?
        suspend fun grants(project: String): List<Envelope>

        /** These gave a key: they may be kept. The others are only what the hub says, and would fill the phone. */
        fun gave(project: String, grants: List<Envelope>) {}

        /** The document opened: it may be kept. */
        fun opened(project: String, name: String, body: JsonElement) {}

        /** How asking for it ended; null: well, also when there is nothing, or nothing this phone can open yet. */
        fun asked(project: String, name: String, problem: Exception?) {}

        /** It said that nobody has written this document yet. */
        fun lacks(project: String, name: String): Boolean = false
    }

    private inner class Live(private val h: Hub) : Source {
        /** Of what nobody wrote yet the hub says so with an empty one. */
        override suspend fun doc(project: String, name: String) = h.doc(project, name).body.also { if (it == null) missing += "$project/$name" else missing -= "$project/$name" }
        override suspend fun grants(project: String) = h.grants(project)
        override fun gave(project: String, grants: List<Envelope>) {
            cache?.set("grants/$project", json.encodeToString(grants))
        }
        override fun opened(project: String, name: String, body: JsonElement) {
            // What waited when the app was used last may be decided by now: it is shown only as it is.
            if (name in DOCS) cache?.set("doc/$project/$name", body.toString())
        }
        override fun asked(project: String, name: String, problem: Exception?) {
            val place = Unread.Place(project, name)
            if (problem == null || !passes(problem)) return unread.settled(place)
            unread.failed(place)
            unreadMore.trySend(Unit)
        }
        private val missing = mutableSetOf<String>()
        override fun lacks(project: String, name: String) = "$project/$name" in missing
    }

    private inner class Cached : Source {
        override suspend fun doc(project: String, name: String) = cache?.get("doc/$project/$name")?.let { json.parseToJsonElement(it) }
        override suspend fun grants(project: String): List<Envelope> = cache?.get("grants/$project")?.let { json.decodeFromString<List<Envelope>>(it) }.orEmpty()
    }

    private suspend fun takeKeys(from: Source, project: String) {
        val good = from.grants(project).distinct().filter { g ->
            val k = sealer.openGrant(g, trust.jwkOf(g.kid), nowMillis())?.takeIf { it.project == project } ?: return@filter false
            keys["${k.project}/${k.from}/${k.id}"] = k
            true
        }
        if (good.isNotEmpty()) from.gave(project, good)
    }

    /** A document, opened: only what a computer this phone believes wrote for this place, and nothing older than seen before. */
    private suspend fun read(source: Source, project: String, name: String): Content? {
        val body = source.doc(project, name) ?: return null
        fun open() = sealer.openContent(body, project, "doc:$name", trust::jwkOf) { from, id -> keys["$project/$from/$id"] }
        val c = open() ?: run {
            takeKeys(source, project)
            open()
        } ?: return null
        val place = "$project/$name/${c.by}"
        if (c.seq < (newest[place] ?: 0)) return null
        if (newest.put(place, c.seq) != c.seq) prefs.set("newest", json.encodeToString(newest.toMap()))
        source.opened(project, name, body)
        return c
    }

    /**
     * Whether asking again may help: the hub was busy, had a problem of its own, or was not reached. A document it does
     * not have, and the key to one, come with a word on the stream; asking for them again would bring nothing.
     */
    private fun passes(e: Exception) = if (e is HubException) e.status == 429 || e.status >= 500 else e !is IllegalArgumentException && e !is NoSuchElementException

    /** null: not there, not readable, or not from a computer this phone believes. One that fails stops no other. */
    private suspend fun tryRead(from: Source, project: String, name: String): Content? =
        try {
            read(from, project, name).also { from.asked(project, name, null) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            from.asked(project, name, e)
            null
        }

    private suspend fun load(from: Source, view: ProjectView, names: List<String> = ALL): ProjectView {
        val board = if ("board" in names) tryRead(from, view.id, "board") else null
        val manager = if ("manager" in names) tryRead(from, view.id, "manager") else null
        val info = if ("info" in names) tryRead(from, view.id, "info") else null
        val doc = board?.let { readBoard(it.body) }
        val computers = trust.list()
        var requests = view.requests.filter { r -> computers.any { it.kid == r.from } }
        val heard = view.requestsRead.toMutableSet()
        for (c in computers) {
            val name = requestsName(c.kid)
            if (REQUESTS !in names && name !in names) continue
            // Each speaks for itself only.
            val said = tryRead(from, view.id, name)?.takeIf { it.by == c.kid } ?: continue
            requests = requests.filter { it.from != c.kid } + readRequests(said.body, c.kid, c.name)
            heard += c.kid
        }
        return view.copy(
            // What a computer closed for this project says the id too.
            name = if (doc == null) view.name else doc.project?.name?.ifBlank { null } ?: view.id,
            board = doc ?: view.board,
            manager = manager?.let { runCatching { json.decodeFromJsonElement<ManagerDoc>(it.body) }.getOrNull() } ?: view.manager,
            // The hub has none: nobody collected it. One that was here already does not go by the hub's word.
            info = info?.let { readInfo(it.body) } ?: view.info ?: if (from.lacks(view.id, "info")) InfoDoc() else null,
            infoFrom = if (info == null) view.infoFrom else trust.get(info.by)?.name,
            computer = board?.by ?: view.computer,
            computerName = board?.let { trust.get(it.by)?.name } ?: view.computerName,
            at = board?.at ?: view.at,
            requests = requests.sortedBy { it.since },
            requestsRead = heard,
        )
    }

    /** Without the answers that the boards show as done. */
    private fun UiState.settled(): UiState =
        if (answered.isEmpty()) this else copy(answered = answered intersect projects.flatMap { p -> p.board?.waiting.orEmpty().map { it.id } + p.requests.map { it.id } }.toSet())

    private fun text(o: JsonObject, name: String): String? = (o[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private suspend fun onEvent(h: Hub, e: HubEvent) {
        val data = runCatching { json.parseToJsonElement(e.data) as? JsonObject }.getOrNull() ?: return
        when (e.name) {
            // Also when a project was removed: the hub's list says which are there.
            "device", "project" -> refresh(h)
            // The information changes only when somebody asks for it: not read again with each new board.
            "doc", "key" -> lock.withLock {
                val name = text(data, "name").takeIf { e.name == "doc" }
                show(h, text(data, "project") ?: return, if (e.name == "key") ALL else if (name in DOCS - "info") DOCS - "info" else if (name?.startsWith(REQUESTS) == true) listOf(name) else DOCS)
            }
            // Something new in the vault, or somebody opened it with the recovery kit.
            "vault" -> vault?.look()
            // Only the vault's service sends a phone commands: whether it was that one, the vault finds out.
            "command" -> runCatching { json.decodeFromJsonElement<Envelope>(data.getValue("envelope")) }.getOrNull()?.let { vault?.heard(it) }
            // The first word of each stream.
            "hello" -> vault?.look().also { if (lock.withLock { waiting().isNotEmpty() }) scope.launch { missedResults(h) } }
            "lease" -> if (text(data, "name") == "lead") computerIs(text(data, "project") ?: return, !text(data, "holder").isNullOrEmpty())
            "result" -> lock.withLock {
                // Only an answer to something this phone asked, signed by the computer it asked.
                val jti = text(data, "jti") ?: return
                if (jti !in waiting()) return
                val command = sent.getValue(jti)
                val from = trust.get(command.to) ?: return
                val record = runCatching { json.decodeFromJsonElement<Envelope>(data.getValue("record")) }.getOrNull()
                val r = sealer.openResult(record, from.jwk, jti, nowMillis()) ?: return
                sent.remove(jti)
                asked.remove(jti)?.let {
                    it.complete(r)
                    return
                }
                // Late. It is told while the person has asked for nothing else, or in place of the notice that nothing is known of it.
                _state.update { s ->
                    if (jti != latest && s.notices.none { it.of == command.what }) s
                    else s.copy(notices = s.notices.with((if (r.ok) Notice(doneSay(command.what.action)) else refusal(r, command.what.action)).copy(of = command.what, late = true)))
                }
            }
        }
    }

    /** The commands whose answer still counts; the others are forgotten. Under the lock. */
    private fun waiting(): List<String> {
        val now = nowMillis()
        // Also when the clock was set back meanwhile.
        sent.entries.removeAll { now - it.value.what.at !in -Protocol.CLOCK_SKEW_MS..kept }
        return sent.keys.toList()
    }

    /** The person asks for something: they have read what stands there, and nothing late is said now of what they asked before. */
    private fun begin() {
        latest = null
        dismissNotice()
    }

    override fun select(project: String?) = _state.update { it.copy(selected = project) }

    private fun managerOf(project: String): TrustedDevice? = _state.value.projects.find { it.id == project }?.computer?.let { trust.get(it) }

    /**
     * Sends a command and waits for the answer; null when it is not known whether it was done: the computer does not answer in time,
     * also when something went wrong on the way after the command was signed. "what": what the person asked for with it; null: they did
     * not, so nothing is told of an answer that comes late.
     */
    private suspend fun ask(project: String, action: String, args: JsonObject, what: Earlier?, wait: Long = patience, other: TrustedDevice? = null): CommandResult? {
        val h = hub ?: return null
        val to = other ?: managerOf(project) ?: throw NoticeException(Say.NoComputer)
        val answer = CompletableDeferred<CommandResult>()
        val named = what ?: asks(action, project)
        var jti: String? = null
        var most = wait
        try {
            try {
                h.command(to, project, action, args) { id ->
                    lock.withLock {
                        waiting()
                        sent[id] = Sent(to.kid, named)
                        asked[id] = answer
                    }
                    jti = id
                    if (what != null) latest = id
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (jti == null) throw e
                if (saysNotTaken(e) && !h.tookIt(e, jti)) throw NoticeException(Say.NotTaken)
                most = minOf(wait, UNSURE_MS)
            }
            return withTimeoutOrNull(most) { answer.await() }
        } finally {
            withContext(NonCancellable) {
                lock.withLock {
                    asked.remove(jti)
                    if (what == null) sent.remove(jti)
                }
            }
        }
    }

    override suspend fun write(project: String, text: String, attached: List<Attached>, editing: String?, answerFirst: Boolean, finger: Boolean): Boolean {
        // The computer would cut it.
        if (text.length > MAX_ANSWER_CHARS) return false.also { say(Say.TooLong) }
        if (attached.size > MAX_IMAGES) return false.also { say(Say.TooManyImages) }
        val new = attached.count { it is Attached.New }
        if (project in _state.getAndUpdate { if (project in it.writing) it else it.copy(writing = it.writing + (project to Writing(0, new, confirming = finger))) }.writing) return false
        begin()
        val what = asks(messageAction(editing), project)
        // It goes on when the screen is left or turned.
        return scope.async {
            try {
                val h = hub?.takeIf { _state.value.reaches(project) } ?: throw NoticeException(Say.NotSent)
                // All of them before the first is sent. Whatever made them, nothing goes with them that was written about them.
                val clean = attached.map { a -> if (a is Attached.New) onlyThePicture(a.bytes) ?: throw NoticeException(Say.NotAnImage) else null }
                if (clean.any { it != null && it.size > Protocol.MAX_FILE_BYTES }) throw NoticeException(Say.ImageTooLarge)
                val r = if (finger) confirmed(h, project, seenText(text), attached, clean, editing) else {
                    val refs = attached.zip(clean).map { (a, bytes) -> imageOf(a, bytes) { b -> h.putFile(project, b).also { wrote(project) { it.copy(sent = it.sent + 1) } } } }
                    wrote(project) { it.copy(asked = true) }
                    ask(project, what.action, messageArgs(text, refs, editing), what)
                }
                if (r == null) say(Say.MessageUnknown, what) else if (!r.ok) say(refusal(r), what)
                // It may have ended meanwhile: then the message is read next anyway.
                if (r?.ok == true && answerFirst) runCatching { ask(project, "manager.stop", buildJsonObject { put("then", "answer") }, null, wait = 20_000) }
                r?.ok == true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(failed(e), what)
                false
            } finally {
                _state.update { it.copy(writing = it.writing - project) }
            }
        }.await()
    }

    /** An image of a message as the computer is told of it: one it has, or where the new one is. */
    private inline fun imageOf(a: Attached, bytes: ByteArray?, put: (ByteArray) -> FileRef): JsonObject =
        if (a is Attached.Kept) buildJsonObject { put("id", a.id) } else put(bytes!!).let { r -> buildJsonObject { put("file", r.file); put("key", r.key) } }

    private fun messageAction(editing: String?) = if (editing == null) "manager.message" else "manager.edit"

    private fun messageArgs(text: String, images: List<JsonObject>, editing: String?) = buildJsonObject {
        if (editing != null) put("id", editing)
        put("text", text)
        put("images", JsonArray(images))
    }

    /** The message with the key that asks for the person. They are asked before anything leaves the phone, the images too. */
    private suspend fun confirmed(h: Hub, project: String, text: String, attached: List<Attached>, clean: List<ByteArray?>, editing: String?): CommandResult? {
        val s = strong?.takeIf { it.view.value.on } ?: throw NoticeException(Say.NoFingerKey)
        val to = managerOf(project) ?: throw NoticeException(Say.NoComputer)
        val view = _state.value.projects.find { it.id == project } ?: throw NoticeException(Say.NoComputer)
        val files = mutableListOf<Pair<FileRef, ClosedFile>>()
        val refs = attached.zip(clean).map { (a, bytes) -> imageOf(a, bytes) { b -> h.closeFile(project, b).also { files += it }.first } }
        val upload = suspend {
            wrote(project) { it.copy(confirming = false) }
            for ((ref, closed) in files) {
                h.putFile(project, ref, closed)
                wrote(project) { it.copy(sent = it.sent + 1) }
            }
            wrote(project) { it.copy(asked = true) }
        }
        return s.ask(to, project, messageAction(editing), messageArgs(text, refs, editing), Confirm.Message(view.name, text, attached.size, change = editing != null), files.isNotEmpty(), upload)
    }

    private fun wrote(project: String, change: (Writing) -> Writing) =
        _state.update { s -> s.writing[project]?.let { s.copy(writing = s.writing + (project to change(it))) } ?: s }

    override suspend fun answer(project: String, waiting: Waiting, choice: Int?, text: String?): Boolean {
        if (text != null && text.length > MAX_ANSWER_CHARS) return false.also { say(Say.TooLong) }
        val args = TaskArgs.answer(waiting, choice, text)
        val done = { _state.update { it.copy(answered = it.answered + waiting.id).settled() } }
        val option = choice?.let { waiting.choices.getOrNull(it) }
        // Only an option gives the right. With the everyday key the computer refuses it, whatever this phone thinks.
        val s = strong?.takeIf { waiting.strong && option != null && it.view.value.on } ?: return command(project, waiting.task, "task.answer", args, waiting.id) { done() }
        return once(project, waiting.id, asks("task.answer", project, waiting.task), { done() }) {
            val to = chatOf(project, waiting.task) ?: managerOf(project) ?: throw NoticeException(Say.NoComputer)
            val view = _state.value.projects.find { it.id == project } ?: throw NoticeException(Say.NoComputer)
            s.ask(to, project, "task.answer", args, view.confirm(waiting, option!!))
        }
    }

    override suspend fun act(project: String, task: String, action: String) = act(project, task, action, TaskArgs.of(task), if (action == "task.show") Say.Shown else Say.Done)

    override suspend fun reply(project: String, task: String, text: String): Boolean {
        if (text.length > MAX_REPLY_CHARS) return false.also { say(Say.TooLong) }
        return act(project, task, "task.reply", TaskArgs.reply(task, text), Say.Sent)
    }

    override suspend fun later(project: String, task: String, at: Long?) = act(project, task, "task.later", TaskArgs.later(task, at))

    override suspend fun setAccess(project: String, chat: String, access: Access): Boolean {
        val name = _state.value.projects.find { it.id == project }?.board?.chats?.find { it.id == chat }?.called() ?: chat
        return once(project, accessKey(project, chat), asks("access.set", project, name), { say(Say.AccessSet, it) }) {
            val s = strong?.takeIf { it.view.value.on } ?: throw NoticeException(Say.NoFingerKey)
            val view = _state.value.projects.find { it.id == project } ?: throw NoticeException(Say.NoComputer)
            // As the board has it now, not as the screen had it: what the person signs names both.
            val now = view.board?.chats?.find { it.id == chat } ?: throw NoticeException(Say.ChatGone)
            val from = now.access?.takeIf { now.changes } ?: throw NoticeException(Say.Refused)
            // To the computer whose board says so: each has settings of its own for its chats.
            val r = s.ask(managerOf(project) ?: throw NoticeException(Say.NoComputer), project, "access.set", TaskArgs.access(chat, access), view.confirm(now, from, access))
            if (r != null && !r.ok && codeOf(r) == "gone") throw NoticeException(Say.ChatGone)
            r
        }
    }

    override suspend fun decide(project: String, request: ChatRequest, approve: Boolean): Boolean {
        val state = _state.value
        val name = state.projects.find { it.id == project }?.let { state.about(it, request) }
        val what = asks(if (approve) APPROVE else DECLINE, project).let { it.copy(project = name ?: it.project) }
        // The computer it waits on may be another one than the one that manages the project.
        val done = { of: Earlier ->
            _state.update { it.copy(answered = it.answered + request.id).settled() }
            say(doneSay(of.action), of)
        }
        return once(project, request.id, what, done, { _state.value.link == Link.Live }) {
            val s = strong?.takeIf { it.view.value.on } ?: throw NoticeException(Say.NoFingerKey)
            // As it waits there now: what the person signs is what they saw.
            val view = _state.value.projects.find { it.id == project }?.takeIf { request in it.requests } ?: throw NoticeException(Say.RequestGone)
            if (request.not != null) throw NoticeException(Say.Refused)
            s.ask(trust.get(request.from) ?: throw NoticeException(Say.NoComputer), project, DECIDE, decideArgs(request, approve), Confirm.Request(_state.value.about(view, request), request, approve))
        }
    }

    private suspend fun act(project: String, task: String, action: String, args: JsonObject, then: Say = Say.Done) =
        command(project, task, action, args, busyKey(project, task, action)) { say(then, it) }

    override suspend fun stopAll(projects: List<String>): Boolean = scope.async {
        begin()
        val names = _state.value.projects.filter { it.name.isNotEmpty() }.associate { it.id to it.name }
        val what = asks("stop.all", projects.singleOrNull().orEmpty())
        val failed = projects.map { id ->
            async {
                try {
                    if (!_state.value.reaches(id)) throw NoticeException(Say.NotSent)
                    val r = ask(id, "stop.all", JsonObject(emptyMap()), what.copy(project = names[id].orEmpty()))
                    if (r == null) Notice(Say.NoAnswer, names[id]) else if (r.ok) null else refusal(r).let { it.copy(detail = listOfNotNull(names[id], it.detail).joinToString(": ")) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Notice(failed(e), names[id])
                }
            }
        }.awaitAll().filterNotNull()
        // One notice for all of them: a "done" must not cover the one that goes on.
        if (failed.isEmpty()) say(Say.Done, what) else say(Notice(failed[0].say, failed.mapNotNull { it.detail }.joinToString("\n").ifBlank { null }), what)
        failed.isEmpty()
    }.await()

    private suspend fun command(project: String, task: String, action: String, args: JsonObject, key: String, done: (Earlier) -> Unit) = once(project, key, asks(action, project, task), done) {
        ask(project, action, args, it, other = if (action in CHAT_ACTIONS) chatOf(project, task) else null)
    }

    /** The computer a task's chat is on, when the board names one: only one this phone believes itself. */
    private fun chatOf(project: String, task: String): TrustedDevice? =
        _state.value.projects.find { it.id == project }?.board?.tasks?.find { it.id == task }?.computer?.let { trust.get(it) ?: throw NoticeException(Say.OtherComputer) }

    /** Something done with the strong key itself, or to devices: one at a time. */
    private suspend fun <T> withStrong(what: Earlier, work: suspend (Strong, Hub) -> T): T? {
        val s = strong ?: return null
        if (STRONG_KEY in _state.getAndUpdate { it.copy(busy = it.busy + STRONG_KEY) }.busy) return null
        begin()
        return scope.async {
            try {
                val h = hub?.takeIf { _state.value.link == Link.Live } ?: throw NoticeException(Say.NotSent)
                work(s, h)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(failed(e), what)
                null
            } finally {
                _state.update { it.copy(busy = it.busy - STRONG_KEY).withKey() }
            }
        }.await()
    }

    override suspend fun setUpStrong(name: String): Boolean = withStrong(asks("key.make", "")) { s, _ ->
        s.setUp(name)
        s.view.value.stage == StrongView.Stage.Waiting
    } == true

    override suspend fun turnOffStrong(hereOnly: Boolean): Boolean {
        if (hereOnly) {
            strong?.forget()
            _state.update { it.withKey() }
            return true
        }
        return withStrong(asks("key.off", "")) { s, h ->
            val along = goWithStrong()
            // They go here at once, as with takeOut: whatever the hub's list says afterwards.
            s.turnOff(along) { own ->
                lock.withLock { trust.takeOut(own, nowMillis()) }
                _state.update { it.copy(devices = it.devices.filter { d -> d.kid != own && along.none { a -> a.kid == d.kid } }, computers = computers()) }
            }
            refreshQuietly(h)
            true
        } == true
    }

    /** The devices this phone's fingerprint key let in. */
    private fun goWithStrong() = _state.value.devices.find { it.own && it.strong }?.along.orEmpty()

    override suspend fun findDevice(code: String): Newcomer? = withStrong(asks("device.find", "")) { _, h ->
        val typed = parseDeviceCode(code) ?: throw NoticeException(Say.NotACode)
        val d = h.devices().firstOrNull { it.state == "pending" && runCatching { deviceCode(it.jwk) }.getOrNull() == typed } ?: throw NoticeException(Say.NoSuchDevice)
        // A vault's service is no phone, and the pages here would call it one: a computer lets it in, until they say what it is.
        if (d.kind == "vault") throw NoticeException(Say.NoSuchDevice)
        // As a computer does it: a device whose encryption key is not its own word is not let in.
        if (sealer.encKeyOf(d.enc, d.jwk, nowMillis()) == null) throw NoticeException(Say.NoSuchDevice)
        Newcomer(deviceId(d.jwk), hubName(d.name), d.kind, d.strong, d.jwk, typed)
    }

    override suspend fun letIn(device: Newcomer): Boolean = change(Say.DeviceIn, asks("device.in", "").copy(project = device.name)) { it.letIn(device) }

    // Named as this phone knows it now, not as the screen had it.
    override suspend fun takeOut(device: DeviceView): Boolean =
        change(Say.DeviceOut, asks("device.out", "").copy(project = device.name)) {
            val out = it.takeOut(_state.value.devices.find { d -> d.kid == device.kid } ?: throw NoticeException(Say.NoSuchDevice))
            lock.withLock { trust.takeOut(device.kid, nowMillis()) }
            // The list is read again after this, but not by a phone that went too: the hub gives it nothing more.
            _state.update { s -> s.copy(devices = s.devices.filter { d -> d.kid !in out }, computers = computers()) }
        }

    override suspend fun removeProject(project: String): Boolean {
        val what = asks("project.out", project)
        return withStrong(what) { s, h ->
            if (!s.view.value.on) throw NoticeException(Say.NoFingerKey)
            _state.value.projects.find { it.id == project }?.let { view ->
                try {
                    s.removeProject(project, view.confirmRemoval())
                } catch (e: NoticeException) {
                    throw e
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // The answer may have been lost, not the request: the hub's list says so.
                    refreshQuietly(h)
                    if (_state.value.projects.any { it.id == project }) throw e
                }
            }
            _state.update { st -> st.copy(projects = st.projects.filter { it.id != project }).settled() }
            refreshQuietly(h)
            say(Say.ProjectOut, what)
            true
        } == true
    }

    private suspend fun change(done: Say, what: Earlier, work: suspend (Strong) -> Unit): Boolean = withStrong(what) { s, h ->
        try {
            work(s)
        } catch (e: NoticeException) {
            // It may count all the same: the list says so as soon as the hub does.
            if (e.say == Say.DevicesUnsure) refreshQuietly(h)
            throw e
        }
        refreshQuietly(h)
        say(done, what)
        true
    } == true

    /** The hub's stream tells of it too: this one is only sooner. */
    private suspend fun refreshQuietly(h: Hub) {
        try {
            refresh(h)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
        }
    }

    /** Runs to its end also when the screen that asked for it is left: what comes back is told all the same. */
    private suspend fun once(project: String, key: String, what: Earlier, done: (Earlier) -> Unit, reaches: () -> Boolean = { _state.value.reaches(project) }, work: suspend (Earlier) -> CommandResult?): Boolean {
        if (key in _state.getAndUpdate { it.copy(busy = it.busy + key) }.busy) return false
        begin()
        return scope.async {
            try {
                if (!reaches()) throw NoticeException(Say.NotSent)
                val r = work(what)
                if (r == null) say(if (what.action == REFRESH) Say.InfoNoAnswer else Say.NoAnswer, what) else if (r.ok) done(what) else say(refusal(r, what.action), what)
                r?.ok == true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(failed(e), what)
                false
            } finally {
                _state.update { it.copy(busy = it.busy - key) }
            }
        }.await()
    }

    override suspend fun refreshInfo(project: String) = once(project, refreshKey(project), asks(REFRESH, project), { say(Say.InfoDone, it) }) {
        // As the board has it now, not as the screen had it.
        val board = _state.value.projects.find { it.id == project }?.board ?: throw NoticeException(Say.NoComputer)
        if (REFRESH !in board.can) throw NoticeException(Say.Refused)
        ask(project, REFRESH, JsonObject(emptyMap()), it)
    }

    // The conversation shows what these did.
    override suspend fun unsend(project: String, id: String) = once(project, unsendKey(project, id), asks("manager.unsend", project), {}) { ask(project, "manager.unsend", buildJsonObject { put("id", id) }, it) }

    override suspend fun stopLook(project: String) = once(project, stopKey(project), asks("manager.stop", project), {}) { ask(project, "manager.stop", buildJsonObject { put("then", "leave") }, it) }

    override suspend fun image(project: String, id: String): ByteArray? {
        val place = "$project/$id"
        return lock.withLock {
            images[place]?.let { return it }
            // Asked for once, however many places show it and however often it is scrolled past.
            loading.getOrPut(place) {
                scope.async {
                    try {
                        fetchImage(project, id)?.also { bytes -> lock.withLock { keep(place, bytes) } }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        null
                    } finally {
                        withContext(NonCancellable) { lock.withLock { loading.remove(place) } }
                    }
                }
            }
        }.await()
    }

    private suspend fun fetchImage(project: String, id: String): ByteArray? {
        val h = hub?.takeIf { _state.value.reaches(project) } ?: return null
        val r = ask(project, "manager.image", buildJsonObject { put("id", id) }, null)?.takeIf { it.ok } ?: return null
        return h.takeFile(project, json.decodeFromString<FileRef>(r.detail))
    }

    private fun keep(place: String, bytes: ByteArray) {
        images[place] = bytes
        while (images.size > 1 && images.values.sumOf { it.size } > IMAGES_KEPT) images.remove(images.keys.first())
    }

    override fun dismissNotice(notice: Notice?) = _state.update { it.copy(notices = if (notice == null) emptyList() else it.notices - notice) }

    /** Ends its work (tests; the app keeps it as long as it runs). */
    fun close() {
        scope.cancel()
        vault?.stop()
    }

    /**
     * Takes this phone out: first on the hub, then what it kept here. True: this model is closed and forgets,
     * and whoever made it deletes the keys and makes a new one. False: the hub could not be told, and nothing
     * changed. "hereOnly": without telling the hub; the computer then still lists the phone.
     */
    override suspend fun leave(hereOnly: Boolean): Boolean {
        if (!hereOnly) {
            try {
                (hub ?: newHub()).revokeSelf()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // 403: the hub does not take this key any more, so it is out already.
                if ((e as? HubException)?.status != 403) return false
            }
            // The other key has its own place on the hub. When the person does not confirm, it stays listed there, but it is
            // deleted here with everything else, and nobody can sign with it any more.
            try {
                if (strong?.view?.value?.on == true) strong.turnOff(goWithStrong())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
            }
        }
        vault?.close(forget = true)
        // Nothing that still runs may write after it is cleared.
        scope.coroutineContext[Job]?.cancelAndJoin()
        strong?.forget()
        for (p in cachedProjects()) for (k in kept(p)) cache?.set(k, null)
        cache?.set("projects", null)
        for (k in listOf("active", "trust", "newest", "seen", "hub", "hubId", "name", WAITS_FOR, Told.TOLD)) prefs.set(k, null)
        return true
    }

    private companion object {
        val DOCS = listOf("board", "manager", "info")
        /** With what the chats prepared, of each computer. */
        val ALL = DOCS + REQUESTS
        const val FIRST_WAIT = 1_000L
        const val POLL = 5_000L
        /** A registration that waits is renewed after so many tries. */
        const val RENEWED = 12
        /** The code of the computer whose approval the phone waits for: it stands on that computer's screen, and is no secret. */
        const val WAITS_FOR = "waitsFor"
        const val LONGEST_WAIT = 30_000L
        /** The same while nobody looks: the phone's battery counts more then. A new network ends the wait. */
        const val LONGEST_HIDDEN = 300_000L
        /** The phone is kept awake for a wait up to this one. */
        const val SHORT_WAIT = 8_000L
        /** What a connection, or what an event asks for, may take. */
        const val CONNECTING = 45_000L
        /** Kept awake after something was done, for what is shown because of it. */
        const val AFTER = 3_000L
        const val TICK_READS = 3_000L
        const val VAULT_READS = 10_000L
        const val COMPUTER_CHECK = 15_000L
        /** A registration waits ten minutes on the hub. */
        const val STRONG_WAIT = 60_000L
        /** How often the hub writes at least (docs/cloud/protocol.md). */
        const val HUB_PAUSE = 25_000L
        /** Bytes of the conversation's images kept at once. */
        const val IMAGES_KEPT = 32 * 1024 * 1024
    }
}
