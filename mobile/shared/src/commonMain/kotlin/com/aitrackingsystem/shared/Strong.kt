package com.aitrackingsystem.shared

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The phone's key for what is risky, as the settings show it. "code": what the person types on the computer to let it in.
 * "doubt": the hub says that the key was taken out, but no device this phone trusts has signed that. It is kept.
 */
data class StrongView(val stage: Stage, val able: Biometry, val code: String = "", val doubt: Boolean = false) {
    enum class Stage {
        Off,

        /** Made; a computer has not let it in yet. */
        Waiting,
        On,

        /** The phone's fingerprints changed: it signs nothing any more, and a new one is needed. */
        Gone,
    }

    val on: Boolean get() = stage == Stage.On
}

/**
 * A device the hub lets in. The code is made from its key. Its name and what it is come from this phone's own list, where a
 * device that this phone trusts has signed them. "known" false: it is not in that list, and the hub's word for it is not repeated,
 * but that it is a vault's service ("vault"): no device vouches for one, and it is trusted with nothing here.
 * "own": one of this phone's two keys. "along": the devices that go with it when this phone's fingerprint key takes it out, as they
 * were let in through it; the phone itself can be one of them. "stranded": then nobody would be left to let the phone in again.
 */
data class DeviceView(
    val kid: String, val name: String, val code: String, val computer: Boolean, val strong: Boolean, val own: Boolean = false, val known: Boolean = true, val vault: Boolean = false,
    val along: List<DeviceView> = emptyList(), val stranded: Boolean = false,
)

/** A device that waits to be let in, found by the code the person read on its screen. */
data class Newcomer(val kid: String, val name: String, val kind: String, val strong: Boolean, val jwk: Jwk, val code: String) {
    val computer: Boolean get() = kind == "node"
}

/** Something that could be read as a device's code: four times four, together or apart, with a digit in it. */
private val LIKE_A_CODE = Regex("(?<![0-9A-Za-z])(?=[^0-9]*[0-9])[0-9A-Za-z]{4}(?:[^0-9A-Za-z]*[0-9A-Za-z]{4}){3}(?![0-9A-Za-z])")

/** The same however it is taken apart: what is left of a name when only letters and digits are looked at. */
private val CODE_IN_A_ROW = Regex("(?=[A-Z]*[0-9])[0-9A-HJKMNP-TV-Z]{16}")

/** One less than a code has: a name with no more letters and digits than this holds none, whatever stands between them. */
private const val NAME_SIGNS = 15

/**
 * A device's name as it is shown: the hub said it, to this phone or to the computer that signed it. The person
 * is asked for codes, and must not find another one in a name: one that looks like a code is not repeated, and of any other only as
 * much is shown as cannot be one.
 */
internal fun hubName(s: String): String {
    val name = plainName(s)
    if (LIKE_A_CODE.containsMatchIn(name) || CODE_IN_A_ROW.containsMatchIn(name.filter { it.isLetterOrDigit() })) return "device"
    var signs = 0
    // Whatever is no usual blank or mark counts: it may look like a letter.
    val end = name.indexOfFirst { !it.isWhitespace() && it !in " .,:;'\"!?()[]_-+&/\u2019" && ++signs > NAME_SIGNS }
    // Not half a picture.
    return (if (end < 0) name.take(40) else name.take(minOf(end, 40)).dropLastWhile { it.isHighSurrogate() }.trimEnd() + "…").trim().ifEmpty { "device" }
}

/** What one device sent as its name, without what could move a cursor or hide text. */
internal fun plainName(s: String): String = s.let(::seenText).replace(Regex("\\s+"), " ").take(80).ifEmpty { "device" }

/**
 * What the phone does with the key that asks for the person at each signature. For the hub and the computers that key is a
 * device of its own ("strong"), let in with its own code: so nothing signed by the phone's everyday key ever counts as more
 * than that, and the computer, not the phone, refuses what comes from the wrong one. The hub takes a command only in a
 * session of the key that signed it, so this one signs in for itself: the first use asks twice.
 */
class Strong(
    private val key: PersonKey,
    private val crypto: DeviceCrypto,
    private val prefs: Prefs,
    private val patience: Long,
    private val hubFor: (HubSigner, Sealer) -> Hub,
) : VaultSigner {
    private val json = Json { ignoreUnknownKeys = true }
    private val turn = Mutex()
    /** The key as it is used, and its connection. Each time the key is deleted it is another object, also when both are empty. */
    private class Held(val use: Pair<PersonSigner, Hub>? = null)
    private val held = MutableStateFlow(Held())
    private var doubt = false
    private val _view = MutableStateFlow(read())
    val view: StateFlow<StrongView> = _view

    /** Its id; null: there is no key. */
    val kid: String? get() = signer()?.kid

    /** For the vault only once a computer has let it in: the hub gives a vault to no other. */
    override val vaultJwk: Jwk? get() = if (_view.value.on) signer()?.jwk else null

    override val vaultChain: List<ByteArray>? get() = key.chain()

    /** A record of the vault: it goes to the hub with the everyday key, so this asks once and opens no session. */
    override suspend fun vaultRecord(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope = signing(what, session = false) { open().first.statement(typ, body, now, what) }

    override suspend fun vaultEnvelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm): Envelope = signing(what, session = false) { open().first.envelope(typ, aud, body, now, what) }

    /** What it was called when it was made. */
    val name: String? get() = prefs.get(NAME)

    private fun signer(): PersonSigner? = held.value.use?.first ?: runCatching { PersonSigner(key, crypto) }.getOrNull()

    private fun read(): StrongView {
        val able = key.able()
        if (prefs.get(GONE) != null) return StrongView(StrongView.Stage.Gone, able)
        val code = signer()?.code ?: return StrongView(StrongView.Stage.Off, able)
        return StrongView(if (prefs.get(ON) == code) StrongView.Stage.On else if (prefs.get(RECORD) != null) StrongView.Stage.Waiting else StrongView.Stage.Off, able, code, doubt)
    }

    /** What the phone can do may have changed in its own settings. */
    fun look() = _view.update { read() }

    /** Kept only if the key was not deleted meanwhile: else the code of the one before stayed on the screen, and it signed for the new one. */
    private fun open(): Pair<PersonSigner, Hub> {
        while (true) {
            val was = held.value
            was.use?.let { return it }
            val use = PersonSigner(key, crypto).let { it to hubFor(it, Sealer(crypto, it.kid)) }
            if (held.compareAndSet(was, Held(use))) return use
        }
    }

    /** Deletes the key and what is noted of it. */
    fun forget() {
        doubt = false
        key.forget()
        // After the key is gone: what read it before cannot be kept any more (see "open").
        held.value = Held()
        for (k in listOf(ON, RECORD, NAME, GONE)) prefs.set(k, null)
        look()
    }

    /** The key signs nothing any more: it is deleted, and only that this happened is kept. */
    private fun gone() {
        forget()
        prefs.set(GONE, "1")
        look()
    }

    /** "session": what is signed goes to the hub in a session of this key. "what": shown whole before its time starts to run. */
    private suspend fun <T> signing(what: Confirm, session: Boolean = true, work: suspend (Hub) -> T): T = turn.withLock {
        try {
            val h = open().second
            if (session) h.open()
            key.show(what)
            work(h)
        } catch (e: KeyGone) {
            gone()
            throw NoticeException(Say.KeyGone)
        }
    }

    /** Makes the key and lets it state the phone's encryption key: asks the person once. Then it waits for a computer. */
    suspend fun setUp(name: String) {
        if (key.able() != Biometry.Ready) return look()
        forget()
        key.make()
        try {
            val record = signing(Confirm.SetUp, session = false) { it.encRecord() }
            prefs.set(RECORD, json.encodeToString(Envelope.serializer(), record))
            prefs.set(NAME, name)
        } catch (e: Exception) {
            if (_view.value.stage != StrongView.Stage.Gone) forget()
            throw e
        }
        look()
    }

    /** Registers the key, and again while it waits: the hub forgets it after ten minutes. Asks nobody. */
    suspend fun register() {
        val record = prefs.get(RECORD)?.let { runCatching { json.decodeFromString(Envelope.serializer(), it) }.getOrNull() } ?: return
        open().second.register(prefs.get(NAME) ?: "Phone", record)
    }

    /**
     * The hub's list says whether a computer let the key in. That one took it out counts only when it signed that ("out", from
     * the phone's own list): the hub's word alone deletes nothing, it is only told. True: it was taken out just now.
     */
    fun seen(devices: List<HubDevice>, out: (kid: String) -> Boolean): Boolean {
        val own = signer() ?: return false
        if (out(own.kid)) {
            forget()
            return true
        }
        val stage = _view.value.stage
        if (stage != StrongView.Stage.Waiting && stage != StrongView.Stage.On) return false
        val state = devices.find { it.jwk == own.jwk }?.state
        doubt = state == "revoked"
        if (state == "active" && stage != StrongView.Stage.On) prefs.set(ON, own.code)
        look()
        return false
    }

    /** Sends a command signed by the person and waits for the answer; null: whether it was done is not known. "uploads", "first": as in Hub.command. */
    suspend fun ask(to: TrustedDevice, project: String, action: String, args: JsonObject, what: Confirm, uploads: Boolean = false, first: (suspend () -> Unit)? = null): CommandResult? = signing(what) { h ->
        var id: String? = null
        var wait = patience
        try {
            h.command(to, project, action, args, what, uploads, first) { id = it }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (id == null) throw e
            if (saysNotTaken(e) && !h.tookIt(e, id!!)) throw NoticeException(Say.NotTaken)
            wait = minOf(wait, UNSURE_MS)
        }
        val jti = id!!
        // Its answer goes to the key that asked, which has no stream of its own.
        withTimeoutOrNull(wait) {
            while (true) {
                delay(LOOK_AGAIN)
                val said = try {
                    h.result(jti)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: HubException) {
                    // The hub has forgotten it, or this session: nobody is asked for a signature again just to hear it.
                    if (e.status == 404 || e.status == 401 || e.status == 403) return@withTimeoutOrNull null
                    null
                } catch (e: Exception) {
                    null
                } ?: continue
                val record = runCatching { json.decodeFromJsonElement(Envelope.serializer(), said.getValue("record")) }.getOrNull()
                Sealer(crypto, open().first.kid).openResult(record, to.jwk, jti, nowMillis())?.let { return@withTimeoutOrNull it }
            }
            @Suppress("UNREACHABLE_CODE")
            null
        }
    }

    suspend fun letIn(device: Newcomer) = device.confirm().let { what -> signing(what) { it.approve(device, what) } }

    /** Returns all that went. */
    suspend fun takeOut(device: DeviceView): Set<String> = device.confirm().let { what -> signing(what) { it.revoke(device.kid, what) } }

    suspend fun removeProject(id: String, what: Confirm) = signing(what) { it.removeProject(id, what) }

    /** Takes itself out on the hub, and forgets the key. "along": the devices that go with it. "out": done with its id in between. */
    suspend fun turnOff(along: List<DeviceView>, out: suspend (kid: String) -> Unit = {}) {
        val own = kid
        signing(Confirm.TurnOff(along)) { it.revokeSelf(Confirm.TurnOff(along)) }
        own?.let { out(it) }
        forget()
    }

    private companion object {
        const val ON = "strong.on"
        const val RECORD = "strong.record"
        const val NAME = "strong.name"
        const val GONE = "strong.gone"
        const val LOOK_AGAIN = 1_000L
    }
}

/** The word of a result's "code". */
internal fun codeOf(r: CommandResult): String? = (r.code as? JsonPrimitive)?.takeIf { it.isString }?.content
