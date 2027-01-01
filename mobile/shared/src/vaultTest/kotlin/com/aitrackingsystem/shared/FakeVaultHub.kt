// The screens' tests of another module use this too, and there the engine's inner parts are out of sight otherwise.
@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

package com.aitrackingsystem.shared

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** What the hub has. It takes what VaultBook takes, by the newest roster, and keeps no body that was replaced. */
class FakeVaultHub(crypto: DeviceCrypto) : Transport {
    inner class Kept(val book: VaultBook) {
        val seqs = CopyOnWriteArrayList<Envelope>()
        val bodies = ConcurrentHashMap<String, String>()
        val replaced = ConcurrentHashMap.newKeySet<String>()
        @Volatile var readers = setOf<String>()
        @Volatile var kit: Long? = null
    }
    val vaults = ConcurrentHashMap<String, Kept>()
    private val sealer = Sealer(crypto, "d_AAAAAAAAAAAAAAAAAAAAAA")
    val reader = VaultReader(sealer)
    @Volatile var down = false
    @Volatile var old = false
    /** Changes an answer on its way (an untrue hub). */
    @Volatile var lies: (String, JsonObject) -> JsonObject = { _, o -> o }
    /** Asked before each request that changes something: true, and it gets lost after it was done. */
    @Volatile var loses: (String) -> Boolean = { false }
    val sent = CopyOnWriteArrayList<String>()
    /** What happens while a request is on its way here, and while its answer is on its way back: its method, its path and who asks. */
    @Volatile var going: suspend (String, String, String) -> Unit = { _, _, _ -> }
    @Volatile var coming: suspend (String, String, String) -> Unit = { _, _, _ -> }
    val joins = CopyOnWriteArrayList<Envelope>()

    /** What the vault's service says to a command that came for it; null: nothing. */
    @Volatile var service: (Envelope) -> Envelope? = { null }
    private val said = ConcurrentHashMap<String, JsonObject>()

    fun new() = VaultBook(reader)
    private fun no(status: Int, why: VaultProblem? = null) = HttpAnswer(status, buildJsonObject { put("error", "no"); why?.let { put("why", it.word) } }.toString())
    private fun records(o: JsonObject, name: String) = o.getValue(name).jsonArray.map { Json.decodeFromJsonElement<Envelope>(it) }
    private fun e(e: Envelope) = Json.encodeToJsonElement(Envelope.serializer(), e)

    override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) = Unit

    @Synchronized private fun answer(method: String, path: String, kid: String, body: JsonObject): HttpAnswer {
        val now = nowMillis()
        fun member(k: Kept) = k.book.newest.body.members.find { m -> m.role == "phone" && (m.kid == kid || deviceId(m.day!!) == kid) }
        if (path == "v1/vaults" && method == "GET") return HttpAnswer(200, buildJsonObject {
            put("vaults", buildJsonArray { for ((id, k) in vaults) if (member(k) != null) add(buildJsonObject { put("vault", id); put("roster", k.book.newest.body.n); put("seq", k.seqs.size) }) })
        }.toString())
        val id = path.removePrefix("v1/vaults").removePrefix("/").substringBefore('/').ifEmpty { null }
        val what = path.substringAfter("$id/", "").substringBefore('?')
        if (method == "POST" && (id == null || what == "rosters")) {
            val all = records(body, "rosters")
            val name = id ?: new().also { b -> b.take(all.first(), now)?.let { return no(400, it) } }.newest.vault
            val k = vaults[name]
            val next = new()
            for (r in k?.book?.rosterRecords.orEmpty()) next.take(r, now)
            for (r in all) next.take(r, now)?.let { return no(if (it == VaultProblem.ORDER) 409 else 400, it) }
            for (g in next.newest.body.gone) if ((k?.book?.place(g.kid)?.n ?: 0) > g.last) return no(409, VaultProblem.LATE)
            val made = Kept(next)
            if (member(made) == null && (k == null || member(k) == null)) return no(404)
            for (c in k?.seqs.orEmpty()) { next.change(c, now); made.seqs += c }
            k?.let { made.bodies.putAll(it.bodies); made.replaced.addAll(it.replaced); made.kit = it.kit }
            vaults[name] = made
            return HttpAnswer(200, "{}")
        }
        val k = vaults[id] ?: return no(404)
        if (what == "read") {
            val env = Json.decodeFromJsonElement<Envelope>(body.getValue("envelope"))
            val kit = k.book.newest.member(env.kid)?.takeIf { it.role == "kit" } ?: return no(403)
            if (sealer.verify(env, { kit.jwk }, "hub", listOf("vault.read"), now).payload == null) return no(403)
            k.readers += kid
            k.kit = now
            return HttpAnswer(200, "{}")
        }
        if (member(k) == null && kid !in k.readers) return no(404)
        val after = path.substringAfter("after=", "0").toLong()
        return when {
            what == "rosters" -> HttpAnswer(200, buildJsonObject {
                put("rosters", JsonArray(k.book.rosters.zip(k.book.rosterRecords).filter { it.first.body.n > after }.take(2).map { e(it.second) }))
                put("last", k.book.newest.body.n)
                k.kit?.let { put("kit", it) }
            }.toString())
            what == "changes" && method == "GET" -> HttpAnswer(200, buildJsonObject {
                // In small pages.
                put("changes", buildJsonArray { for (n in after until minOf(after + 3, k.seqs.size.toLong())) add(buildJsonObject { put("seq", n + 1); put("record", e(k.seqs[n.toInt()])) }) })
                put("last", k.seqs.size)
            }.toString())
            what == "changes" -> {
                val record = Json.decodeFromJsonElement<Envelope>(body.getValue("record"))
                val again = "again" in body
                if (!again && record.kid != member(k)?.kid) return no(403, VaultProblem.SIGNER)
                if (k.book.has(record)) return HttpAnswer(200, """{"seq":${k.seqs.indexOf(record) + 1}}""")
                // Tried on a copy: all of it or nothing.
                val copy = new().also { b -> k.book.rosterRecords.forEach { b.take(it, now) }; k.seqs.forEach { b.change(it, now) } }
                copy.change(record, now)?.let { return no(if (it == VaultProblem.ORDER || it == VaultProblem.ROSTER) 409 else 400, it) }
                val c = copy.changes.last()
                if (!again && c.body.roster != k.book.newest.hash) return no(409, VaultProblem.ROSTER)
                val texts = body.getValue("bodies").jsonArray.associate { it.jsonObject.getValue("ver").jsonPrimitive.content to it.jsonObject.getValue("text").jsonPrimitive.content }
                val named = c.body.items.mapNotNull { it.ver }.toSet()
                if (texts.keys - named != emptySet<String>() || (!again && named != texts.keys)) return no(400)
                val roster = k.book.rosters.first { it.hash == c.body.roster }
                for (i in c.body.items) i.ver?.let { v -> texts[v]?.let { t -> reader.item(t, v, i.item, roster).error?.let { return no(400, it) } } }
                k.book.change(record, now)
                k.seqs += record
                k.bodies.putAll(texts)
                k.replaced += c.body.items.flatMap { it.over }
                k.replaced.forEach { k.bodies.remove(it) }
                HttpAnswer(200, """{"seq":${k.seqs.size}}""")
            }
            what.startsWith("bodies/") -> k.bodies[what.removePrefix("bodies/")]?.let { HttpAnswer(200, buildJsonObject { put("text", it) }.toString()) } ?: no(404)
            else -> no(404)
        }
    }

    override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer {
        if (down) throw java.io.IOException("no connection")
        val path = url.removePrefix("https://hub/")
        body?.let { sent += it }
        val o = body?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
        if (path == "v1/auth/challenge") return HttpAnswer(200, """{"challenge":"c"}""")
        if (path == "v1/auth/session") return HttpAnswer(200, """{"token":"${Json.decodeFromJsonElement<Envelope>(o.getValue("envelope")).kid}"}""")
        if (old) return no(404)
        if (path == "v1/vaults/joins" && method == "POST") {
            val e = Json.decodeFromJsonElement<Envelope>(o.getValue("record"))
            reader.join(e, nowMillis()).error?.let { return no(400, it) }
            if (body!!.length > 32 * 1024) return no(400)
            joins.removeIf { it.kid == e.kid }
            joins += e
            return HttpAnswer(200, "{}")
        }
        if (path == "v1/vaults/joins") return HttpAnswer(200, buildJsonObject { put("records", JsonArray(joins.map(::e))) }.toString())
        if (path == "v1/commands") {
            val env = Json.decodeFromJsonElement<Envelope>(o.getValue("envelope"))
            val jti = Payload.read(env.payload)!!.text("jti")!!
            said[jti] = buildJsonObject {
                put("jti", jti)
                service(env)?.let { put("result", buildJsonObject { put("jti", jti); put("record", e(it)) }) }
            }
            return HttpAnswer(200, """{"jti":"$jti"}""")
        }
        if (path.startsWith("v1/commands/")) return said[path.removePrefix("v1/commands/")]?.let { HttpAnswer(200, it.toString()) } ?: no(404)
        going(method, path, token!!)
        val a = answer(method, path, token, o)
        coming(method, path, token)
        if (method == "POST" && loses(path)) throw java.io.IOException("the answer was lost")
        return if (a.status == 200) HttpAnswer(200, lies(path, Json.parseToJsonElement(a.body).jsonObject).toString()) else a
    }
}
