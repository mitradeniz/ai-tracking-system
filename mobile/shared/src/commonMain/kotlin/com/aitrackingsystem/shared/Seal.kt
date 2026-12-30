package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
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

/** What a project's id looks like (protocol.md). It becomes part of an address. */
internal fun isProjectId(s: String): Boolean = PROJECT.matches(s)

private val JTI = Regex("^[A-Za-z0-9_-]{16,64}$")
private val TYPES = setOf("command", "device.trust", "device.revoke", "project.remove", "auth", "vault.release", "vault.fill", "vault.unlock", "vault.read", "vault.remove")
private val KINDS = setOf("node", "app", "browser", "vault")

internal fun isDeviceId(s: String?): Boolean = s != null && KID.matches(s)

internal fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

internal fun JsonObject.number(name: String): Long? = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

internal fun JsonObject.isTrue(name: String): Boolean = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true

/** Opens and closes with the phone's own keys. Nothing here throws on bad input: it gives null. */
class Sealer(private val crypto: DeviceCrypto, val kid: String) {

    /** The phone's encryption key, to state in a record when it registers. */
    val enc: Jwk = jwkOf(crypto.encPublicKeyX963())

    private fun signedBy(jwk: Jwk, kid: String, sig: String, text: String): Boolean = try {
        KID.matches(kid) && deviceId(jwk) == kid && sig.length == 86 && crypto.verify(x963Of(jwk), text.encodeToByteArray(), Base64Url.decode(sig))
    } catch (e: Exception) {
        false
    }

    /** An envelope's shape, or a record's; nothing about its signature. */
    internal fun shaped(e: Envelope): Boolean =
        e.v == 1 && e.alg == "ES256" && KID.matches(e.kid) && e.payload.isNotEmpty() && e.payload.length <= Protocol.MAX_PAYLOAD_CHARS && e.sig.length == 86 && listOf(e.payload, e.sig).all { t -> runCatching { Base64Url.decode(t) }.isSuccess }

    /** The payload, read without checking the signature: to put envelopes in order, never to act on one. */
    fun peek(e: Envelope): JsonObject? = if (shaped(e)) Payload.read(e.payload)?.takeIf(::says) else null

    private fun says(p: JsonObject): Boolean {
        val body = p["body"] as? JsonObject ?: return false
        if (p.text("typ") !in TYPES || p.text("jti")?.let { JTI.matches(it) } != true || p.number("iat") == null || p.number("exp") == null || p.text("aud").isNullOrEmpty()) return false
        return when (p.text("typ")) {
            "device.revoke" -> body.text("kid")?.let { KID.matches(it) } == true
            "project.remove" -> body.text("project")?.let(::isProjectId) == true
            "device.trust" -> {
                val d = body["device"] as? JsonObject ?: return false
                val strong = d["strong"]
                val jwk = d["jwk"] as? JsonObject ?: return false
                (strong == null || strong is JsonPrimitive && !strong.isString && strong.booleanOrNull != null) && d.text("name") != null && d.text("kind") in KINDS &&
                    // A vault's service has no key that asks for a person, and changes no devices.
                    !(d.text("kind") == "vault" && d.isTrue("strong")) &&
                    d.text("kid") == runCatching { deviceId(Jwk(jwk.text("kty")!!, jwk.text("crv")!!, jwk.text("x")!!, jwk.text("y")!!)) }.getOrNull()
            }
            else -> isVaultBody(p.text("typ"), body)
        }
    }

    /**
     * Checks an envelope in the order of docs/cloud/protocol.md, with the words of packages/core/src/cloud.ts.
     * "stored": an approval or a revocation that the hub kept; it may have expired since.
     */
    fun verify(e: Envelope, jwkOf: (String) -> Jwk?, aud: String, types: List<String>, now: Long, stored: Boolean = false): Checked {
        fun no(why: String) = Checked(null, why)
        if (!shaped(e)) return no("malformed envelope")
        val jwk = jwkOf(e.kid) ?: return no("unknown or untrusted key")
        if (runCatching { deviceId(jwk) }.getOrNull() != e.kid) return no("key does not match its id")
        if (!signedBy(jwk, e.kid, e.sig, Protocol.CONTEXT + e.payload)) return no("bad signature")
        val p = peek(e) ?: return no("malformed payload")
        val (iat, exp) = p.number("iat")!! to p.number("exp")!!
        val typ = p.text("typ")
        return when {
            typ !in types || stored && typ != "device.trust" && typ != "device.revoke" -> no("unexpected type $typ")
            p.text("aud") != aud -> no("not for this device")
            exp < now && !stored -> no("expired")
            // Not a revocation: a clock that is ahead is no reason to go on trusting whoever was taken out.
            iat > now + Protocol.CLOCK_SKEW_MS && !(stored && typ == "device.revoke") -> no("issued in the future")
            exp <= iat || exp - iat > Protocol.MAX_VALIDITY_MS -> no("validity too long")
            else -> Checked(p, null)
        }
    }

    /** A record's body when this key signed it and it is of this type. */
    fun openRecord(record: Envelope?, jwk: Jwk?, typ: String, now: Long): JsonObject? {
        if (record == null || jwk == null || !shaped(record) || !signedBy(jwk, record.kid, record.sig, Protocol.RECORD_CONTEXT + record.payload)) return null
        val p = Payload.read(record.payload) ?: return null
        val iat = p.number("iat") ?: return null
        return if (p.text("typ") != typ || iat > now + Protocol.CLOCK_SKEW_MS) null else p["body"] as? JsonObject
    }

    /** The encryption key a device states in a record that it signed itself. */
    fun encKeyOf(record: Envelope?, jwk: Jwk, now: Long): Jwk? = try {
        openRecord(record, jwk, "device.enc", now)?.get("enc")?.let { json.decodeFromJsonElement<Jwk>(it) }?.also { x963Of(it) }
    } catch (e: Exception) {
        null
    }

    private fun boxInfo(context: String, purpose: String, from: String, to: String, epk: Jwk) = listOf(context, purpose, from, to, epk.x, epk.y).joinToString("\n")

    /** "to" and "agree": whose box it is, and the ECDH with that key; the phone's own, or one of its vault keys (Vault.kt). */
    internal fun openBox(context: String, purpose: String, from: String, box: Box, to: String = kid, agree: (ByteArray) -> ByteArray = crypto::agree): ByteArray? = try {
        val info = boxInfo(context, purpose, from, to, box.epk)
        val nonce = Base64Url.decode(box.n)
        if (nonce.size != 12) null else crypto.aesGcmOpen(Hkdf.key(agree(x963Of(box.epk)), info), nonce, info.encodeToByteArray(), Base64Url.decode(box.c))
    } catch (e: Exception) {
        null
    }

    /** Content closed with AES-256-GCM under a header that says what it is. */
    internal fun openClosed(key: ByteArray, n: String, header: String, c: String): ByteArray? = try {
        crypto.aesGcmOpen(key, Base64Url.decode(n), header.encodeToByteArray(), Base64Url.decode(c))
    } catch (e: Exception) {
        null
    }

    /** The other way: with a nonce of its own, which goes along with it. */
    internal fun close(key: ByteArray, header: (n: String) -> String, plain: ByteArray): ClosedFile {
        val nonce = crypto.random(12)
        val n = Base64Url.encode(nonce)
        return ClosedFile(n, Base64Url.encode(crypto.aesGcmSeal(key, nonce, header(n).encodeToByteArray(), plain)))
    }

    /** Bytes closed for one key: "to" is whose it is, "from" who vouches for it by a signature around it. */
    internal fun closeBox(context: String, purpose: String, from: String, to: String, toKey: Jwk, plain: ByteArray): Box {
        val eph = crypto.ephemeral(x963Of(toKey))
        val epk = jwkOf(eph.publicX963)
        val info = boxInfo(context, purpose, from, to, epk)
        return close(Hkdf.key(eph.shared, info), { info }, plain).let { Box(epk, it.n, it.c) }
    }

    /** JSON closed for one device ("command"): whoever sends it signs around it. */
    fun box(purpose: String, to: String, toEnc: Jwk, value: JsonElement): Box = closeBox("aitrack-box-v1", purpose, kid, to, toEnc, value.toString().encodeToByteArray())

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

    /** The body of a command envelope: closed for the computer it is for. "about": what "project" is the id of; with the vault's service "vault". */
    fun commandBody(to: String, toEnc: Jwk, project: String, action: String, args: JsonObject, about: String = "project"): JsonObject {
        val command = buildJsonObject {
            put(about, project)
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
