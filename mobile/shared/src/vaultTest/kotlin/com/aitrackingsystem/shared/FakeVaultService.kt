// The screens' tests of another module use this too, and there the engine's inner parts are out of sight otherwise.
@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

package com.aitrackingsystem.shared

import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * The vault's service on a Mac, as far as a phone meets it, by docs/cloud/vault.md and with that page's own words for what each box is
 * closed for. It reads the vault from the hub's own copy and takes from a phone what the real one takes. "enc": a phone's key for boxes.
 */
class FakeVaultService(private val crypto: DeviceCrypto, private val hub: FakeVaultHub, private val enc: Jwk) {
    val key = crypto.looseKey()
    val open = crypto.looseKey()
    val jwk = jwkOf(key.publicX963)
    val kid = deviceId(jwk)
    private val sealer = Sealer(crypto, kid)

    /** What it was told, and what it answers instead of what is right (null: nothing). */
    val heard = CopyOnWriteArrayList<String>()
    @Volatile var says: (action: String) -> String? = { "right" }
    /** The secrets that were let go, with how often each may be used. */
    val got = CopyOnWriteArrayList<Pair<String, Long>>()
    val locks = CopyOnWriteArrayList<Boolean>()
    /** What went into the browser's forms, each as it was in its box; and the offers that a phone kept. */
    val filled = CopyOnWriteArrayList<JsonObject>()
    val saved = CopyOnWriteArrayList<String>()

    private class Asked(val epk: LooseKey, val q: JsonObject)
    private val waits = java.util.concurrent.ConcurrentHashMap<String, Asked>()

    init {
        hub.service = ::answer
    }

    private fun signed(context: String, by: LooseKey, payload: String) = Envelope(kid = deviceId(jwkOf(by.publicX963)), payload = payload, sig = signatureText(crypto.looseSign(by.half, (context + payload).encodeToByteArray())))
    fun record(typ: String, body: JsonObject, by: LooseKey = key) = signed(Protocol.RECORD_CONTEXT, by, recordPayload(typ, body, nowMillis()))
    private fun jwkJson(k: LooseKey) = Json.encodeToJsonElement(Jwk.serializer(), jwkOf(k.publicX963))

    /** It wants in: the code that the person types on the phone. */
    fun join(role: String = "service"): String {
        val e = record("vault.join", buildJsonObject {
            put("v", 1)
            put("role", role)
            put("jwk", jwkJson(key))
            putJsonObject("open") { put("alg", "p256"); put("key", jwkJson(open)) }
        })
        hub.joins += e
        return VaultReader(sealer).code(e)
    }

    private val kept get() = hub.vaults.values.single()

    /** What its card says of the only item it can open; null: there is none. */
    fun card(): JsonObject? = cards().singleOrNull()?.second
    fun cards(): List<Triple<VaultItem, JsonObject, String>> = kept.book.items.flatMap { kept.book.counting(it) }.mapNotNull { v ->
        val b = Json.decodeFromJsonElement<VaultItem>(Payload.read(kept.bodies[v.ver] ?: return@mapNotNull null)!!)
        val c = b.card.find { it.to == kid } ?: return@mapNotNull null
        val plain = sealer.openBox("aitrack-vault-wrap-v1", "${kept.book.newest.vault}\n${b.item}\ncard", c.by, c.box) { crypto.looseAgree(open.half, it) } ?: error("a card that does not open")
        require(plain.size % 256 == 0)
        Triple(b, JsonObject(Json.parseToJsonElement(plain.decodeToString()).jsonObject - "fill"), v.ver)
    }

    /** A question for the item that is open, as a chat asked for it. "over": what is different in it. */
    fun question(method: String = "GET", path: String = "/v1/things", count: Int = 1, over: Map<String, JsonElement?> = emptyMap()): String {
        val (item, card, ver) = cards().single()
        val epk = crypto.looseKey()
        val now = nowMillis()
        val q = buildJsonObject {
            put("v", 1); put("vault", kept.book.newest.vault); put("roster", kept.book.newest.body.n); put("item", item.item); put("ver", ver); put("part", card.getValue("part"))
            put("use", "api"); put("host", "api.example.com"); put("method", method); put("path", path)
            putJsonObject("scope") { put("count", count); put("seconds", 120) }
            putJsonObject("by") { put("project", "landing-page"); put("chat", "writer"); put("task", "LP-3") }
            put("why", "I need the list of things."); put("epk", jwkJson(epk)); put("at", now); put("until", now + 12 * 3_600_000L)
        }
        val all = JsonObject((q + over.filterValues { it != null }.mapValues { it.value!! }) - over.filterValues { it == null }.keys)
        return Base64Url.encode(all.toString().encodeToByteArray()).also { waits[vaultHash(it)] = Asked(epk, all) }
    }

    /** A command of its for a phone. "by": who signs it. */
    fun command(to: String, action: String, args: JsonObject, by: LooseKey = key, vault: String = kept.book.newest.vault): Envelope {
        val from = Sealer(crypto, deviceId(jwkOf(by.publicX963)))
        return signed(Protocol.CONTEXT, by, envelopePayload(crypto, "command", to, from.commandBody(to, enc, vault, action, args, about = "vault"), nowMillis(), Protocol.MAX_VALIDITY_MS))
    }

    /** The browser asks for a form of this page. "over": what is different in the question. */
    fun form(host: String = "shop.example.com", over: Map<String, JsonElement?> = emptyMap()): String {
        val epk = crypto.looseKey()
        return browser("fill", host, 120_000, mapOf("epk" to jwkJson(epk)) + over).let { (text, all) -> text.also { waits[vaultHash(it)] = Asked(epk, all) } }
    }

    private var asked = 0L

    private fun browser(use: String, host: String, long: Long, over: Map<String, JsonElement?>): Pair<String, JsonObject> {
        // Two offers of one millisecond would be the same question, as nothing else in them is new.
        val now = nowMillis().coerceAtLeast(asked + 1).also { asked = it }
        val q = buildJsonObject { put("v", 1); put("vault", kept.book.newest.vault); put("roster", kept.book.newest.body.n); put("use", use); put("host", host); put("at", now); put("until", now + long) }
        val all = JsonObject((q + over.filterValues { it != null }.mapValues { it.value!! }) - over.filterValues { it == null }.keys)
        return Base64Url.encode(all.toString().encodeToByteArray()) to all
    }

    /** What the arguments of "vault.offer" are, for each phone's own key. "value": what is in the box, "purpose": for what it is closed. */
    fun offer(phone: String, account: String = "me@example.com", secret: String = "made-up-new-1", host: String = "shop.example.com", over: Map<String, JsonElement?> = emptyMap(), value: Map<String, String> = emptyMap(), purpose: String = "save"): Pair<String, JsonObject> {
        val (text, all) = browser("save", host, 600_000, over)
        val req = vaultHash(text)
        waits[req] = Asked(open, all)
        val m = kept.book.newest.member(phone)!!
        fun plain(fill: String) = JsonObject(mapOf("account" to JsonPrimitive(account), "secret" to JsonPrimitive(secret)) + value.mapValues { JsonPrimitive(it.value) } + ("fill" to JsonPrimitive(fill))).toString().encodeToByteArray()
        val box = sealer.closeBox("aitrack-vault-offer-v1", "${kept.book.newest.vault}\n$req\n$purpose", kid, m.kid, m.open.key, plain("-".repeat((256 - plain("").size % 256) % 256)))
        return req to buildJsonObject { put("offer", text); put("box", Json.encodeToJsonElement(Box.serializer(), box)) }
    }

    fun idOf(ask: String) = vaultHash(ask)
    fun request(to: String, ask: String, by: LooseKey = key) = command(to, "vault.request", buildJsonObject { put("ask", ask) }, by)
    fun settled(to: String, req: String, state: String = "denied") = command(to, "vault.settled", buildJsonObject { put("req", req); put("state", state) })

    /** A site's answer had a piece of this item's key in it. Signed anew each time, as the service does it every few minutes. */
    fun held(to: String, req: String, item: String) = command(to, "vault.settled", buildJsonObject { put("req", req); put("state", "held"); put("item", item) })

    private fun answer(e: Envelope): Envelope? {
        val phone = kept.book.newest.body.members.find { m -> m.day?.let(::deviceId) == e.kid } ?: error("not a phone of the vault")
        val said = sealer.verify(e, { phone.day }, kid, listOf("command"), nowMillis()).payload ?: error("a command that does not count")
        val box = Json.decodeFromJsonElement<Box>(said.getValue("body").jsonObject.getValue("box"))
        val c = Json.parseToJsonElement(sealer.openBox("aitrack-box-v1", "command", e.kid, box) { crypto.looseAgree(open.half, it) }!!.decodeToString()).jsonObject
        require(c.keys - "args" == setOf("vault", "action") && c.getValue("vault").jsonPrimitive.content == kept.book.newest.vault)
        val action = c.getValue("action").jsonPrimitive.content
        val args = c["args"]?.jsonObject ?: JsonObject(emptyMap())
        heard += action
        val word = says(action) ?: return null
        val code = if (word != "right") word else act(action, args, phone)
        val result = buildJsonObject {
            put("ok", code == null)
            code?.let { put("code", it) }
            put("detail", "")
        }
        val jti = said.text("jti")!!
        return record("result", buildJsonObject { put("cmd", jti); put("box", Json.encodeToJsonElement(Box.serializer(), sealer.box("result:$jti", e.kid, enc, result))) })
    }

    /** Null: it is done. */
    private fun act(action: String, args: JsonObject, phone: VaultMember): String? {
        when (action) {
            "vault.lock" -> { require(args.isEmpty()); locks += true }
            "vault.deny" -> { require(args.keys == setOf("req")); waits.remove(args.text("req")) ?: return "gone" }
            "vault.unlock" -> {
                val env = Json.decodeFromJsonElement<Envelope>(args.getValue("envelope"))
                sealer.verify(env, { k -> phone.jwk.takeIf { deviceId(it) == k } }, kid, listOf("vault.unlock"), nowMillis()).payload ?: return "refused"
                locks += false
            }
            "vault.saved" -> { require(args.keys == setOf("req")); waits.remove(args.text("req")) ?: return "gone"; saved += args.text("req")!! }
            "vault.answer" -> {
                val env = Json.decodeFromJsonElement<Envelope>(args.getValue("envelope"))
                if (Payload.read(env.payload)?.text("typ") == "vault.fill") return fill(env, phone)
                val b = sealer.verify(env, { k -> phone.release!!.takeIf { deviceId(it) == k } }, kid, listOf("vault.release"), nowMillis()).payload?.getValue("body")?.jsonObject ?: return "refused"
                val req = b.text("req")!!
                val a = waits.remove(req) ?: return "gone"
                for (n in listOf("vault", "item", "ver", "part")) if (b[n] != a.q[n]) return "refused"
                val scope = b.getValue("scope").jsonObject
                val asked = a.q.getValue("scope").jsonObject
                if (scope.number("count")!! > asked.number("count")!! || scope.number("seconds")!! > asked.number("seconds")!!) return "refused"
                val key = sealer.openBox("aitrack-vault-release-v1", "${b.text("vault")}\n$req\n${b.text("part")}", phone.kid, Json.decodeFromJsonElement(b.getValue("box"))) { crypto.looseAgree(a.epk.half, it) } ?: return "refused"
                val item = cards().first { it.first.item == b.text("item") }.first
                val secret = VaultReader(sealer).part(b.text("vault")!!, item.item, item.parts.first { it.id == b.text("part") }, key)!!
                got += secret.text("secret")!! to scope.number("count")!!
            }
            else -> error("not for the service: $action")
        }
        return null
    }

    private fun fill(env: Envelope, phone: VaultMember): String? {
        val b = sealer.verify(env, { k -> phone.release!!.takeIf { deviceId(it) == k } }, kid, listOf("vault.fill"), nowMillis()).payload?.getValue("body")?.jsonObject ?: return "refused"
        require(b.keys == setOf("vault", "req", "box"))
        val req = b.text("req")!!
        val a = waits[req]?.takeIf { it.q.text("use") == "fill" } ?: return "gone"
        val plain = sealer.openBox("aitrack-vault-release-v1", "${b.text("vault")}\n$req\nfill", phone.kid, Json.decodeFromJsonElement(b.getValue("box"))) { crypto.looseAgree(a.epk.half, it) } ?: return "refused"
        require(plain.size % 256 == 0)
        waits.remove(req)
        filled += JsonObject(Json.parseToJsonElement(plain.decodeToString()).jsonObject - "fill")
        return null
    }

    companion object {
        /** What the keys of a phone do together for one approval (VaultKeys.release), with keys that ask nobody. */
        fun release(crypto: DeviceCrypto, open: LooseKey, release: LooseKey, peerX963: ByteArray, payload: (ByteArray) -> ByteArray): ByteArray = crypto.looseSign(release.half, payload(crypto.looseAgree(open.half, peerX963)))
        fun strings(vararg s: String) = JsonArray(s.map(::JsonPrimitive))
    }
}
