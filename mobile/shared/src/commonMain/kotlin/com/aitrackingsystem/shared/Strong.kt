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

/** The phone's key for what is risky, as the settings show it. */
data class StrongView(val stage: Stage, val able: Biometry, /** What the person types on the computer to let it in. */ val code: String = "") {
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

/** A device on the hub. Its name and kind are its own word, the code is made from its key. */
data class DeviceView(val kid: String, val name: String, val code: String, val computer: Boolean, val strong: Boolean, /** One of this phone's two keys. */ val own: Boolean = false)

/** A device that waits to be let in, found by the code the person read on its screen. */
data class Newcomer(val kid: String, val name: String, val kind: String, val strong: Boolean, val jwk: Jwk, val code: String) {
    val computer: Boolean get() = kind == "node"
}

/** What one device sent as its name, without what could move a cursor or hide text. */
internal fun plainName(s: String): String = s.filterNot { it.isISOControl() || it.category == CharCategory.FORMAT }.trim().take(80).ifEmpty { "device" }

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
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val turn = Mutex()
    private var hub: Pair<PersonSigner, Hub>? = null
    private val _view = MutableStateFlow(read())
    val view: StateFlow<StrongView> = _view

    /** Its id; null: there is no key. */
    val kid: String? get() = signer()?.kid

    private fun signer(): PersonSigner? = hub?.first ?: runCatching { PersonSigner(key, crypto) }.getOrNull()

    private fun read(): StrongView {
        val able = key.able()
        if (prefs.get(GONE) != null) return StrongView(StrongView.Stage.Gone, able)
        val code = signer()?.code ?: return StrongView(StrongView.Stage.Off, able)
        return StrongView(if (prefs.get(ON) == code) StrongView.Stage.On else if (prefs.get(RECORD) != null) StrongView.Stage.Waiting else StrongView.Stage.Off, able, code)
    }

    /** What the phone can do may have changed in its own settings. */
    fun look() = _view.update { read() }

    private fun open(): Pair<PersonSigner, Hub> = hub ?: PersonSigner(key, crypto).let { it to hubFor(it, Sealer(crypto, it.kid)) }.also { hub = it }

    /** Deletes the key and what is noted of it. */
    fun forget() {
        hub = null
        key.forget()
        for (k in listOf(ON, RECORD, NAME, GONE)) prefs.set(k, null)
        look()
    }

    /** The key signs nothing any more: it is deleted, and only that this happened is kept. */
    private fun gone() {
        forget()
        prefs.set(GONE, "1")
        look()
    }

    /** "session": what is signed goes to the hub in a session of this key. */
    private suspend fun <T> signing(session: Boolean = true, work: suspend (Hub) -> T): T = turn.withLock {
        try {
            val h = open().second
            if (session) h.open()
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
            val record = signing(session = false) { it.encRecord() }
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

    /** The hub's list says whether a computer let the key in, or took it out. True: it was taken out just now. */
    fun seen(devices: List<HubDevice>): Boolean {
        val own = signer() ?: return false
        val stage = _view.value.stage
        if (stage != StrongView.Stage.Waiting && stage != StrongView.Stage.On) return false
        when (devices.find { it.jwk == own.jwk }?.state) {
            "active" -> if (stage != StrongView.Stage.On) {
                prefs.set(ON, own.code)
                look()
            }
            // A key that was taken out never comes in again.
            "revoked" -> {
                forget()
                return true
            }
        }
        return false
    }

    /** Sends a command signed by the person and waits for the answer; null: whether it was done is not known. */
    suspend fun ask(to: TrustedDevice, project: String, action: String, args: JsonObject, what: Confirm): CommandResult? = signing { h ->
        val jti = h.command(to, project, action, args, what)
        // Its answer goes to the key that asked, which has no stream of its own.
        withTimeoutOrNull(patience) {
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

    suspend fun letIn(device: Newcomer) = signing { it.approve(device, Confirm.LetIn(device.name, device.code, device.computer)) }

    suspend fun takeOut(device: DeviceView) = signing { it.revoke(device.kid, Confirm.TakeOut(device.name, device.code)) }

    /** Takes itself out on the hub, and forgets the key. */
    suspend fun turnOff() {
        signing { it.revokeSelf() }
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
