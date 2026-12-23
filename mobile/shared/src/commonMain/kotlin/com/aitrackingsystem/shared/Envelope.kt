package com.aitrackingsystem.shared

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The protocol's constants (docs/cloud/protocol.md); they match packages/core and hub/envelope. */
object Protocol {
    const val CONTEXT = "aitrack-v1."
    const val RECORD_CONTEXT = "aitrack-rec-v1."
    const val CLOCK_SKEW_MS = 60_000L
    /** What an image may weigh (closed, the hub takes 8 MB). */
    const val MAX_FILE_BYTES = 5 * 1024 * 1024
    const val MAX_PAYLOAD_CHARS = 64 * 1024
    const val MAX_VALIDITY_MS = 5 * 60_000L
}

// Fields with a default are written too (kotlinx.serialization leaves them out unless told): the
// others check every one of them.
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class Jwk(@EncodeDefault val kty: String = "EC", @EncodeDefault val crv: String = "P-256", val x: String, val y: String)

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class Envelope(@EncodeDefault val v: Int = 1, @EncodeDefault val alg: String = "ES256", val kid: String, val payload: String, val sig: String)

/** A code as a person typed it, in the form deviceCode gives; null when it is not one. */
fun parseDeviceCode(text: String): String? {
    val t = text.uppercase().filter { !it.isWhitespace() && it != '-' }.replace('O', '0').replace('I', '1').replace('L', '1')
    return if (t.length == 16 && t.all { it in "0123456789ABCDEFGHJKMNPQRSTVWXYZ" }) t.chunked(4).joinToString("-") else null
}

/**
 * The phone's signing key. The private key stays in the Secure Enclave (iOS, written in Swift with
 * CryptoKit) or the Android Keystore. A strong key asks for Face ID or a fingerprint every time it signs.
 */
interface DeviceSigner {
    /** The public key, uncompressed: 0x04 ‖ x ‖ y (65 bytes). */
    fun publicKeyX963(): ByteArray

    /** Signs with ECDSA P-256 / SHA-256: raw r‖s (64 bytes) or DER; both are accepted here. Blocking: call off the main thread. */
    fun sign(data: ByteArray): ByteArray

    /** It asks for the person (Face ID, fingerprint) every time it signs. ("strong" is an Objective-C keyword.) */
    val requiresPerson: Boolean
}

fun jwkOf(x963: ByteArray): Jwk {
    require(x963.size == 65 && x963[0] == 4.toByte()) { "not an uncompressed P-256 point" }
    return Jwk(x = Base64Url.encode(x963.copyOfRange(1, 33)), y = Base64Url.encode(x963.copyOfRange(33, 65)))
}

/** SHA-256 over the uncompressed point. */
private fun keyHash(jwk: Jwk): ByteArray {
    val point = byteArrayOf(4) + Base64Url.decode(jwk.x) + Base64Url.decode(jwk.y)
    require(point.size == 65) { "not a P-256 key" }
    return Sha256.digest(point)
}

/** "d_" and 22 base64url characters of the key's hash. */
fun deviceId(jwk: Jwk): String = "d_" + Base64Url.encode(keyHash(jwk)).substring(0, 22)

/**
 * The code this device shows to be approved: the first 80 bits of its key's hash in Crockford's
 * base32, in fours. Worked out here from the phone's own key, never taken from the hub.
 */
fun deviceCode(jwk: Jwk): String {
    val alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    val out = StringBuilder()
    var bits = 0
    var count = 0
    for (byte in keyHash(jwk).copyOf(10)) {
        bits = ((bits shl 8) or (byte.toInt() and 0xff)) and 0xffff
        count += 8
        while (count >= 5) {
            count -= 5
            out.append(alphabet[(bits shr count) and 31])
        }
    }
    return out.chunked(4).joinToString("-")
}

/**
 * What the phone's platform does for encryption. The encryption key is another key than the one it
 * signs with; it stays in the Secure Enclave (iOS) or the Android Keystore too. AES-GCM gives and
 * takes the ciphertext with its 16-byte tag at the end. Points are uncompressed: 0x04 ‖ x ‖ y.
 */
interface DeviceCrypto {
    fun encPublicKeyX963(): ByteArray

    /** ECDH with the phone's encryption key: the 32-byte x of the shared point. */
    fun agree(peerX963: ByteArray): ByteArray

    /** A new key for one message, and its ECDH with the peer. */
    fun ephemeral(peerX963: ByteArray): EphemeralAgreement

    fun aesGcmSeal(key: ByteArray, nonce: ByteArray, aad: ByteArray, plain: ByteArray): ByteArray

    /** Null when it does not open (changed, or closed for something else). */
    fun aesGcmOpen(key: ByteArray, nonce: ByteArray, aad: ByteArray, cipher: ByteArray): ByteArray?

    /** ECDSA P-256 / SHA-256: a raw r‖s signature by the key at this point. */
    fun verify(publicX963: ByteArray, data: ByteArray, signature: ByteArray): Boolean

    /** From the platform's secure random generator. */
    fun random(size: Int): ByteArray
}

class EphemeralAgreement(val publicX963: ByteArray, val shared: ByteArray)

fun x963Of(jwk: Jwk): ByteArray {
    val point = byteArrayOf(4) + Base64Url.decode(jwk.x) + Base64Url.decode(jwk.y)
    require(jwk.kty == "EC" && jwk.crv == "P-256" && point.size == 65) { "not a P-256 key" }
    return point
}

/** What an envelope says, as the text that is signed. */
internal fun envelopePayload(crypto: DeviceCrypto, typ: String, aud: String, body: JsonObject, now: Long, ttlMs: Long): String = payloadText(
    buildJsonObject {
        put("typ", typ)
        put("jti", Base64Url.encode(crypto.random(16)))
        put("iat", now)
        put("exp", now + ttlMs.coerceIn(1_000, Protocol.MAX_VALIDITY_MS))
        put("aud", aud)
        put("body", body)
    },
)

internal fun recordPayload(typ: String, body: JsonObject, now: Long): String = payloadText(
    buildJsonObject {
        put("typ", typ)
        put("iat", now)
        put("body", body)
    },
)

private fun payloadText(o: JsonObject) = Base64Url.encode(Json.encodeToString(JsonObject.serializer(), o).encodeToByteArray())

internal fun signatureText(raw: ByteArray): String = Base64Url.encode(if (raw.size == 64) raw else EcdsaSignature.derToRaw(raw))

/** Signs envelopes with the phone's everyday key, which asks nobody. */
class EnvelopeSigner(private val signer: DeviceSigner, private val crypto: DeviceCrypto) : HubSigner {
    override val jwk: Jwk = jwkOf(signer.publicKeyX963())
    override val kid: String = deviceId(jwk)
    override val strong: Boolean get() = signer.requiresPerson

    /** What the person types on their computer to approve this phone. */
    val code: String = deviceCode(jwk)

    fun sign(typ: String, aud: String, body: JsonObject, now: Long, ttlMs: Long = 60_000): Envelope = signed(Protocol.CONTEXT, envelopePayload(crypto, typ, aud, body, now, ttlMs))

    /** A record: a signed statement without an expiry (Seal.kt). */
    fun record(typ: String, body: JsonObject, now: Long): Envelope = signed(Protocol.RECORD_CONTEXT, recordPayload(typ, body, now))

    override suspend fun envelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm?, uploads: Boolean) = sign(typ, aud, body, now, if (typ == "auth") 30_000 else 60_000)
    override suspend fun statement(typ: String, body: JsonObject, now: Long, what: Confirm) = record(typ, body, now)

    private fun signed(context: String, payload: String): Envelope = Envelope(kid = kid, payload = payload, sig = signatureText(signer.sign((context + payload).encodeToByteArray())))
}
