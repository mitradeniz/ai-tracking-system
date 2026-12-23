package com.aitrackingsystem.shared

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject

/** A device as the hub lists it: its id, name and state are only the hub's word. */
@Serializable
data class HubDevice(
    val name: String = "",
    val kind: String = "",
    val jwk: Jwk,
    val state: String = "",
    val enc: Envelope? = null,
    val approval: Envelope? = null,
    val revocation: Envelope? = null,
    val strong: Boolean = false,
    /** The id of the device that let it in, as the hub has it. Only for saying who goes with whom: nothing is trusted by it. */
    val approvedBy: String? = null,
)

/**
 * The devices that the hub takes out together with "kid" when "by" signs that: those it let in, and those let in by them, also
 * through one that is out already. "by" stays, and so do those it let in. "approvedBy": who let each device of the hub's list in.
 * The hub's own rule (Revoke in hub/server/store.go), said before the person confirms; protocol/vectors/revoke.json holds for both.
 */
fun goesWith(kid: String, by: String, approvedBy: Map<String, String?>): Set<String> = Brought(approvedBy).goesWith(kid, by)

/** Who let whom in, for asking about many of them: each is looked at once for a question, however they hang together. */
internal class Brought(approvedBy: Map<String, String?>) {
    private val by: Map<String?, List<String>> = approvedBy.entries.groupBy({ it.value }, { it.key })

    fun goesWith(kid: String, by: String): Set<String> {
        val out = mutableSetOf(kid)
        val next = ArrayDeque(listOf(kid))
        while (true) for (k in this.by[next.removeFirstOrNull() ?: break].orEmpty()) if (k != by && out.add(k)) next += k
        return out - kid
    }
}

/** As many devices of the hub's list as the phone looks at. */
const val MAX_DEVICES = 500

/**
 * Of a list that is longer, the ones this phone knows ("known": their ids) come first: what is said about them is not lost to the
 * others. Then the active ones, then those that wait, and last those that are out, which stay in the hub's list for good: the
 * newest first each time, as the hub lists them by age. So a new computer is seen however many were there before. What has no key
 * that can be read takes nobody's place.
 */
internal fun fewer(devices: List<HubDevice>, known: Set<String>): List<HubDevice> {
    if (devices.size <= MAX_DEVICES) return devices
    val byId = devices.mapNotNull { d -> runCatching { deviceId(d.jwk) }.getOrNull()?.let { it to d } }.distinctBy { it.first }
    val (mine, others) = byId.partition { it.first in known }
    return (mine.map { it.second } + others.asReversed().map { it.second }.sortedBy { if (it.state == "active") 0 else if (it.state == "revoked") 2 else 1 }).take(MAX_DEVICES)
}

/** "via" of a computer whose code the person typed on this phone; else it is the id of the device that approved it. */
private const val TYPED = "typed"

/**
 * A device whose signature counts here. "computer": boards, keys to them and answers are taken from it, and
 * commands go to it; another phone is in the list only for what it may sign about devices.
 * "changesDevices": what it signs about other devices counts here. A computer may do that, and a key that
 * asks for the person each time it signs. Which of them it is, the person said: here, by typing the code of
 * their computer, or where the approval was signed that brought it; never the hub or the device itself. In a
 * list from before these were noted, an approved device has neither: it may not change devices, and it is a
 * computer again as soon as the approval that brought it is read again and says so.
 */
@Serializable
data class TrustedDevice(val kid: String, val jwk: Jwk, val enc: Jwk? = null, val name: String, val via: String, val at: Long, val changesDevices: Boolean = via == TYPED, val computer: Boolean = via == TYPED)

@Serializable
private data class SavedTrust(@SerialName("computers") val devices: List<TrustedDevice> = emptyList(), val gone: Map<String, Long> = emptyMap(), val since: Long? = null)

/** How far the time in two envelopes the hub took can be from the order they were signed in. */
private const val CLOCKS_MS = Protocol.MAX_VALIDITY_MS + Protocol.CLOCK_SKEW_MS

/**
 * The computers this phone believes: the one whose code the person typed, and those a trusted device
 * approved with its signature, if it may change devices. What the phone shows was written by one of them;
 * the hub cannot add one. Other phones that were approved are kept too, for their signature about devices, and
 * nothing here gives them out as a computer.
 * A list that cannot be read trusts nobody, until the person types a computer's code again: an empty one in
 * its place would not know who was taken out, and the hub still has their approvals.
 * The same rules as packages/server/src/cloud/trust.ts.
 */
class PhoneTrust(private val prefs: Prefs, private val sealer: Sealer) {
    private val json = Json { ignoreUnknownKeys = true }
    private var trusted = mutableMapOf<String, TrustedDevice>()
    private var gone = mutableMapOf<String, Long>()
    /** This list was started in place of one that could not be read, at this time: who was taken out before is not known. */
    private var since: Long? = null
    private var broken = false

    init {
        prefs.get("trust")?.let { text ->
            val s = runCatching { json.decodeFromString(SavedTrust.serializer(), text) }.getOrNull()
            if (s == null) broken = true
            else {
                trusted = s.devices.map { it.copy(name = hubName(it.name)) }.associateBy { it.kid }.toMutableMap()
                gone = s.gone.toMutableMap()
                since = s.since
            }
        }
    }

    private fun save() {
        if (!broken) prefs.set("trust", json.encodeToString(SavedTrust.serializer(), SavedTrust(trusted.values.toList(), gone, since)))
    }

    /** The computers: only they write what the phone shows. */
    fun list(): List<TrustedDevice> = trusted.values.filter { it.computer }

    /** The key of a computer; null for any other device. */
    fun jwkOf(kid: String): Jwk? = get(kid)?.jwk

    fun get(kid: String): TrustedDevice? = trusted[kid]?.takeIf { it.computer }

    /** Every device in the list, other phones too. */
    internal fun all(): List<TrustedDevice> = trusted.values.toList()

    /** A device that may do so has signed that this key is out, or that the one is that let it in. A key never comes back. */
    internal fun tookOut(kid: String): Boolean = kid in gone && kid !in trusted

    /**
     * The computer whose own key gives the code the person typed from its screen; null when none does. A key
     * the hub does not list as a computer is not taken as one: that word can only take away, it gives nothing.
     */
    fun addByCode(devices: List<HubDevice>, typed: String, now: Long): TrustedDevice? {
        val code = parseDeviceCode(typed) ?: return null
        val d = devices.firstOrNull { it.state == "active" && it.kind == "node" && runCatching { deviceCode(it.jwk) }.getOrNull() == code } ?: return null
        val kid = deviceId(d.jwk)
        if (kid == sealer.kid) return null
        val c = TrustedDevice(kid, d.jwk, sealer.encKeyOf(d.enc, d.jwk, now), hubName(d.name), TYPED, now)
        if (broken) {
            prefs.set("trust.old", prefs.get("trust"))
            since = now
            broken = false
        }
        trusted[kid] = c
        gone.remove(kid)
        save()
        return c
    }

    /**
     * The approvals and revocations the hub kept, each checked by itself. First whoever was let in, then whoever was taken
     * out: a revocation counts when its signer was trusted here at any time in this, also when that one is taken out as well.
     * Which of the two came first only the times in them could say, and those are what their signers wrote.
     */
    fun sync(devices: List<HubDevice>, now: Long) {
        val signed = devices.flatMap { listOfNotNull(it.approval, it.revocation) }
            .mapNotNull { e -> sealer.peek(e)?.let { e to it } }
            .sortedBy { (_, said) -> said.number("iat") }
            .groupBy({ (_, said) -> said.text("typ") }, { it.first })
        // Again when somebody came in: by a clock that is behind, what they signed can stand before their approval. Each is checked
        // once, when its signer is known: nothing here changes later what it says.
        var left = signed["device.trust"].orEmpty()
        do {
            val before = trusted.size
            left = left.filter { e -> if (e.kid in trusted) letIn(e, now); e.kid !in trusted }
        } while (trusted.size > before)
        val then = trusted.toMap()
        for (e in signed["device.revoke"].orEmpty()) hearOut(e, then[e.kid], now)
        for (d in devices) {
            val c = runCatching { trusted[deviceId(d.jwk)] }.getOrNull() ?: continue
            if (c.enc == null) sealer.encKeyOf(d.enc, c.jwk, now)?.let { trusted[c.kid] = c.copy(enc = it) }
        }
        save()
    }

    /**
     * Only a key that may change devices counts, for an approval and for a revocation; any other key can only
     * take itself out. The hub refuses the same ones; it is checked here because a hub can be taken over.
     * A revocation is stronger than an approval, whatever the times in them: they are from the clocks of
     * different devices. Only the person brings a key back that was taken out.
     */
    private fun letIn(e: Envelope, now: Long) {
        val signer = trusted[e.kid] ?: return
        val said = sealer.verify(e, { signer.jwk }, "*", listOf("device.trust"), now, stored = true)
        val iat = said.payload?.number("iat") ?: return
        if (!signer.changesDevices) return
        val d = said.body.getValue("device").jsonObject
        val jwk = json.decodeFromJsonElement(Jwk.serializer(), d.getValue("jwk"))
        val kid = deviceId(jwk)
        if (kid == sealer.kid) return
        val computer = d.text("kind") == "node"
        val known = trusted[kid]
        if (known != null) {
            // It stays as it is. Only what an older list did not note is read from the approval that brought it.
            if (computer && known.via == e.kid && known.at == iat) trusted[kid] = known.copy(computer = true)
            return
        }
        if (kid in gone || since?.let { iat <= it + CLOCKS_MS } == true) return
        trusted[kid] = TrustedDevice(kid, jwk, null, hubName(d.text("name").orEmpty()), e.kid, iat, changesDevices = computer || d.isTrue("strong"), computer = computer)
    }

    /** A signed revocation. "signer": who signed it, as it was trusted when it may have signed that. */
    private fun hearOut(e: Envelope, signer: TrustedDevice?, now: Long) {
        if (signer == null) return
        val said = sealer.verify(e, { signer.jwk }, "*", listOf("device.revoke"), now, stored = true)
        val iat = said.payload?.number("iat") ?: return
        val kid = said.body.text("kid") ?: return
        if (!signer.changesDevices && kid != e.kid) return
        // The person typed its code after that.
        val known = trusted[kid]
        if (known?.via == TYPED && known.at - iat > CLOCKS_MS) return
        drop(kid, iat)
    }

    /**
     * The person took it out on this phone, with the key that asks for them. It counts here from that moment, also when the hub
     * says that it is done and then leaves the signature out of its list.
     */
    fun takeOut(kid: String, now: Long) {
        drop(kid, now)
        save()
    }

    /** Takes a device out, with those it brought in. */
    private fun drop(kid: String, at: Long) {
        val out = mutableSetOf(kid)
        while (true) {
            val more = trusted.values.filter { it.kid !in out && it.via in out }.map { it.kid }
            if (more.isEmpty()) break
            out += more
        }
        for (k in out) {
            trusted.remove(k)
            gone[k] = maxOf(gone[k] ?: 0, at)
        }
    }

    private fun JsonObject.isTrue(name: String): Boolean = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
}
