package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * What the hub cannot read: content closed for the devices that may, boxes for one device, and signed
 * records. The same as packages/core/src/seal.ts; both open protocol/vectors/seal.json.
 */

/** HMAC-SHA256 and HKDF (RFC 5869) over the SHA-256 in Bytes.kt. */
object Hkdf {
    fun hmac(key: ByteArray, data: ByteArray): ByteArray {
        val k = (if (key.size > 64) Sha256.digest(key) else key).copyOf(64)
        val inner = ByteArray(64) { (k[it].toInt() xor 0x36).toByte() }
        val outer = ByteArray(64) { (k[it].toInt() xor 0x5c).toByte() }
        return Sha256.digest(outer + Sha256.digest(inner + data))
    }

    /** 32 bytes, with an all-zero salt. */
    fun key(secret: ByteArray, info: String): ByteArray = hmac(hmac(ByteArray(32), secret), info.encodeToByteArray() + byteArrayOf(1))
}

@Serializable
data class Box(val epk: Jwk, val n: String, val c: String)

@Serializable
data class Sealed(val v: Int, val kid: String, val key: String, val n: String, val c: String, val sig: String)

/** What sealed content holds: when it was written, its place in the writer's order, and who wrote it. */
data class Content(val at: Long, val seq: Long, val body: JsonElement, val by: String)

/** Where a file is on the hub and what opens it: this travels only in a box (a command, a result). */
@Serializable
data class FileRef(val file: String, val key: String)

/** A file as the hub keeps it for a day. */
@Serializable
data class ClosedFile(val n: String, val c: String)

data class ContentKey(val from: String, val project: String, val id: String, val key: ByteArray)

private val json = Json { ignoreUnknownKeys = true }
private val B64 = Regex("^[A-Za-z0-9_-]*$")
private val KID = Regex("^d_[A-Za-z0-9_-]{22}$")
private val FILE = Regex("^[0-9a-f]{32}$")
private val PROJECT = Regex("^[a-z0-9][a-z0-9-]{0,63}$")

private fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.number(name: String): Long? = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

/** Opens and closes with the phone's own keys. Nothing here throws on bad input: it gives null. */
class Sealer(private val crypto: DeviceCrypto, val kid: String) {

    /** The phone's encryption key, to state in a record when it registers. */
    val enc: Jwk = jwkOf(crypto.encPublicKeyX963())

    private fun signedBy(jwk: Jwk, kid: String, sig: String, text: String): Boolean = try {
        KID.matches(kid) && deviceId(jwk) == kid && sig.length == 86 && crypto.verify(x963Of(jwk), text.encodeToByteArray(), Base64Url.decode(sig))
    } catch (e: Exception) {
        false
    }

    /** An envelope's signature, by this key (its content is still to be checked). */
    fun envelopeSignedBy(e: Envelope, jwk: Jwk): Boolean =
        e.v == 1 && e.alg == "ES256" && e.payload.length <= Protocol.MAX_PAYLOAD_CHARS && signedBy(jwk, e.kid, e.sig, Protocol.CONTEXT + e.payload)

    /** A record's body when this key signed it and it is of this type. */
    fun openRecord(record: Envelope?, jwk: Jwk?, typ: String, now: Long): JsonObject? {
        if (record == null || jwk == null || record.v != 1 || record.alg != "ES256" || record.payload.length > Protocol.MAX_PAYLOAD_CHARS) return null
        if (!signedBy(jwk, record.kid, record.sig, Protocol.RECORD_CONTEXT + record.payload)) return null
        return try {
            val p = json.parseToJsonElement(Base64Url.decode(record.payload).decodeToString()).jsonObject
            val iat = p.number("iat") ?: return null
            if (p.text("typ") != typ || iat > now + Protocol.CLOCK_SKEW_MS) null else p["body"] as? JsonObject
        } catch (e: Exception) {
            null
        }
    }

    /** The encryption key a device states in a record that it signed itself. */
    fun encKeyOf(record: Envelope?, jwk: Jwk, now: Long): Jwk? = try {
        openRecord(record, jwk, "device.enc", now)?.get("enc")?.let { json.decodeFromJsonElement<Jwk>(it) }?.also { x963Of(it) }
    } catch (e: Exception) {
        null
    }

    private fun boxInfo(context: String, purpose: String, from: String, to: String, epk: Jwk) = listOf(context, purpose, from, to, epk.x, epk.y).joinToString("\n")

    private fun openBox(context: String, purpose: String, from: String, box: Box): ByteArray? = try {
        val info = boxInfo(context, purpose, from, kid, box.epk)
        val nonce = Base64Url.decode(box.n)
        if (nonce.size != 12) null else crypto.aesGcmOpen(Hkdf.key(crypto.agree(x963Of(box.epk)), info), nonce, info.encodeToByteArray(), Base64Url.decode(box.c))
    } catch (e: Exception) {
        null
    }

    /** JSON closed for one device ("command"): whoever sends it signs around it. */
    fun box(purpose: String, to: String, toEnc: Jwk, value: JsonElement): Box {
        val eph = crypto.ephemeral(x963Of(toEnc))
        val epk = jwkOf(eph.publicX963)
        val info = boxInfo("aitrack-box-v1", purpose, kid, to, epk)
        val nonce = crypto.random(12)
        val cipher = crypto.aesGcmSeal(Hkdf.key(eph.shared, info), nonce, info.encodeToByteArray(), value.toString().encodeToByteArray())
        return Box(epk, Base64Url.encode(nonce), Base64Url.encode(cipher))
    }

    fun unbox(purpose: String, from: String, box: Box): JsonElement? =
        openBox("aitrack-box-v1", purpose, from, box)?.let { runCatching { json.parseToJsonElement(it.decodeToString()) }.getOrNull() }

    /** The key of another device's content, which it gave this phone. */
    fun openGrant(grant: Envelope, fromJwk: Jwk?, now: Long): ContentKey? {
        val body = openRecord(grant, fromJwk, "key.grant", now) ?: return null
        val project = body.text("project")?.takeIf { PROJECT.matches(it) } ?: return null
        val id = body.text("key")?.takeIf { it.length in 16..64 && B64.matches(it) } ?: return null
        if (body.text("to") != kid) return null
        val box = runCatching { json.decodeFromJsonElement<Box>(body.getValue("box")) }.getOrNull() ?: return null
        val key = openBox("aitrack-grant-v1", "$project\n$id", grant.kid, box)
        return if (key?.size == 32) ContentKey(grant.kid, project, id, key) else null
    }

    /**
     * Opens content: only when a device this phone trusts wrote it for exactly this place, and gave the
     * phone its key. Anything else is null, never content with a warning.
     */
    fun openContent(value: JsonElement?, project: String, slot: String, jwkOf: (String) -> Jwk?, keyOf: (String, String) -> ContentKey?): Content? {
        val s = value?.let { runCatching { json.decodeFromJsonElement<Sealed>(it) }.getOrNull() } ?: return null
        val jwk = jwkOf(s.kid) ?: return null
        if (s.v != 1 || s.n.length != 16 || !B64.matches(s.key) || !B64.matches(s.n) || !B64.matches(s.c)) return null
        val header = listOf("aitrack-seal-v1", project, slot, s.kid, s.key, s.n).joinToString("\n")
        if (!signedBy(jwk, s.kid, s.sig, "$header\n${s.c}")) return null
        val key = keyOf(s.kid, s.key) ?: return null
        return try {
            val plain = crypto.aesGcmOpen(key.key, Base64Url.decode(s.n), header.encodeToByteArray(), Base64Url.decode(s.c)) ?: return null
            val o = json.parseToJsonElement(plain.decodeToString()).jsonObject
            Content(o.number("at") ?: return null, o.number("seq") ?: return null, o.getValue("body"), s.kid)
        } catch (e: Exception) {
            null
        }
    }

    private fun fileHeader(project: String, file: String, n: String) = listOf("aitrack-file-v1", project, file, n).joinToString("\n").encodeToByteArray()

    /** Closes a file with a key of its own, used once; the key goes in the command that says what it is for. */
    fun closeFile(project: String, bytes: ByteArray): Pair<FileRef, ClosedFile> {
        require(bytes.size <= Protocol.MAX_FILE_BYTES) { "The image is too large to send." }
        val file = crypto.random(16).joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
        val key = crypto.random(32)
        val nonce = crypto.random(12)
        val n = Base64Url.encode(nonce)
        return FileRef(file, Base64Url.encode(key)) to ClosedFile(n, Base64Url.encode(crypto.aesGcmSeal(key, nonce, fileHeader(project, file, n), bytes)))
    }

    /** The file, or null when what is there is not what was put there. */
    fun openFile(project: String, ref: FileRef, closed: ClosedFile): ByteArray? = try {
        val key = Base64Url.decode(ref.key)
        if (!FILE.matches(ref.file) || key.size != 32 || closed.n.length != 16) null
        else crypto.aesGcmOpen(key, Base64Url.decode(closed.n), fileHeader(project, ref.file, closed.n), Base64Url.decode(closed.c))
    } catch (e: Exception) {
        null
    }

    /** The body of a command envelope: closed for the computer it is for. */
    fun commandBody(to: String, toEnc: Jwk, project: String, action: String, args: JsonObject): JsonObject {
        val command = buildJsonObject {
            put("project", project)
            put("action", action)
            if (args.isNotEmpty()) put("args", args)
        }
        return buildJsonObject { put("box", Json.encodeToJsonElement(Box.serializer(), box("command", to, toEnc, command))) }
    }

    /** How a command went, as the computer it was for signed it. */
    fun openResult(record: Envelope?, from: Jwk, jti: String, now: Long): CommandResult? {
        val body = openRecord(record, from, "result", now) ?: return null
        if (body.text("cmd") != jti) return null
        val box = runCatching { json.decodeFromJsonElement<Box>(body.getValue("box")) }.getOrNull() ?: return null
        return unbox("result:$jti", record!!.kid, box)?.let { runCatching { json.decodeFromJsonElement<CommandResult>(it) }.getOrNull() }
    }
}

@Serializable
data class CommandResult(
    val ok: Boolean,
    /** English: the computer's own words. */
    val detail: String = "",
    /** Why it was not done (packages/core/src/phone.ts); whatever stands here, the rest of the result counts. */
    val code: JsonElement? = null,
)
