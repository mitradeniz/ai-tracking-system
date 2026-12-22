package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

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
)

@Serializable
data class TrustedComputer(val kid: String, val jwk: Jwk, val enc: Jwk? = null, val name: String, val via: String, val at: Long)

@Serializable
private data class SavedTrust(val computers: List<TrustedComputer> = emptyList(), val gone: Map<String, Long> = emptyMap())

/**
 * The computers this phone believes: the one whose code the person typed, and those a trusted device
 * approved with its signature. What the phone shows was written by one of them; the hub cannot add one.
 * The same rules as packages/server/src/cloud/trust.ts.
 */
class PhoneTrust(private val prefs: Prefs, private val sealer: Sealer) {
    private val json = Json { ignoreUnknownKeys = true }
    private var computers = mutableMapOf<String, TrustedComputer>()
    private var gone = mutableMapOf<String, Long>()

    init {
        prefs.get("trust")?.let { text ->
            runCatching { json.decodeFromString(SavedTrust.serializer(), text) }.getOrNull()?.let { s ->
                computers = s.computers.associateBy { it.kid }.toMutableMap()
                gone = s.gone.toMutableMap()
            }
        }
    }

    private fun save() = prefs.set("trust", json.encodeToString(SavedTrust.serializer(), SavedTrust(computers.values.toList(), gone)))

    fun list(): List<TrustedComputer> = computers.values.toList()

    fun jwkOf(kid: String): Jwk? = computers[kid]?.jwk

    fun get(kid: String): TrustedComputer? = computers[kid]

    /** The computer whose own key gives the code the person typed from its screen; null when none does. */
    fun addByCode(devices: List<HubDevice>, typed: String, now: Long): TrustedComputer? {
        val code = parseDeviceCode(typed) ?: return null
        val d = devices.firstOrNull { it.state == "active" && runCatching { deviceCode(it.jwk) }.getOrNull() == code } ?: return null
        val kid = deviceId(d.jwk)
        if (kid == sealer.kid) return null
        val c = TrustedComputer(kid, d.jwk, sealer.encKeyOf(d.enc, d.jwk, now), d.name, "typed", now)
        computers[kid] = c
        gone.remove(kid)
        save()
        return c
    }

    /** The approvals and revocations the hub kept, in the order they were signed, each checked. */
    fun sync(devices: List<HubDevice>, now: Long) {
        devices.flatMap { listOfNotNull(it.approval, it.revocation) }
            .mapNotNull { e -> payloadOf(e)?.let { e to it } }
            .sortedBy { (_, p) -> p.number("iat") ?: 0 }
            .forEach { (e, p) -> apply(e, p, now) }
        for (d in devices) {
            val c = runCatching { computers[deviceId(d.jwk)] }.getOrNull() ?: continue
            if (c.enc == null) sealer.encKeyOf(d.enc, c.jwk, now)?.let { computers[c.kid] = c.copy(enc = it) }
        }
        save()
    }

    private fun payloadOf(e: Envelope): JsonObject? = runCatching { json.parseToJsonElement(Base64Url.decode(e.payload).decodeToString()).jsonObject }.getOrNull()

    private fun apply(e: Envelope, p: JsonObject, now: Long) {
        val signer = computers[e.kid] ?: return
        if (!sealer.envelopeSignedBy(e, signer.jwk)) return
        val iat = p.number("iat") ?: return
        val body = p["body"] as? JsonObject ?: return
        if (iat > now + Protocol.CLOCK_SKEW_MS || p.text("aud") != "*") return
        when (p.text("typ")) {
            "device.trust" -> {
                val d = body["device"] as? JsonObject ?: return
                val jwk = runCatching { json.decodeFromJsonElement(Jwk.serializer(), d.getValue("jwk")) }.getOrNull() ?: return
                val kid = runCatching { deviceId(jwk) }.getOrNull() ?: return
                if (kid != d.text("kid") || kid == sealer.kid || kid in computers || iat <= (gone[kid] ?: 0)) return
                computers[kid] = TrustedComputer(kid, jwk, null, d.text("name") ?: "device", e.kid, iat)
            }
            "device.revoke" -> {
                val kid = body.text("kid") ?: return
                if ((computers[kid]?.at ?: 0) > iat) return
                drop(kid, iat)
            }
        }
    }

    /** Takes a device out, with those it brought in. */
    private fun drop(kid: String, at: Long) {
        val out = mutableSetOf(kid)
        while (true) {
            val more = computers.values.filter { it.kid !in out && it.via in out }.map { it.kid }
            if (more.isEmpty()) break
            out += more
        }
        for (k in out) {
            computers.remove(k)
            gone[k] = maxOf(gone[k] ?: 0, at)
        }
    }

    private fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.number(name: String): Long? = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull
}
