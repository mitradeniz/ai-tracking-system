package com.aitrackingsystem.shared

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * The hub refused, or answered with something that is none. Its own words are not kept: nothing of them may come to a screen.
 * "why": of what it says about a vault, only which of the known reasons it is.
 */
class HubException(val status: Int, val why: VaultProblem? = null) : Exception("HTTP $status")

/**
 * Sending a command failed after it was signed. True: the hub says that it did not take it. Else nobody knows whether it went on
 * its way. Neither means that it was not done: only an answer of the computer says how it went.
 */
internal fun saysNotTaken(e: Exception): Boolean = e is HubException && e.status in 400..499 || e is NoticeException

/** How long an answer is waited for after sending a command failed (ms): it may have arrived all the same. */
internal const val UNSURE_MS = 10_000L

/**
 * The parts an answer of the hub may have (values, lists, objects), and one of its events. Read, each part takes many times the
 * room it has as text: nine megabytes of "{}" ended the app. The most that an honest hub has to say within
 * MAX_ANSWER_BYTES is a list of devices, about 50 characters for each part.
 */
internal const val MAX_PARTS = 250_000
internal const val MAX_EVENT_PARTS = 20_000

/** Whether this JSON has more parts than that. Only counted, nothing is read or kept; for what is no JSON the answer means nothing. */
internal fun hasMoreParts(text: String, most: Int): Boolean {
    if (text.length <= most) return false
    var parts = 1
    var quoted = false
    var i = 0
    while (i < text.length) {
        when (text[i]) {
            '"' -> quoted = !quoted
            '\\' -> if (quoted) i++
            ',', '[', '{' -> if (!quoted && ++parts > most) return true
        }
        i++
    }
    return false
}

/**
 * Whether a device is connected, and when it is not, when the hub saw it last ("at"; null: the hub does not know). It is the hub's
 * word and for showing only: nothing is trusted, sent or decided by it, so it is kept apart from the devices themselves.
 */
data class Presence(val on: Boolean, val at: Long? = null)

@Serializable
data class Registered(val kid: String, val state: String, val pairUntil: Long? = null)

/** As many projects as the hub keeps (maxProjects in hub/server). */
const val MAX_PROJECTS = 200

@Serializable
data class DocRev(val rev: Long = 0, val at: Long = 0, val by: String = "", val body: JsonElement? = null)

/**
 * How far this phone's clock is ahead of the hub's (ms; behind: less than 0), when the hub made an answer at "at" by its clock
 * and the phone asked for it at "asked" and had it at "now" by its own. How long the way took does not count: 0 when "at"
 * can be right. "at" has whole seconds.
 */
internal fun clockOff(at: Long, asked: Long, now: Long): Long = if (at + 1_000 < asked) asked - at - 1_000 else if (at > now) now - at else 0

/** What the hub says of a vault: the number of its newest roster, and the place of its last change. */
@Serializable
data class VaultNews(val vault: String, val roster: Long, val seq: Long)

class VaultRosters(val rosters: List<Envelope>, val last: Long, val kit: Long?)

/**
 * The hub as the phone sees it (docs/cloud/protocol.md). What it says is checked by whoever uses it. "clock" is told with
 * each answer how far this phone's clock is off (clockOff).
 */
class Hub(private val baseUrl: String, private val hubId: String, private val signer: HubSigner, private val sealer: Sealer, private val transport: Transport, private val clock: (Long) -> Unit = {}) {
    private val json = Json { ignoreUnknownKeys = true }
    private var token: String? = null

    private suspend fun call(method: String, path: String, body: JsonElement? = null, auth: Boolean = true, again: Boolean = true): JsonElement {
        var attempt = 0
        while (true) {
            if (auth && token == null) signIn()
            val asked = nowMillis()
            val res = transport.request(method, baseUrl.trimEnd('/') + "/" + path, if (auth) token else null, body?.toString())
            res.at?.let { clock(clockOff(it, asked, nowMillis())) }
            if (res.status == 401 && auth && again && attempt++ == 0) {
                token = null
                continue
            }
            if (hasMoreParts(res.body, MAX_PARTS)) throw HubException(413)
            val parsed = runCatching { json.parseToJsonElement(res.body) }.getOrElse { JsonObject(emptyMap()) }
            if (res.status !in 200..299) throw HubException(res.status, text(parsed, "why")?.let { w -> VaultProblem.entries.find { it.word == w } })
            return parsed
        }
    }

    private fun text(o: JsonElement?, name: String): String? = ((o as? JsonObject)?.get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun wrapped(name: String, e: Envelope) = buildJsonObject { put(name, json.encodeToJsonElement(Envelope.serializer(), e)) }

    /** The phone's encryption key, stated by the key that registers. */
    suspend fun encRecord(): Envelope =
        signer.statement("device.enc", buildJsonObject { put("enc", json.encodeToJsonElement(Jwk.serializer(), sealer.enc)) }, nowMillis(), Confirm.SetUp)

    /** Registers this phone's key; it waits until a computer approves it with the code of that key. "enc": a record made before. */
    suspend fun register(name: String, enc: Envelope? = null): Registered {
        val record = enc ?: encRecord()
        return json.decodeFromJsonElement(
            call("POST", "v1/devices", buildJsonObject {
                put("name", name)
                put("kind", "app")
                put("jwk", json.encodeToJsonElement(Jwk.serializer(), signer.jwk))
                put("enc", json.encodeToJsonElement(Envelope.serializer(), record))
                if (signer.strong) put("strong", true)
            }, auth = false),
        )
    }

    suspend fun signIn() {
        val challenge = text(call("POST", "v1/auth/challenge", buildJsonObject { put("kid", signer.kid) }, auth = false), "challenge") ?: throw HubException(502)
        val env = signer.envelope("auth", hubId, buildJsonObject { put("challenge", challenge) }, nowMillis(), Confirm.SignIn)
        token = text(call("POST", "v1/auth/session", wrapped("envelope", env), auth = false), "token") ?: throw HubException(502)
    }

    // --- the vault (docs/cloud/vault.md) ---------------------------------------------------------
    // Everything here is closed or signed by a phone already; whether it counts, the phone finds out for itself (VaultBook.kt).

    /** The vaults the hub has for this phone; null: it is an older hub, which has none for anybody. */
    suspend fun vaults(): List<VaultNews>? = try {
        list(call("GET", "v1/vaults"), "vaults").mapNotNull { runCatching { json.decodeFromJsonElement<VaultNews>(it) }.getOrNull() }
    } catch (e: HubException) {
        if (e.status == 404) null else throw e
    }

    /** The rosters after number "after", the newest number, and when somebody read the vault with the recovery kit last. */
    suspend fun vaultRosters(vault: String, after: Long): VaultRosters =
        call("GET", "v1/vaults/$vault/rosters?after=$after").let { r -> VaultRosters(envelopes(r, "rosters"), (r as? JsonObject)?.number("last") ?: 0, (r as? JsonObject)?.number("kit")) }

    /** The changes after "after", each with its place, and the last place. */
    suspend fun vaultChanges(vault: String, after: Long): Pair<List<Pair<Long, Envelope>>, Long> = call("GET", "v1/vaults/$vault/changes?after=$after").let { r ->
        list(r, "changes").mapNotNull { c -> runCatching { (c as JsonObject).number("seq")!! to json.decodeFromJsonElement<Envelope>(c.getValue("record")) }.getOrNull() } to ((r as? JsonObject)?.number("last") ?: 0)
    }

    /** The text of an item; null: the hub has none by that name (it was replaced meanwhile, or the hub lost it). */
    suspend fun vaultBody(vault: String, ver: String): String? = try {
        text(call("GET", "v1/vaults/$vault/bodies/$ver"), "text")
    } catch (e: HubException) {
        if (e.status == 404) null else throw e
    }

    /** "vault" null: the first of them begins one. */
    suspend fun putRosters(vault: String?, rosters: List<Envelope>) {
        call("POST", if (vault == null) "v1/vaults" else "v1/vaults/$vault/rosters", buildJsonObject { put("rosters", JsonArray(rosters.map { json.encodeToJsonElement(Envelope.serializer(), it) })) })
    }

    /** Returns its place. "again": it was taken once, by this hub before it lost it, or by another. */
    suspend fun putChange(vault: String, record: Envelope, bodies: Map<String, String>, again: Boolean = false): Long {
        val said = call("POST", "v1/vaults/$vault/changes", buildJsonObject {
            put("record", json.encodeToJsonElement(Envelope.serializer(), record))
            put("bodies", JsonArray(bodies.map { (ver, text) -> buildJsonObject { put("ver", ver); put("text", text) } }))
            if (again) put("again", true)
        })
        return (said as? JsonObject)?.number("seq") ?: throw HubException(502)
    }

    /** Says for ten minutes that this phone wants into a vault: what its strong key signed. */
    suspend fun putJoin(record: Envelope) {
        call("POST", "v1/vaults/joins", wrapped("record", record))
    }

    /** Those who want into a vault now, each with what it signed itself. Whose code the person typed is found by whoever asks. */
    suspend fun vaultJoins(): List<Envelope> = envelopes(call("GET", "v1/vaults/joins"), "records")

    /** Sends the vault's service a command. It is closed for the key that the vault's roster names, whatever the hub says of it. Returns its id. */
    suspend fun vaultCommand(to: VaultMember, vault: String, action: String, args: JsonObject = JsonObject(emptyMap())): String {
        open()
        val env = signer.envelope("command", to.kid, sealer.commandBody(to.kid, to.open.key, vault, action, args, about = "vault"), nowMillis())
        call("POST", "v1/commands", wrapped("envelope", env))
        return Payload.read(env.payload)!!.text("jti")!!
    }

    /** Shows the hub the recovery kit: this phone may read the vault for 15 minutes. "sign": with the kit's key. */
    suspend fun readWithKit(vault: String, sign: (typ: String, aud: String, body: JsonObject) -> Envelope) {
        call("POST", "v1/vaults/$vault/read", wrapped("envelope", sign("vault.read", hubId, buildJsonObject { put("vault", vault) })))
    }

    private fun list(o: JsonElement?, name: String): List<JsonElement> = (o as? JsonObject)?.get(name) as? JsonArray ?: emptyList()
    private fun envelopes(o: JsonElement?, name: String) = list(o, name).mapNotNull { runCatching { json.decodeFromJsonElement<Envelope>(it) }.getOrNull() }

    /** Signs in when there is no session yet: before something else is signed, whose time would run meanwhile. */
    suspend fun open() {
        if (token == null) signIn()
    }

    /** Takes this phone out: the hub and every computer that trusts it stop taking what its key signs. It cannot come back with this key. */
    suspend fun revokeSelf(what: Confirm = Confirm.TurnOff()) {
        revoke(signer.kid, what)
    }

    /**
     * Takes a device out, and the hub takes those with it that it let in. Of others the hub and the computers take it only from a
     * computer or a key that asks for the person. NobodyLeft: the hub took nobody out, as none that can approve others would be left.
     * Returns all that are out now, as the hub says.
     */
    suspend fun revoke(kid: String, what: Confirm): Set<String> {
        val said = aboutDevices("revoke", signer.envelope("device.revoke", "*", buildJsonObject { put("kid", kid) }, nowMillis(), what))
        return ((said as? JsonObject)?.get("revoked") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.content }.toSet() + kid
    }

    /** Lets a device in that waits. What stands here about it is the word of the person who read its code. The same rule as for revoke. */
    suspend fun approve(device: Newcomer, what: Confirm) {
        val body = buildJsonObject {
            put("device", buildJsonObject {
                put("kid", device.kid)
                put("name", device.name)
                put("kind", device.kind)
                put("jwk", json.encodeToJsonElement(Jwk.serializer(), device.jwk))
                if (device.strong) put("strong", true)
            })
        }
        aboutDevices("approve", signer.envelope("device.trust", "*", body, nowMillis(), what))
    }

    /**
     * Sends what is signed about a device. When that fails after the person has confirmed it, only the hub says that it was not
     * taken, and the signature is out of the phone's hands: that is not said as a fact.
     */
    private suspend fun aboutDevices(path: String, signed: Envelope): JsonElement = try {
        call("POST", "v1/devices/$path", wrapped("envelope", signed))
    } catch (e: CancellationException) {
        throw e
    } catch (e: KeyGone) {
        throw e
    } catch (e: Exception) {
        throw if (e is HubException && e.status == 409 && path == "revoke") NoticeException(Say.NobodyLeft) else if (signer.strong) NoticeException(Say.DevicesUnsure) else e
    }

    /** Their ids, as the hub lists them: only what is one, each once, and no more than the hub itself keeps. */
    suspend fun projects(): List<String> =
        call("GET", "v1/projects").jsonObject.getValue("projects").jsonArray.mapNotNull { text(it, "id")?.takeIf(::isProjectId) }.distinct().take(MAX_PROJECTS)

    /**
     * Deletes a project with all the hub has of it. The hub takes it only from a computer or a key that asks for the person, and not
     * while a computer it lets in still has something there. One that it does not know is gone already.
     */
    suspend fun removeProject(id: String, what: Confirm) {
        val signed = signer.envelope("project.remove", hubId, buildJsonObject { put("project", id) }, nowMillis(), what)
        try {
            call("POST", "v1/projects/remove", wrapped("envelope", signed))
        } catch (e: HubException) {
            when (e.status) {
                404 -> {}
                405 -> throw NoticeException(Say.HubOld)
                409 -> throw NoticeException(Say.ProjectShared)
                else -> throw e
            }
        }
    }

    /** A device that cannot be read is left out: the others still count. */
    suspend fun devices(): List<HubDevice> =
        call("GET", "v1/devices").jsonObject.getValue("devices").jsonArray.mapNotNull { runCatching { json.decodeFromJsonElement<HubDevice>(it) }.getOrNull() }

    /** Of each device by its id, whether it is connected. A device of which the hub says nothing is left out; an older hub says it of none. */
    suspend fun presence(): Map<String, Presence> =
        call("GET", "v1/devices").jsonObject.getValue("devices").jsonArray.mapNotNull { d ->
            runCatching {
                val o = d.jsonObject
                val on = o.getValue("online").jsonPrimitive.let { if (it.isString) null else it.booleanOrNull }!!
                o.getValue("kid").jsonPrimitive.content to Presence(on, if (on) null else (o["seenAt"] as? JsonPrimitive)?.longOrNull?.takeIf { it > 0 })
            }.getOrNull()
        }.toMap()

    /** What the computers said last to this phone of how they are doing; null: the hub is from before this. */
    suspend fun statuses(): List<Envelope>? = try {
        call("GET", "v1/status").jsonObject.getValue("records").jsonArray.mapNotNull { runCatching { json.decodeFromJsonElement<Envelope>(it) }.getOrNull() }
    } catch (e: HubException) {
        if (e.status == 404 || e.status == 405) null else throw e
    }

    suspend fun doc(project: String, name: String): DocRev = json.decodeFromJsonElement(call("GET", "v1/projects/$project/docs/$name"))

    suspend fun grants(project: String): List<Envelope> =
        call("GET", "v1/projects/$project/keys").jsonObject.getValue("grants").jsonArray.mapNotNull { runCatching { json.decodeFromJsonElement<Envelope>(it) }.getOrNull() }

    /** The computer that manages the project now, as the hub says; null when none does: it is off, or not connected. */
    suspend fun lead(project: String): String? = text(call("GET", "v1/projects/$project/leases/lead"), "holder")?.ifEmpty { null }

    /**
     * Sends a command signed by this phone and closed for the computer it is for. Its id is the one this phone
     * signed: an answer to another command must not pass for one to this, whatever id the hub says back. "first": done once this is
     * signed and before it goes. "uploads": that puts images on the hub, so what is signed holds longer. "signed" gets the id before
     * the command leaves the phone: whatever happens on the way then, its answer is known as one.
     */
    suspend fun command(to: TrustedDevice, project: String, action: String, args: JsonObject = JsonObject(emptyMap()), what: Confirm? = null, uploads: Boolean = false, first: (suspend () -> Unit)? = null, signed: suspend (jti: String) -> Unit = {}) {
        val enc = to.enc ?: throw NoticeException(Say.NotReady)
        // What fails here has sent nothing.
        open()
        val made = nowMillis()
        val env = signer.envelope("command", to.kid, sealer.commandBody(to.kid, enc, project, action, args), made, what, uploads)
        if (env.payload.length > Protocol.MAX_PAYLOAD_CHARS) throw NoticeException(Say.TooLong)
        if (first != null) {
            first()
            if (uploads && nowMillis() - made >= Protocol.MAX_VALIDITY_MS) throw NoticeException(Say.TooSlow)
        }
        signed(Payload.read(env.payload)!!.text("jti")!!)
        call("POST", "v1/commands", wrapped("envelope", env))
    }

    /**
     * How a command went, as the stream would have said it; null: not known (yet). The key that asks for the person does not sign in
     * for this: they would be asked for a fingerprint only to hear an answer.
     */
    suspend fun result(jti: String): JsonObject? = if (signer.strong && token == null) throw HubException(401) else (call("GET", "v1/commands/$jti", again = !signer.strong) as? JsonObject)?.get("result") as? JsonObject

    /**
     * Whether a command that was refused as wrong is one that the hub has. When its first answer is lost on the way, the phone's
     * network library sends the same request again by itself, and the hub refuses the second one: it takes an id only once.
     * When that cannot be asked either it is not known, so not said to be refused.
     */
    suspend fun tookIt(refused: Exception, jti: String): Boolean = refused is HubException && refused.status == 400 && try {
        result(jti)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: HubException) {
        e.status >= 500
    } catch (e: Exception) {
        true
    }

    /** Puts an image on the hub, closed; what is returned goes in a command. */
    suspend fun putFile(project: String, bytes: ByteArray): FileRef = closeFile(project, bytes).let { (ref, closed) -> ref.also { putFile(project, it, closed) } }

    /** Only closes it: where it will be can be signed before anything leaves the phone. */
    fun closeFile(project: String, bytes: ByteArray): Pair<FileRef, ClosedFile> = sealer.closeFile(project, bytes)

    suspend fun putFile(project: String, ref: FileRef, closed: ClosedFile) {
        call("PUT", "v1/projects/$project/files/${ref.file}", json.encodeToJsonElement(ClosedFile.serializer(), closed))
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
        val asked = nowMillis()
        try {
            transport.events(baseUrl.trimEnd('/') + "/v1/stream", token!!) { e ->
                opened = true
                if (hasMoreParts(e.data, MAX_EVENT_PARTS)) throw HubException(413)
                if (e.name == "hello") runCatching { json.parseToJsonElement(e.data).jsonObject["at"]?.jsonPrimitive?.longOrNull }.getOrNull()?.let { clock(clockOff(it, asked, nowMillis())) }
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
