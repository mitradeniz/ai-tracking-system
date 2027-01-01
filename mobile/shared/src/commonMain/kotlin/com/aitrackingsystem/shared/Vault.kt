package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * The vault's stored format (docs/cloud/vault.md): who is in it (rosters), what happened (changes) and the items (bodies).
 * A phone checks the whole chain for itself: that the hub took something says nothing. The same rules in the same order as
 * packages/core/src/vault.ts and hub/envelope/vault.go, tried on the same examples (protocol/vectors/vault.json).
 *
 * A name that is not known makes a part of it malformed, unlike in other records: it may be a limit that a newer version
 * set, or something that somebody forgot to close. What is new gets another "v".
 */

object VaultLimits {
    const val MEMBERS = 8
    const val PHONES = 5
    const val SERVICES = 2
    const val GONE = 32
    const val ITEMS = 200
    const val OVER = 8
    const val SEEN = 40
    const val PARTS = 8
    const val TEXT_CHARS = 32 * 1024
    const val SCOPE_COUNT = 20L
    const val SCOPE_SECONDS = 900L
}

/** Why something of a vault does not count, in the order they are looked at (VaultProblem in vault.ts says what each means). */
enum class VaultProblem(val word: String) {
    MALFORMED("malformed"), ROSTER("roster"), SIGNER("signer"), SIGNATURE("signature"), LATE("late"), ORDER("order"),
    MEMBERS("members"), KEYS("keys"), HASH("hash"), ITEM("item"), WRAPS("wraps")
}

/** What was read, or in "error" why it does not count. */
class VaultRead<T> private constructor(val value: T?, val error: VaultProblem?) {
    companion object {
        fun <T> of(value: T) = VaultRead(value, null)
        fun <T> no(why: VaultProblem) = VaultRead<T>(null, why)
    }
}

@Serializable
data class VaultOpenKey(val alg: String, val key: Jwk)

/** "jwk": what it signs with. Of a phone also "day", its everyday key, and "release", which signs "vault.release" and "vault.fill", and nothing else. */
@Serializable
data class VaultMember(val kid: String, val role: String, val jwk: Jwk, val open: VaultOpenKey, val day: Jwk? = null, val release: Jwk? = null, val proof: String? = null, val tried: Long? = null) {
    val keys: List<Jwk> get() = listOfNotNull(jwk, open.key, day, release)
}

@Serializable
data class VaultGrant(val to: String, val box: Box)

@Serializable
data class VaultGone(val kid: String, val last: Long)

@Serializable
data class VaultList(val id: String, val grants: List<VaultGrant>)

@Serializable
data class VaultSweep(val id: String, val key: Jwk, val grants: List<VaultGrant>)

@Serializable
data class RosterBody(val v: Int, val n: Long, val members: List<VaultMember>, val gone: List<VaultGone>, val list: VaultList, val sweep: VaultSweep, val vault: String? = null, val prev: String? = null, val also: String? = null)

/** A roster that counts. "lists", "sweeps": the ids of all list keys and sweep keys so far; after a vault that was split, of those since. */
class VaultRoster(val hash: String, val vault: String, val by: String, val at: Long, val body: RosterBody, val lists: Set<String>, val sweeps: Set<String>) {
    fun member(kid: String): VaultMember? = body.members.find { it.kid == kid }
}

@Serializable
data class VaultSeen(val kid: String, val n: Long, val hash: String)

@Serializable
data class VaultChangeItem(val item: String, val over: List<String>, val ver: String? = null, val gone: Boolean = false, val same: Boolean = false)

@Serializable
data class ChangeBody(val v: Int, val vault: String, val roster: String, val n: Long, val seen: List<VaultSeen>, val items: List<VaultChangeItem>, val prev: String? = null)

class VaultChange(val hash: String, val by: String, val at: Long, val body: ChangeBody)

/** The last change of a phone that this reader took. */
data class VaultPlace(val n: Long, val hash: String)

@Serializable
data class VaultTitle(val key: String, val n: String, val c: String)

@Serializable
data class VaultPart(val id: String, val kind: String, val by: String, val n: String, val c: String, val wraps: List<VaultGrant>)

@Serializable
data class VaultCard(val to: String, val by: String, val box: Box)

@Serializable
data class VaultItem(val v: Int, val item: String, val list: VaultTitle, val parts: List<VaultPart>, val card: List<VaultCard>)

/** The certificates by which a phone's maker vouches for each key, the key's own first (DER). */
@Serializable
data class VaultProof(val jwk: List<String>, val release: List<String>, val open: List<String>)

@Serializable
data class VaultJoin(val v: Int, val role: String, val jwk: Jwk, val open: VaultOpenKey, val day: Jwk? = null, val release: Jwk? = null, val proof: VaultProof? = null)

/** A list key or the private half of a sweep key, with its id. */
class VaultKey(val id: String, val key: ByteArray)

// --- what it looks like ------------------------------------------------------------------------

private const val MOST = 9_007_199_254_740_991L // the largest whole number that all three read alike
private val ID = Regex("^v_[A-Za-z0-9_-]{22}$")
private val HEX = Regex("^[0-9a-f]{32}$")
private val ROLES = setOf("phone", "kit", "service")
private val PART_KINDS = setOf("password", "api", "totp", "note")
private val strict = Json { ignoreUnknownKeys = false }

/** An object with these names, and of the others only those in "may". */
private fun JsonElement?.has(need: String, may: String = ""): JsonObject? {
    val o = this as? JsonObject ?: return null
    val must = need.split(" ")
    return o.takeIf { must.all { k -> k in o } && o.keys.all { k -> k in must || k in may.split(" ") } }
}

private fun JsonElement?.list(most: Int, least: Int = 0, each: (JsonElement) -> Boolean): Boolean = this is JsonArray && size in least..most && all(each)
private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun JsonObject.from(name: String, least: Long, most: Long = MOST): Boolean = number(name)?.let { it in least..most } == true
private fun <T> once(names: List<T>) = names.toSet().size == names.size
private fun JsonObject.named(list: String, name: String): List<String> = (getValue(list) as JsonArray).map { (it as JsonObject).text(name)!! }

private fun isVaultId(s: String?) = s != null && ID.matches(s)
internal fun isHex(s: String?) = s != null && HEX.matches(s)
private fun isBytes(s: String?) = !s.isNullOrEmpty() && runCatching { Base64Url.decode(s) }.isSuccess
internal fun isHash(s: String?) = s?.length == 43 && isBytes(s)
private fun isNonce(s: String?) = s?.length == 16 && isBytes(s)

internal fun keyIn(e: JsonElement?): Jwk? {
    val o = e.has("kty crv x y") ?: return null
    return Jwk(o.text("kty") ?: return null, o.text("crv") ?: return null, o.text("x") ?: return null, o.text("y") ?: return null).takeIf { it.valid() }
}

private fun isKey(e: JsonElement?) = keyIn(e) != null
private fun isBox(e: JsonElement?): Boolean = e.has("epk n c")?.let { isKey(it["epk"]) && isNonce(it.text("n")) && isBytes(it.text("c")) } == true
private fun isOpen(e: JsonElement?): Boolean = e.has("alg key")?.let { it.text("alg") == "p256" && isKey(it["key"]) } == true
private fun isGrant(e: JsonElement, to: (String?) -> Boolean): Boolean = e.has("to box")?.let { to(it.text("to")) && isBox(it["box"]) } == true

/** Reads what has the right shape; anything that still does not fit is malformed too, never an error thrown at the person. */
private inline fun <reified T> typed(o: JsonObject): T? = runCatching { strict.decodeFromJsonElement<T>(o) }.getOrNull()

private fun isMember(e: JsonElement): Boolean {
    val role = (e as? JsonObject)?.text("role")?.takeIf { it in ROLES } ?: return false
    val m = e.has(if (role == "phone") "kid role jwk day release open proof" else "kid role jwk open", if (role == "kit") "tried" else "") ?: return false
    if (!isDeviceId(m.text("kid")) || !isKey(m["jwk"]) || !isOpen(m["open"]) || ("tried" in m && !m.from("tried", 1))) return false
    return role != "phone" || (isKey(m["day"]) && isKey(m["release"]) && m.text("proof").let { it == "hardware" || it == "word" })
}

private fun rosterIn(b: JsonObject): RosterBody? {
    if (b.has("v n members gone list sweep", "vault prev also") == null || b.number("v") != 1L || !b.from("n", 1)) return null
    // The first one has no id yet, and nothing before it.
    if (b.number("n") == 1L) {
        if ("vault" in b || "prev" in b || "also" in b) return null
    } else if (!isVaultId(b.text("vault")) || !isHash(b.text("prev"))) {
        return null
    }
    if ("also" in b && (!isHash(b.text("also")) || b.text("also") == b.text("prev"))) return null
    if (!b["members"].list(VaultLimits.MEMBERS, 1, ::isMember)) return null
    if (!b["gone"].list(VaultLimits.GONE) { g -> g.has("kid last")?.let { isDeviceId(it.text("kid")) && it.from("last", 0) } == true }) return null
    if (!once(b.named("members", "kid") + b.named("gone", "kid"))) return null
    fun isRing(r: JsonElement?, more: String) = r.has("id grants$more")?.let { o -> isHex(o.text("id")) && o["grants"].list(VaultLimits.MEMBERS) { isGrant(it, ::isDeviceId) } && once(o.named("grants", "to")) } == true
    if (!isRing(b["list"], "") || !isRing(b["sweep"], " key") || !isKey((b["sweep"] as JsonObject)["key"])) return null
    val body = typed<RosterBody>(b) ?: return null
    fun count(role: String) = body.members.count { it.role == role }
    if (count("phone") !in 1..VaultLimits.PHONES || count("kit") > 1 || count("service") > VaultLimits.SERVICES) return null
    // One key does one thing for one member.
    return body.takeIf { once((body.members.flatMap { it.keys } + body.sweep.key).map { it.x }) }
}

private fun JsonElement?.isYes() = this is JsonPrimitive && !isString && content == "true"

private fun isChangeItem(e: JsonElement): Boolean {
    val i = e.has("item over", "ver gone same") ?: return false
    if (!isHex(i.text("item")) || !i["over"].list(VaultLimits.OVER) { isHash(it.string()) }) return false
    val over = (i["over"] as JsonArray).size
    // Deleting names what it deletes; the same again has something it is the same as.
    if ("gone" in i) return i["gone"].isYes() && "ver" !in i && "same" !in i && over > 0
    return isHash(i.text("ver")) && ("same" !in i || (i["same"].isYes() && over > 0))
}

private fun changeIn(b: JsonObject): ChangeBody? {
    if (b.has("v vault roster n seen items", "prev") == null || b.number("v") != 1L || !isVaultId(b.text("vault")) || !isHash(b.text("roster")) || !b.from("n", 1)) return null
    if (if (b.number("n") == 1L) "prev" in b else !isHash(b.text("prev"))) return null
    if (!b["seen"].list(VaultLimits.SEEN) { s -> s.has("kid n hash")?.let { isDeviceId(it.text("kid")) && it.from("n", 1) && isHash(it.text("hash")) } == true } || !once(b.named("seen", "kid"))) return null
    if (!b["items"].list(VaultLimits.ITEMS, 1, ::isChangeItem) || !once(b.named("items", "item"))) return null
    val body = typed<ChangeBody>(b) ?: return null
    // One body belongs to one item, and does not take the place of itself.
    return body.takeIf { once(body.items.flatMap { listOfNotNull(it.ver) + it.over }) }
}

private fun itemIn(b: JsonObject): VaultItem? {
    if (b.has("v item list parts card") == null || b.number("v") != 1L || !isHex(b.text("item"))) return null
    val list = b["list"].has("key n c") ?: return null
    if (!isHex(list.text("key")) || !isNonce(list.text("n")) || !isBytes(list.text("c"))) return null
    fun isPart(e: JsonElement): Boolean {
        val p = e.has("id kind by n c wraps") ?: return false
        if (!isHex(p.text("id")) || p.text("kind") !in PART_KINDS || !isDeviceId(p.text("by")) || !isNonce(p.text("n")) || !isBytes(p.text("c"))) return false
        // A wrap is for a member, or for a sweep key by its id.
        return p["wraps"].list(VaultLimits.MEMBERS, 1) { w -> isGrant(w) { isDeviceId(it) || isHex(it) } } && once(p.named("wraps", "to"))
    }
    if (!b["parts"].list(VaultLimits.PARTS, 0, ::isPart) || !once(b.named("parts", "id"))) return null
    val cards = b["card"].list(VaultLimits.SERVICES) { c -> c.has("to by box")?.let { isDeviceId(it.text("to")) && isDeviceId(it.text("by")) && isBox(it["box"]) } == true }
    return if (cards && once(b.named("card", "to"))) typed<VaultItem>(b) else null
}

private fun joinIn(b: JsonObject): VaultJoin? {
    val role = b.text("role")?.takeIf { it == "phone" || it == "service" } ?: return null
    val fits = if (role == "phone") b.has("v role jwk day release open", "proof") else b.has("v role jwk open")
    if (fits == null || b.number("v") != 1L || !isKey(b["jwk"]) || !isOpen(b["open"])) return null
    if (role == "phone") {
        if (!isKey(b["day"]) || !isKey(b["release"])) return null
        fun isChain(e: JsonElement?) = e.list(8, 1) { isBytes(it.string()) }
        if ("proof" in b && b["proof"].has("jwk release open")?.let { p -> p.values.all(::isChain) } != true) return null
    }
    val body = typed<VaultJoin>(b) ?: return null
    return body.takeIf { once(listOfNotNull(it.jwk, it.day, it.release, it.open.key).map { k -> k.x }) }
}

/** Whether the body of an envelope for the vault has all it takes; true for one of another type. */
internal fun isVaultBody(typ: String?, b: JsonObject): Boolean = when (typ) {
    "vault.unlock", "vault.read", "vault.remove" -> b.has("vault") != null && isVaultId(b.text("vault"))
    "vault.release" -> b.has("vault req item ver part scope box") != null && isVaultId(b.text("vault")) && isHash(b.text("req")) && isHex(b.text("item")) && isHash(b.text("ver")) && isHex(b.text("part")) && isBox(b["box"]) &&
        b["scope"].has("count seconds")?.let { it.from("count", 1, VaultLimits.SCOPE_COUNT) && it.from("seconds", 1, VaultLimits.SCOPE_SECONDS) } == true
    "vault.fill" -> b.has("vault req box") != null && isVaultId(b.text("vault")) && isHash(b.text("req")) && isBox(b["box"])
    else -> true
}

// --- whether it counts -------------------------------------------------------------------------

private const val CONTENT = "aitrack-vault-v1"
private const val WRAP = "aitrack-vault-wrap-v1"
private const val RELEASE = "aitrack-vault-release-v1"
private const val OFFER = "aitrack-vault-offer-v1"

/** What each thing is closed for: said the same way when it is closed (VaultWriter) and when it is opened (VaultReader). */
private fun ringPurpose(sweep: Boolean, id: String) = "${if (sweep) "sweep" else "list"}\n$id"
private fun wrapPurpose(vault: String, item: String, part: String) = listOf(vault, item, part).joinToString("\n")
private fun titleHeader(vault: String, item: String, key: String, n: String) = listOf(CONTENT, "list", vault, item, key, n).joinToString("\n")
/** In the place of an item's id, and never one itself: what the person used last on this phone. It is closed like a title, and goes nowhere. */
private const val USED = "used"
private fun partHeader(vault: String, item: String, id: String, kind: String, by: String, n: String) = listOf(CONTENT, "part", vault, item, id, kind, by, n).joinToString("\n")

/** SHA-256 over a record's payload or a body's text, exactly as sent: 43 characters. */
internal fun vaultHash(text: String): String = Base64Url.encode(Sha256.digest(text.encodeToByteArray()))

/** Reads a vault. It keeps nothing, and nothing here throws on bad input. */
class VaultReader(private val sealer: Sealer) {

    /** SHA-256 over a record's payload or a body's text, exactly as sent: 43 characters. */
    fun hash(text: String): String = vaultHash(text)

    /** The code of a "vault.join" record, or of a vault (by its first roster): what a person reads on one screen and types on the other. */
    fun code(record: Envelope): String = codeOfHash(Sha256.digest(record.payload.encodeToByteArray()))

    /** Whether a roster is on top of two others. Said by nobody that counts yet. */
    fun joins(roster: Envelope): Boolean = bodyOf(roster, "vault.roster")?.text("also") != null

    /** What a record says before anybody looked at its signature: to find out whose it has to be. */
    private fun bodyOf(e: Envelope, typ: String): JsonObject? =
        (if (sealer.shaped(e)) Payload.read(e.payload) else null)?.takeIf { it.text("typ") == typ && it.number("iat") != null }?.get("body") as? JsonObject

    private fun at(e: Envelope): Long = Payload.read(e.payload)!!.number("iat")!!

    /**
     * Checks a roster on top of the one before it ("prev"; null: it is the first of a vault). One that joins two that came
     * after the same one ("also") counts on top of either.
     */
    fun roster(e: Envelope, prev: VaultRoster?, now: Long): VaultRead<VaultRoster> {
        val body = bodyOf(e, "vault.roster")?.let(::rosterIn) ?: return VaultRead.no(VaultProblem.MALFORMED)
        if (body.members.any { deviceId(it.jwk) != it.kid }) return VaultRead.no(VaultProblem.MALFORMED)

        val signer = (prev?.body ?: body).members.find { it.kid == e.kid }
        if (signer == null || signer.role == "service" || (signer.role == "kit" && (prev == null || body.also != null))) return VaultRead.no(VaultProblem.SIGNER)
        sealer.openRecord(e, signer.jwk, "vault.roster", now) ?: return VaultRead.no(VaultProblem.SIGNATURE)

        val follows = when {
            prev == null -> body.n == 1L
            body.vault != prev.vault -> false
            body.also == null -> body.prev == prev.hash && body.n == prev.body.n + 1
            else -> (prev.hash == body.prev || prev.hash == body.also) && body.n > prev.body.n
        }
        if (!follows) return VaultRead.no(VaultProblem.ORDER)
        if (!mayFollow(prev?.body, body, signer)) return VaultRead.no(VaultProblem.MEMBERS)
        if (!keysFit(prev, body, signer)) return VaultRead.no(VaultProblem.KEYS)
        val hash = hash(e.payload)
        val before = prev?.takeIf { body.also == null }
        return VaultRead.of(VaultRoster(hash, prev?.vault ?: ("v_" + hash.take(22)), e.kid, at(e), body, before?.lists.orEmpty() + body.list.id, before?.sweeps.orEmpty() + body.sweep.id))
    }

    /** Whether the members of a roster can come after those of the one before, by the word of whoever signed it. */
    private fun mayFollow(old: RosterBody?, next: RosterBody, signer: VaultMember): Boolean {
        // The first: the phone that makes it, and maybe the kit.
        if (old == null) return next.gone.isEmpty() && next.members.all { it.kid == signer.kid || it.role == "kit" }
        val was = old.members.associateBy { it.kid }
        val gone = next.gone.associate { it.kid to it.last }
        val added = next.members.filter { it.kid !in was }
        // Whoever stays, stays as they were; only that the kit was tried again is noted.
        for (m in next.members) {
            val before = was[m.kid] ?: continue
            if (before.role != m.role || before.proof != m.proof || before.keys != m.keys || (before.tried ?: 0) > (m.tried ?: 0)) return false
        }
        // Whoever is out stays out, with the same last change; of two rosters that are joined the earlier one counts.
        val joins = next.also != null
        if (!old.gone.all { g -> gone[g.kid]?.let { if (joins) it <= g.last else it == g.last } == true }) return false
        val stays = next.members.map { it.kid }.toSet()
        val left = old.members.filter { it.kid !in stays }
        if (!left.all { it.kid in gone && (it.role == "phone" || gone[it.kid] == 0L) }) return false
        if (joins) return added.isEmpty()
        if (next.gone.size != old.gone.size + left.size) return false
        // The kit lets one new phone in, with a new kit in its own place, and nobody else.
        if (signer.role == "kit") return added.size == 2 && added.any { it.role == "phone" } && added.any { it.role == "kit" } && left.any { it.kid == signer.kid }
        return true
    }

    /** Whether both keys are new when somebody who had them left, and each is given to just those who get it and do not have it. */
    private fun keysFit(prev: VaultRoster?, next: RosterBody, signer: VaultMember): Boolean {
        val old = prev?.body
        val had = old?.members.orEmpty().map { it.kid }.toSet()
        val stays = next.members.map { it.kid }.toSet()
        val anew = old == null || next.also != null || signer.role == "kit"
        fun without(role: String) = old?.members.orEmpty().any { it.role == role && it.kid !in stays }
        val list = next.list.id != old?.list?.id
        val sweep = next.sweep.id != old?.sweep?.id
        if ((anew || without("phone") || without("kit")) && !list) return false
        if ((anew || without("phone")) && !sweep) return false
        if (list && prev != null && next.list.id in prev.lists) return false
        if (sweep && prev != null && (next.sweep.id in prev.sweeps || next.sweep.key.x == prev.body.sweep.key.x)) return false
        if (!sweep && next.sweep.key != old?.sweep?.key) return false
        fun given(grants: List<VaultGrant>, all: Boolean, roles: Set<String>): Boolean {
            val to = next.members.filter { it.role in roles && (all || it.kid !in had) }.map { it.kid }
            return grants.size == to.size && grants.all { it.to in to }
        }
        return given(next.list.grants, list, setOf("phone", "kit")) && given(next.sweep.grants, sweep, setOf("phone"))
    }

    /** Checks a change. "chain": the rosters so far, the newest last. "last": the last change of that phone that this reader took. */
    fun change(e: Envelope, chain: List<VaultRoster>, last: (String) -> VaultPlace?, now: Long): VaultRead<VaultChange> {
        val body = bodyOf(e, "vault.change")?.let(::changeIn) ?: return VaultRead.no(VaultProblem.MALFORMED)
        val roster = chain.find { it.hash == body.roster }?.takeIf { it.vault == body.vault } ?: return VaultRead.no(VaultProblem.ROSTER)
        val signer = roster.member(e.kid)?.takeIf { it.role == "phone" } ?: return VaultRead.no(VaultProblem.SIGNER)
        sealer.openRecord(e, signer.jwk, "vault.change", now) ?: return VaultRead.no(VaultProblem.SIGNATURE)
        val out = chain.last().body.gone.find { it.kid == e.kid }
        if (out != null && body.n > out.last) return VaultRead.no(VaultProblem.LATE)
        val before = last(e.kid)
        if (body.n != (before?.n ?: 0) + 1 || body.prev != before?.hash) return VaultRead.no(VaultProblem.ORDER)
        return VaultRead.of(VaultChange(hash(e.payload), e.kid, at(e), body))
    }

    /** Checks the text of a body that a change names as the new one ("ver") of an item. "roster": the one the change names. */
    fun item(text: String, ver: String, item: String, roster: VaultRoster): VaultRead<VaultItem> {
        if (text.length > VaultLimits.TEXT_CHARS) return VaultRead.no(VaultProblem.MALFORMED)
        if (hash(text) != ver) return VaultRead.no(VaultProblem.HASH)
        val body = Payload.read(text)?.let(::itemIn) ?: return VaultRead.no(VaultProblem.MALFORMED)
        if (body.item != item) return VaultRead.no(VaultProblem.ITEM)
        // The title is closed for those who are in now. A secret may be closed for a sweep key from before: its part was taken over as it is.
        fun opens(to: String) = roster.member(to)?.role.let { it == "phone" || it == "kit" } || to in roster.sweeps
        val fits = body.list.key == roster.body.list.id && body.parts.all { p -> p.wraps.all { opens(it.to) } } && body.card.all { roster.member(it.to)?.role == "service" }
        return if (fits) VaultRead.of(body) else VaultRead.no(VaultProblem.WRAPS)
    }

    /** Checks what somebody who wants in says of itself. That it is the device in the person's hand, only its code tells. */
    fun join(e: Envelope, now: Long): VaultRead<VaultJoin> {
        val body = bodyOf(e, "vault.join")?.let(::joinIn) ?: return VaultRead.no(VaultProblem.MALFORMED)
        if (deviceId(body.jwk) != e.kid) return VaultRead.no(VaultProblem.SIGNER)
        return if (sealer.openRecord(e, body.jwk, "vault.join", now) != null) VaultRead.of(body) else VaultRead.no(VaultProblem.SIGNATURE)
    }

    // --- opening -------------------------------------------------------------------------------
    // "agree": the ECDH with the key that opens. A phone's own asks for the person each time.

    /** All list keys, or all sweep keys ("sweep"), that this roster gives "me", the newest first: one opening gives them all. */
    fun ring(roster: VaultRoster, sweep: Boolean, me: String, agree: (ByteArray) -> ByteArray): List<VaultKey>? {
        val (id, grants) = if (sweep) roster.body.sweep.id to roster.body.sweep.grants else roster.body.list.id to roster.body.list.grants
        val box = grants.find { it.to == me }?.box ?: return null
        val plain = sealer.openBox(WRAP, ringPurpose(sweep, id), roster.by, box, me, agree) ?: return null
        if (plain.isEmpty() || plain.size % 48 != 0) return null
        val keys = List(plain.size / 48) { VaultKey(hexOf(plain.copyOfRange(it * 48, it * 48 + 16)), plain.copyOfRange(it * 48 + 16, it * 48 + 48)) }
        return keys.takeIf { it.first().id == id }
    }

    /** The title, account and sites of an item. */
    fun title(vault: String, body: VaultItem, key: VaultKey): JsonObject? =
        unfilled(sealer.openClosed(key.key, body.list.n, titleHeader(vault, body.item, body.list.key, body.list.n), body.list.c))

    /** What was used last, as "used" of the writer closed it. */
    internal fun used(vault: String, closed: VaultTitle, key: VaultKey): List<String>? =
        (unfilled(sealer.openClosed(key.key, closed.n, titleHeader(vault, USED, closed.key, closed.n), closed.c))?.get(USED) as? JsonArray)?.mapNotNull { it.string() }

    /** The key of one secret, with the key it is closed for: a member's, or a sweep key (its id as "to"). */
    fun partKey(vault: String, item: String, part: VaultPart, to: String, agree: (ByteArray) -> ByteArray): ByteArray? =
        part.wraps.find { it.to == to }?.let { sealer.openBox(WRAP, wrapPurpose(vault, item, part.id), part.by, it.box, to, agree) }?.takeIf { it.size == 32 }

    fun part(vault: String, item: String, part: VaultPart, key: ByteArray): JsonObject? =
        unfilled(sealer.openClosed(key, part.n, partHeader(vault, item, part.id, part.kind, part.by, part.n), part.c))

    /** A new password that the service closed for this phone, and for this one offer. */
    internal fun offer(vault: String, q: BrowserAsk.Offer, me: String, agree: (ByteArray) -> ByteArray): Login? =
        Login.of(unfilled(sealer.openBox(OFFER, wrapPurpose(vault, q.req, "save"), q.from, q.box, me, agree)))

    /** What was closed is read as strictly as what is signed; "fill" only makes it longer. */
    private fun unfilled(plain: ByteArray?): JsonObject? = plain?.let { Payload.read(Base64Url.encode(it)) }?.let { JsonObject(it - "fill") }

    /** The box a phone's own key has to open for "partKey", and for "ring": whose "epk" it agrees with. */
    fun boxOf(part: VaultPart, to: String): Box? = part.wraps.find { it.to == to }?.box
    fun boxOf(roster: VaultRoster, sweep: Boolean, me: String): Box? = (if (sweep) roster.body.sweep.grants else roster.body.list.grants).find { it.to == me }?.box
}

private fun hexOf(bytes: ByteArray) = bytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
private fun bytesOfHex(hex: String) = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

/**
 * Closes a vault: the counterpart of VaultReader, and of closeRing, closeList, closePart and itemText in vault.ts. It signs nothing.
 * Closing takes only the public keys of those it is for.
 */
class VaultWriter(private val sealer: Sealer, private val crypto: DeviceCrypto) {
    /** For an item, a part, a list key or a sweep key: used once. */
    fun newId(): String = hexOf(crypto.random(16))

    fun newListKey() = VaultKey(newId(), crypto.random(32))

    /** With its public half. */
    fun newSweepKey(): Pair<VaultKey, Jwk> = crypto.looseKey().let { VaultKey(newId(), it.half) to jwkOf(it.publicX963) }

    /** All list keys, or the private halves of all sweep keys, for one member: the newest first. */
    fun ring(sweep: Boolean, keys: List<VaultKey>, from: String, to: VaultMember): VaultGrant =
        VaultGrant(to.kid, sealer.closeBox(WRAP, ringPurpose(sweep, keys.first().id), from, to.kid, to.open.key, keys.fold(ByteArray(0)) { all, k -> all + bytesOfHex(k.id) + k.key }))

    fun title(vault: String, item: String, key: VaultKey, value: JsonObject): VaultTitle =
        sealer.close(key.key, { n -> titleHeader(vault, item, key.id, n) }, filled(value, 1024)).let { VaultTitle(key.id, it.n, it.c) }

    /** The items that were used last, for this phone alone. As long for one of them as for five. */
    internal fun used(vault: String, key: VaultKey, items: List<String>): VaultTitle = title(vault, USED, key, JsonObject(mapOf(USED to JsonArray(items.map(::JsonPrimitive)))))

    /** Closes one secret with a new key, and that key for each phone, the kit and the sweep key of this roster: for nobody else. */
    fun part(roster: VaultRoster, item: String, by: String, kind: String, value: JsonObject): VaultPart {
        val key = crypto.random(32)
        val id = newId()
        val closed = sealer.close(key, { n -> partHeader(roster.vault, item, id, kind, by, n) }, filled(value, 256))
        return fit(roster, item, VaultPart(id, kind, by, closed.n, closed.c, emptyList()), key)
    }

    /**
     * A part for those who are in now. Without "key" the wraps of whoever is out are only left out, which opens nothing; with it
     * those who have none get one too. A sweep key from before stays only as long as there is no wrap for the one of now.
     */
    fun fit(roster: VaultRoster, item: String, part: VaultPart, key: ByteArray? = null): VaultPart {
        val opens = roster.body.members.filter { it.role != "service" }.map { it.kid to it.open.key } + (roster.body.sweep.id to roster.body.sweep.key)
        val kept = part.wraps.filter { w -> opens.any { it.first == w.to } || (key == null && w.to in roster.sweeps) }
        val more = if (key == null) emptyList() else opens.filter { o -> kept.none { it.to == o.first } }.map { (to, jwk) -> VaultGrant(to, sealer.closeBox(WRAP, wrapPurpose(roster.vault, item, part.id), part.by, to, jwk, key)) }
        return part.copy(wraps = kept + more)
    }

    /** What the service may know of an item that is open to chats. No secret is in it. */
    fun card(vault: String, item: String, by: String, to: VaultMember, value: JsonObject): VaultCard =
        VaultCard(to.kid, by, sealer.closeBox(WRAP, wrapPurpose(vault, item, "card"), by, to.kid, to.open.key, filled(value, 256)))

    /** The key of one secret, closed for one request of the service and for nothing else. "from": the member, not its key for this. */
    fun release(vault: String, q: VaultQuestion, from: String, key: ByteArray): Box = sealer.closeBox(RELEASE, wrapPurpose(vault, q.req, q.part), from, q.from, q.epk, key)

    /** What goes into one form of the browser, closed for that question and for nothing else. "from": as above. */
    internal fun fill(vault: String, q: BrowserAsk.Form, from: String, login: Login): Box = sealer.closeBox(RELEASE, wrapPurpose(vault, q.req, "fill"), from, q.from, q.epk, filled(login.json(), 256))

    /** A body as it is sent and named: its text, and the hash of that. */
    fun text(body: VaultItem): Pair<String, String> {
        val text = Base64Url.encode(Json.encodeToString(VaultItem.serializer(), body).encodeToByteArray())
        return vaultHash(text) to text
    }

    /** JSON made longer until it is a multiple of "step" bytes: its length says little of what is in it. */
    private fun filled(value: JsonObject, step: Int): ByteArray {
        fun bytes(fill: String) = JsonObject(value + ("fill" to JsonPrimitive(fill))).toString().encodeToByteArray()
        return bytes("-".repeat((step - bytes("").size % step) % step))
    }
}
