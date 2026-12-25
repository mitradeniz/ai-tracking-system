package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.Json

/**
 * How a computer of the person is doing (docs/cloud/protocol.md, "How a computer is doing"): what it says of itself, closed for
 * this phone. The same as packages/core/src/vitals.ts. For showing only.
 */

/** In bytes. */
data class Space(val free: Long, val total: Long)

/** A program whose account waits for its usage limit, and until when (epoch ms); "known" when the program said so itself. */
data class VitalLimit(val cli: String, val until: Long, val known: Boolean)

/** Whatever is null is not known: an older or newer version may not say it. */
data class Vitals(
    val app: String? = null,
    /** How busy the processor was, all cores together, in percent. */
    val cpu: Int? = null,
    val memory: Space? = null,
    val disk: Space? = null,
    /** Chats at work, in all projects of that computer. */
    val chats: Int? = null,
    val limits: List<VitalLimit>? = null,
)

/** What a computer said, and when, by its own clock (epoch ms). */
data class SaidVitals(val at: Long, val vitals: Vitals)

/** What is older than this is not how the computer is now, whatever the hub says of its connection (VITALS_OLD_MS). */
internal const val VITALS_OLD = 11 * 60_000L

private const val LIMITS = 6
private const val MOST_CHATS = 10_000L

private val json = Json { ignoreUnknownKeys = true }

private fun JsonObject.line(name: String, max: Int): String? = text(name)?.let(::seenText)?.trim()?.takeIf { it.length in 1..max && '\n' !in it }

private fun JsonObject.room(name: String): Space? {
    val r = this[name] as? JsonObject ?: return null
    val total = r.number("total")?.takeIf { it >= 1 } ?: return null
    return r.number("free")?.takeIf { it in 0..total }?.let { Space(it, total) }
}

private fun limit(e: JsonElement): VitalLimit? {
    val o = e as? JsonObject ?: return null
    val known = (o["known"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null
    return VitalLimit(o.line("cli", 60) ?: return null, o.text("until")?.let(::epochMs) ?: return null, known)
}

/** Each for itself: one that cannot be read is not known, and the others count. Null: nothing that this version knows. */
fun readVitals(value: JsonElement?): Vitals? {
    val o = value as? JsonObject ?: return null
    if (o.number("v") != 1L) return null
    return Vitals(
        app = o.line("app", 40),
        cpu = o.number("cpu")?.takeIf { it in 0..100 }?.toInt(),
        memory = o.room("memory"),
        disk = o.room("disk"),
        chats = o.number("chats")?.takeIf { it in 0..MOST_CHATS }?.toInt(),
        limits = (o["limits"] as? JsonArray)?.takeIf { it.size <= LIMITS }?.map { limit(it) }?.let { all -> all.filterNotNull().takeIf { it.size == all.size } },
    )
}

/** What the computer "from" says of itself to this phone; null when it is not from it, or not for this phone. */
fun Sealer.openStatus(record: Envelope, from: TrustedDevice, now: Long): SaidVitals? {
    val body = openRecord(record, from.jwk, "status", now) ?: return null
    if (body.text("to") != kid) return null
    val box = runCatching { json.decodeFromJsonElement<Box>(body.getValue("box")) }.getOrNull() ?: return null
    val vitals = readVitals(unbox("status", record.kid, box)) ?: return null
    // Signed with the rest, which openRecord has checked.
    return Payload.read(record.payload)?.number("iat")?.let { SaidVitals(it, vitals) }
}

/** Why it is not known how a computer is doing. */
enum class Unsaid { /** It was not asked yet. */ Asking, /** No connection to the hub. */ NoHub, /** The hub could not say it just now. */ Later, /** The hub is from before this. */ HubOld, /** The computer is not connected. */ Off, /** It has said nothing: it has just begun, or its app is from before this. */ Silent }

/** How a computer is doing: "told" is how it is now, or how it was then; without it, "why" says what is missing. */
data class Doing(val told: SaidVitals?, val now: Boolean, val why: Unsaid?)
