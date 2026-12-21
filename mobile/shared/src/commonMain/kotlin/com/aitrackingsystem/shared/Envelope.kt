package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.random.Random

/** The protocol's constants (docs/cloud/protocol.md); they match packages/core and hub/envelope. */
object Protocol {
    const val CONTEXT = "aitrack-v1."
    const val MAX_VALIDITY_MS = 5 * 60_000L
}

@Serializable
data class Jwk(val kty: String = "EC", val crv: String = "P-256", val x: String, val y: String)

@Serializable
data class Envelope(val v: Int = 1, val alg: String = "ES256", val kid: String, val payload: String, val sig: String)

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

/** "d_" and 22 base64url characters of SHA-256 over the uncompressed point. */
fun deviceId(jwk: Jwk): String {
    val point = byteArrayOf(4) + Base64Url.decode(jwk.x) + Base64Url.decode(jwk.y)
    require(point.size == 65) { "not a P-256 key" }
    return "d_" + Base64Url.encode(Sha256.digest(point)).substring(0, 22)
}

/** Signs envelopes with the phone's key. */
class EnvelopeSigner(private val signer: DeviceSigner) {
    val jwk: Jwk = jwkOf(signer.publicKeyX963())
    val kid: String = deviceId(jwk)

    fun sign(typ: String, aud: String, body: JsonObject, now: Long, ttlMs: Long = 60_000): Envelope {
        val payload = buildJsonObject {
            put("typ", typ)
            put("jti", Base64Url.encode(Random.nextBytes(16)))
            put("iat", now)
            put("exp", now + ttlMs.coerceIn(1_000, Protocol.MAX_VALIDITY_MS))
            put("aud", aud)
            put("body", body)
        }
        val encoded = Base64Url.encode(Json.encodeToString(JsonObject.serializer(), payload).encodeToByteArray())
        val raw = signer.sign((Protocol.CONTEXT + encoded).encodeToByteArray())
        val sig = if (raw.size == 64) raw else EcdsaSignature.derToRaw(raw)
        return Envelope(kid = kid, payload = encoded, sig = Base64Url.encode(sig))
    }
}
