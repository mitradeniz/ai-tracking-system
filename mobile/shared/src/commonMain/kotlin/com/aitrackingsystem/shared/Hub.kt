package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

class HubException(val status: Int, message: String) : Exception(message)

@Serializable
data class Registered(val kid: String, val state: String, val pairUntil: Long? = null)

@Serializable
data class HubProject(val id: String, val name: String)

@Serializable
data class DocRev(val rev: Long = 0, val at: Long = 0, val by: String = "", val body: JsonElement? = null)

/** The hub as the phone sees it (docs/cloud/protocol.md). What it says is checked by whoever uses it. */
class Hub(private val baseUrl: String, private val hubId: String, private val signer: EnvelopeSigner, private val sealer: Sealer, private val transport: Transport) {
    private val json = Json { ignoreUnknownKeys = true }
    private var token: String? = null

    private suspend fun call(method: String, path: String, body: JsonElement? = null, auth: Boolean = true): JsonElement {
        var attempt = 0
        while (true) {
            if (auth && token == null) signIn()
            val res = transport.request(method, baseUrl.trimEnd('/') + "/" + path, if (auth) token else null, body?.toString())
            if (res.status == 401 && auth && attempt++ == 0) {
                token = null
                continue
            }
            val parsed = runCatching { json.parseToJsonElement(res.body) }.getOrElse { JsonObject(emptyMap()) }
            if (res.status !in 200..299) throw HubException(res.status, text(parsed, "error") ?: "HTTP ${res.status}")
            return parsed
        }
    }

    private fun text(o: JsonElement?, name: String): String? = ((o as? JsonObject)?.get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun wrapped(name: String, e: Envelope) = buildJsonObject { put(name, json.encodeToJsonElement(Envelope.serializer(), e)) }

    /** Registers this phone; it waits until a computer approves it with the code of the phone's own key. */
    suspend fun register(name: String): Registered = json.decodeFromJsonElement(
        call("POST", "v1/devices", buildJsonObject {
            put("name", name)
            put("kind", "app")
            put("jwk", json.encodeToJsonElement(Jwk.serializer(), signer.jwk))
            val enc = buildJsonObject { put("enc", json.encodeToJsonElement(Jwk.serializer(), sealer.enc)) }
            put("enc", json.encodeToJsonElement(Envelope.serializer(), signer.record("device.enc", enc, nowMillis())))
        }, auth = false),
    )

    suspend fun signIn() {
        val challenge = text(call("POST", "v1/auth/challenge", buildJsonObject { put("kid", signer.kid) }, auth = false), "challenge") ?: throw HubException(502, "no challenge")
        val env = signer.sign("auth", hubId, buildJsonObject { put("challenge", challenge) }, nowMillis(), 30_000)
        token = text(call("POST", "v1/auth/session", wrapped("envelope", env), auth = false), "token") ?: throw HubException(502, "no session")
    }

    /** Takes this phone out: the hub and every computer that trusts it stop taking what its key signs. It cannot come back with this key. */
    suspend fun revokeSelf() {
        call("POST", "v1/devices/revoke", wrapped("envelope", signer.sign("device.revoke", "*", buildJsonObject { put("kid", signer.kid) }, nowMillis())))
    }

    suspend fun projects(): List<HubProject> = json.decodeFromJsonElement(call("GET", "v1/projects").jsonObject.getValue("projects"))

    /** A device that cannot be read is left out: the others still count. */
    suspend fun devices(): List<HubDevice> =
        call("GET", "v1/devices").jsonObject.getValue("devices").jsonArray.mapNotNull { runCatching { json.decodeFromJsonElement<HubDevice>(it) }.getOrNull() }

    suspend fun doc(project: String, name: String): DocRev = json.decodeFromJsonElement(call("GET", "v1/projects/$project/docs/$name"))

    suspend fun grants(project: String): List<Envelope> =
        call("GET", "v1/projects/$project/keys").jsonObject.getValue("grants").jsonArray.mapNotNull { runCatching { json.decodeFromJsonElement<Envelope>(it) }.getOrNull() }

    /** The computer that manages the project now, as the hub says; null when none does: it is off, or not connected. */
    suspend fun lead(project: String): String? = text(call("GET", "v1/projects/$project/leases/lead"), "holder")?.ifEmpty { null }

    /** Sends a command signed by this phone and closed for the computer it is for; returns its id. */
    suspend fun command(to: TrustedDevice, project: String, action: String, args: JsonObject = JsonObject(emptyMap())): String {
        val enc = to.enc ?: throw NoticeException(Say.NotReady)
        val env = signer.sign("command", to.kid, sealer.commandBody(to.kid, enc, project, action, args), nowMillis())
        if (env.payload.length > Protocol.MAX_PAYLOAD_CHARS) throw NoticeException(Say.TooLong)
        return text(call("POST", "v1/commands", wrapped("envelope", env)), "jti") ?: throw HubException(502, "no answer")
    }

    /** How a command went, as the stream would have said it; null: not known (yet). */
    suspend fun result(jti: String): JsonObject? = (call("GET", "v1/commands/$jti") as? JsonObject)?.get("result") as? JsonObject

    /** Puts an image on the hub, closed; what is returned goes in a command. */
    suspend fun putFile(project: String, bytes: ByteArray): FileRef {
        val (ref, closed) = sealer.closeFile(project, bytes)
        call("PUT", "v1/projects/$project/files/${ref.file}", json.encodeToJsonElement(ClosedFile.serializer(), closed))
        return ref
    }

    /** Takes a file a computer put there for this phone: opened, and gone from the hub. */
    suspend fun takeFile(project: String, ref: FileRef): ByteArray? {
        val bytes = sealer.openFile(project, ref, json.decodeFromJsonElement(call("GET", "v1/projects/$project/files/${ref.file}")))
        runCatching { call("DELETE", "v1/projects/$project/files/${ref.file}") }
        return bytes
    }

    /** The stream of the hub's events; returns when the connection ends. */
    suspend fun stream(onEvent: suspend (HubEvent) -> Unit) {
        if (token == null) signIn()
        var opened = false
        try {
            transport.events(baseUrl.trimEnd('/') + "/v1/stream", token!!) { e ->
                opened = true
                onEvent(e)
            }
        } catch (e: Exception) {
            // The hub may not know the session any more (it started anew): the next try signs in.
            if (!opened) token = null
            throw e
        }
        // It may have ended because the session did.
        token = null
    }
}
