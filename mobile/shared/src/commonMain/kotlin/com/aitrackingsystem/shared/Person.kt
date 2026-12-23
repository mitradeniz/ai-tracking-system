package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonObject

/** Whether this phone can ask for its person when a key signs. */
enum class Biometry {
    Ready,

    /** The phone could, but no fingerprint (or face it counts as safe) is set up. */
    NotSetUp,

    /** The phone has nothing for it that Android counts as safe enough to guard a key. */
    None,
}

/** What the person is asked to confirm: the phone's own dialog says it, next to the fingerprint. */
sealed interface Confirm {
    /** The key is new: it signs which encryption key the phone has. */
    data object SetUp : Confirm

    /** The hub's session of this key: once, then not again for hours. What it is for is asked next. */
    data object SignIn : Confirm

    /** An option that gives a chat a right: exactly what the card shows. "option" null: plain approval, which has no words of the chat's. */
    data class Answer(val task: String, val question: String?, val detail: String?, val option: String?) : Confirm
    data class LetIn(val name: String, val code: String, val computer: Boolean) : Confirm
    data class TakeOut(val name: String, val code: String) : Confirm

    /** The key takes itself out. */
    data object TurnOff : Confirm
}

/** The key does not work any more: the phone's fingerprints or faces have changed since it was made. */
class KeyGone : Exception("the key is not usable any more")

/**
 * The phone's second signing key: it asks for the person at every single signature, does not leave the phone, and
 * ends when the phone's fingerprints or faces change. docs/cloud/security.md calls such a key "strong".
 */
interface PersonKey {
    fun able(): Biometry

    /** Its public key (65 bytes); null: there is none. */
    fun publicKeyX963(): ByteArray?

    /** Makes a new one in place of any there was. */
    fun make()

    /** Asks the person, then signs (raw or DER). NoticeException: they did not confirm. KeyGone: the key is of no use. */
    suspend fun sign(data: ByteArray, what: Confirm): ByteArray
    fun forget()
}

/** Signs what goes to the hub, with one of the phone's keys. */
interface HubSigner {
    val jwk: Jwk
    val kid: String

    /** It asks for the person at each signature. */
    val strong: Boolean

    /** "what": what the person is asked. A key that asks signs nothing without it. */
    suspend fun envelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm? = null): Envelope

    /** A record: a signed statement without an expiry. */
    suspend fun statement(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope
}

/** Signs envelopes with the key that asks for the person. */
class PersonSigner(private val key: PersonKey, private val crypto: DeviceCrypto) : HubSigner {
    override val jwk: Jwk = jwkOf(key.publicKeyX963() ?: throw KeyGone())
    override val kid: String = deviceId(jwk)
    override val strong = true
    val code: String = deviceCode(jwk)

    override suspend fun envelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm?): Envelope =
        // The time runs while the person reads and confirms.
        signed(Protocol.CONTEXT, envelopePayload(crypto, typ, aud, body, now, READING_MS), requireNotNull(what) { "the person is not told what this signs" })

    override suspend fun statement(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope = signed(Protocol.RECORD_CONTEXT, recordPayload(typ, body, now), what)

    private suspend fun signed(context: String, payload: String, what: Confirm): Envelope =
        Envelope(kid = kid, payload = payload, sig = signatureText(key.sign((context + payload).encodeToByteArray(), what)))

    private companion object {
        const val READING_MS = 120_000L
    }
}
