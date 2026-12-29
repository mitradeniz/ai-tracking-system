package com.aitrackingsystem.shared

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * The recovery kit (docs/cloud/vault.md, "Recovery"): two keys that no phone keeps, closed with six words. The closed text goes
 * where the person saves it, the words on paper. "seen", "roster": the numbers of the day it was made, so that an older history is noticed.
 */
@Serializable
internal data class KitInside(val sign: String, val signx: String, val open: String, val openx: String, val roster: Long, val hash: String, val seen: List<VaultSeen>)

@Serializable
internal data class KitPage(val v: Int, val kind: String, val vault: String, val hub: String, val at: Long, val kdf: KitKdf, val n: String, val c: String)

@Serializable
internal data class KitKdf(val name: String, val memory: Int, val passes: Int, val lanes: Int, val salt: String)

/** A kit in memory: only while it is made, tried or used. */
class VaultKit internal constructor(val sign: LooseKey, val open: LooseKey) {
    val jwk: Jwk = jwkOf(sign.publicX963)
    val kid: String = deviceId(jwk)
    fun member(tried: Long? = null) = VaultMember(kid, "kit", jwk, VaultOpenKey("p256", jwkOf(open.publicX963)), tried = tried)

    fun record(crypto: DeviceCrypto, typ: String, body: JsonObject, now: Long): Envelope = signed(crypto, Protocol.RECORD_CONTEXT, recordPayload(typ, body, now))
    fun envelope(crypto: DeviceCrypto, typ: String, aud: String, body: JsonObject, now: Long): Envelope = signed(crypto, Protocol.CONTEXT, envelopePayload(crypto, typ, aud, body, now, 60_000))
    private fun signed(crypto: DeviceCrypto, context: String, payload: String) = Envelope(kid = kid, payload = payload, sig = signatureText(crypto.looseSign(sign.half, (context + payload).encodeToByteArray())))
}

/** A kit that was opened, with what stands in it. */
class OpenedKit internal constructor(val kit: VaultKit, val vault: String, val hub: String, val at: Long, val roster: Long, val hash: String, val seen: List<VaultSeen>)

/** Closes and opens kits. "slow": where the words are made a key of, which takes the phone a while and a quarter of a gigabyte. */
class VaultKits(private val crypto: DeviceCrypto, private val sealer: Sealer, private val slow: CoroutineDispatcher, private val memory: List<Int> = listOf(256 * 1024, 64 * 1024), private val room: (Int) -> BigMemory = ::bigMemory) {
    private val json = Json { ignoreUnknownKeys = false }

    fun make() = VaultKit(crypto.looseKey(), crypto.looseKey())
    fun words(): List<String> = KitWords.pick(crypto::random)

    private fun header(p: KitPage, n: String) = listOf("aitrack-vault-kit-v1", p.vault, p.hub, p.at.toString(), p.kdf.name, p.kdf.memory.toString(), p.kdf.passes.toString(), p.kdf.lanes.toString(), p.kdf.salt, n).joinToString("\n")
    private suspend fun key(words: List<String>, k: KitKdf): ByteArray? = try {
        Argon2id.hash(words.joinToString(" ").encodeToByteArray(), Base64Url.decode(k.salt), k.memory, k.passes, k.lanes, 32, slow, room = room)
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Throwable) {
        // The memory was not to be had.
        null
    }

    /** One line of JSON. With less memory where the phone does not have that much, and never with less than the smaller choice of RFC 9106. */
    suspend fun close(kit: VaultKit, words: List<String>, vault: String, hub: String, roster: VaultRoster, seen: List<VaultSeen>, now: Long): String {
        for (m in memory) {
            val kdf = KitKdf("argon2id", m, 3, 4, Base64Url.encode(crypto.random(16)))
            val key = key(words, kdf) ?: continue
            val page = KitPage(1, KIND, vault, hub, now, kdf, "", "")
            val inside = KitInside(Base64Url.encode(kit.sign.half), Base64Url.encode(kit.sign.publicX963), Base64Url.encode(kit.open.half), Base64Url.encode(kit.open.publicX963), roster.body.n, roster.hash, seen)
            val closed = sealer.close(key, { header(page, it) }, json.encodeToString(KitInside.serializer(), inside).encodeToByteArray())
            return json.encodeToString(KitPage.serializer(), page.copy(n = closed.n, c = closed.c))
        }
        throw NoticeException(Say.VaultNoMemory)
    }

    /** "text": the file as it was saved; what the app wrote around the closed part for the person is passed over. */
    suspend fun open(text: String, words: List<String>): OpenedKit {
        val page = read(text) ?: throw NoticeException(Say.VaultNoKit)
        if (words.size != KitWords.COUNT || KitWords.unknown(words).isNotEmpty()) throw NoticeException(Say.VaultWrongWords)
        val key = key(words, page.kdf) ?: throw NoticeException(Say.VaultNoMemory)
        val plain = sealer.openClosed(key, page.n, header(page, page.n), page.c) ?: throw NoticeException(Say.VaultWrongWords)
        return try {
            val i = json.decodeFromString(KitInside.serializer(), plain.decodeToString())
            fun loose(half: String, pub: String) = LooseKey(Base64Url.decode(half), Base64Url.decode(pub)).also { x963Of(jwkOf(it.publicX963)) }
            OpenedKit(VaultKit(loose(i.sign, i.signx), loose(i.open, i.openx)), page.vault, page.hub, page.at, i.roster, i.hash, i.seen)
        } catch (e: Exception) {
            throw NoticeException(Say.VaultNoKit)
        }
    }

    private fun read(text: String): KitPage? {
        val (from, to) = text.indexOf('{') to text.lastIndexOf('}')
        if (from < 0 || to < from || to - from > 64 * 1024) return null
        val page = runCatching { json.decodeFromJsonElement<KitPage>(json.parseToJsonElement(text.substring(from, to + 1))) }.getOrNull() ?: return null
        val k = page.kdf
        // Numbers from a file: none that would keep the phone busy for ever, and none that this app would not have made.
        val fits = page.v == 1 && page.kind == KIND && k.name == "argon2id" && k.memory in 64 * 1024..256 * 1024 && k.passes in 3..10 && k.lanes == 4 && runCatching { Base64Url.decode(k.salt).size }.getOrNull() == 16
        return page.takeIf { fits }
    }

    private companion object {
        const val KIND = "aitrack-vault-kit"
    }
}
