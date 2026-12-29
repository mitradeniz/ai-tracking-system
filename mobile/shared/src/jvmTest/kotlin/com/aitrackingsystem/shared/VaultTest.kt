package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The vault as TypeScript made it, the right and the wrong ones: protocol/vectors/vault.json. */
class VaultTest {
    private val v: JsonObject = run {
        var dir = File("").absoluteFile
        while (!File(dir, "protocol/vectors/vault.json").exists()) dir = dir.parentFile
        Json.parseToJsonElement(File(dir, "protocol/vectors/vault.json").readText()).jsonObject
    }
    private val now = v.getValue("now").jsonPrimitive.content.toLong()

    /** Reading takes none of the phone's own keys. */
    private object NoKeys : JcaCrypto() {
        override fun encPublicKeyX963() = x963Of(Jwk(x = "axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY", y = "T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU"))
        override fun agree(peerX963: ByteArray): ByteArray = error("the phone's encryption key opens nothing of a vault")
        fun with(key: PrivateKey, peerX963: ByteArray): ByteArray = agreeWith(key, peerX963, null)
    }

    private val sealer = Sealer(NoKeys, "d_AAAAAAAAAAAAAAAAAAAAAA")
    private val vault = VaultReader(sealer)

    private fun JsonObject.str(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.obj(name: String) = getValue(name).jsonObject
    private fun JsonObject.all(name: String) = getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.record(name: String = "record"): Envelope = Json.decodeFromJsonElement(getValue(name))

    /** The error of one that is no envelope at all is the same: such a one does not even get this far. */
    private fun <T> why(c: JsonObject, name: String = "record", read: (Envelope) -> VaultRead<T>): String? {
        val e = runCatching { c.record(name) }.getOrNull() ?: return "malformed"
        return read(e).error?.word
    }

    private fun ecdh(d: ByteArray): (ByteArray) -> ByteArray {
        val key: PrivateKey = KeyFactory.getInstance("EC").generatePrivate(
            ECPrivateKeySpec(BigInteger(1, d), AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }),
        )
        return { peer -> NoKeys.with(key, peer) }
    }

    private fun kid(who: String) = v.obj("keys").obj(who).str("kid")
    private fun opens(who: String) = ecdh(Base64Url.decode(v.obj("keys").obj(who).obj("open").str("d")))

    private val rosters: Map<String, VaultRoster> = buildMap {
        for (c in v.obj("rosters").all("valid")) {
            val r = vault.roster(c.record(), c.before()?.let { getValue(it) }, now)
            put(c.str("name"), assertNotNull(r.value, "${c.str("name")}: ${r.error}"))
        }
    }

    private fun JsonObject.before(): String? = (this["prev"] ?: JsonNull).takeIf { it != JsonNull }?.jsonPrimitive?.content

    @Test
    fun takesTheRightRostersAndNoOther() {
        assertTrue(rosters.size >= 10)
        for (c in v.obj("rosters").all("valid")) {
            val r = rosters.getValue(c.str("name"))
            assertEquals(c.str("hash") to c.str("vault"), r.hash to r.vault, c.str("name"))
        }
        assertEquals(v.str("vault"), rosters.getValue("first").vault)
        val wrong = v.obj("rosters").all("invalid")
        assertTrue(wrong.size >= 80)
        for (c in wrong) assertEquals(c.str("error"), why(c) { e -> vault.roster(e, c.before()?.let { rosters.getValue(it) }, now) }, c.str("name"))
    }

    @Test
    fun takesTheRightChangesAndNoOther() {
        fun read(c: JsonObject, e: Envelope): VaultRead<VaultChange> {
            val last = c.obj("last")
            return vault.change(e, (c["chain"] as JsonArray).map { rosters.getValue(it.jsonPrimitive.content) }, { kid -> last[kid]?.jsonObject?.let { VaultPlace(it.str("n").toLong(), it.str("hash")) } }, now)
        }
        for (c in v.obj("changes").all("valid")) assertEquals(c.str("hash"), read(c, c.record()).value?.hash, c.str("name"))
        val wrong = v.obj("changes").all("invalid")
        assertTrue(wrong.size >= 30)
        for (c in wrong) assertEquals(c.str("error"), why(c) { read(c, it) }, c.str("name"))
    }

    @Test
    fun opensTheRightItemsAndTakesNoOther() {
        val rings = v.obj("rings")
        val roster = rosters.getValue(rings.str("roster"))
        // One opening of the phone's key for each, and all that was ever closed opens.
        val lists = assertNotNull(vault.ring(roster, false, kid("phone"), opens("phone"))).associateBy { it.id }
        val sweeps = assertNotNull(vault.ring(roster, true, kid("phone"), opens("phone"))).associateBy { it.id }
        for ((name, keys) in mapOf("list" to lists, "sweep" to sweeps)) assertEquals(rings.all(name).map { it.str("id") to it.str("key") }, keys.values.map { it.id to Base64Url.encode(it.key) })
        for (sweep in listOf(false, true)) {
            assertNull(vault.ring(roster, sweep, kid("phone"), opens("second")), "with another key")
            assertNull(vault.ring(roster, sweep, kid("second"), opens("second")), "for the phone that is out")
            assertNull(vault.ring(roster, sweep, kid("service"), opens("service")), "for the service")
        }

        for (c in v.obj("items").all("valid")) {
            val name = c.str("name")
            val at = rosters.getValue(c.str("roster"))
            val body = assertNotNull(vault.item(c.str("text"), c.str("ver"), c.str("item"), at).value, name)
            val content = c.obj("content")
            assertEquals<JsonElement?>(content.getValue("list"), vault.title(at.vault, body, lists.getValue(body.list.key)), name)
            for ((i, part) in body.parts.withIndex()) {
                val key = assertNotNull(vault.partKey(at.vault, body.item, part, kid("phone"), opens("phone")), name)
                assertEquals<JsonElement?>(content.getValue("parts").jsonArray[i], vault.part(at.vault, body.item, part, key), name)
                val sweep = sweeps.getValue(part.wraps.first { it.to in sweeps }.to)
                assertEquals(key.toList(), vault.partKey(at.vault, body.item, part, sweep.id, ecdh(sweep.key))?.toList(), name)
                assertNull(vault.partKey(at.vault, body.item, part, kid("phone"), opens("service")), name)
                // In another vault, item or place, as another kind, or by somebody else: nothing.
                assertNull(vault.part("v_AAAAAAAAAAAAAAAAAAAAAA", body.item, part, key))
                assertNull(vault.part(at.vault, "0".repeat(32), part, key))
                for (moved in listOf(part.copy(id = "0".repeat(32)), part.copy(kind = if (part.kind == "note") "api" else "note"), part.copy(by = kid("service")))) assertNull(vault.part(at.vault, body.item, moved, key))
            }
        }
        val wrong = v.obj("items").all("invalid")
        assertTrue(wrong.size >= 20)
        for (c in wrong) assertEquals(c.str("error"), vault.item(c.str("text"), c.str("ver"), c.str("item"), rosters.getValue(c.str("roster"))).error?.word, c.str("name"))
    }

    @Test
    fun readsWhoWantsInAndTheirCode() {
        for (c in v.obj("joins").all("valid")) {
            assertNotNull(vault.join(c.record(), now).value, c.str("name"))
            assertEquals(c.str("code"), vault.code(c.record()))
        }
        for (c in v.obj("joins").all("invalid")) assertEquals(c.str("error"), why(c) { vault.join(it, now) }, c.str("name"))
        val phone = v.obj("joins").all("valid").first()
        assertNotEquals(deviceCode(Json.decodeFromJsonElement<Jwk>(v.obj("keys").obj("third").getValue("jwk").withoutD())), phone.str("code"))
        assertEquals(v.str("code"), vault.code(v.obj("rosters").all("valid").first().record()))
    }

    private fun JsonElement.withoutD() = JsonObject(jsonObject - "d")

    @Test
    fun takesTheEnvelopesForWhatTheyAre() {
        fun check(c: JsonObject): Checked {
            val jwk: Jwk = Json.decodeFromJsonElement(c.getValue("jwk"))
            return sealer.verify(c.record("envelope"), { jwk }, c.str("aud"), c.getValue("types").jsonArray.map { it.jsonPrimitive.content }, now)
        }
        for (c in v.obj("envelopes").all("valid")) assertNull(check(c).error, c.str("name"))
        val wrong = v.obj("envelopes").all("invalid")
        assertTrue(wrong.size >= 10)
        for (c in wrong) assertEquals(c.str("error"), check(c).error, c.str("name"))
    }

    /** The request of the examples: what the phone shows of it, and that what it lets go opens with the request's own key and is for nothing else. */
    @Test
    fun aRequestIsReadAndAnsweredAsOnTheOtherSide() {
        val r = v.obj("release")
        val vaultId = v.str("vault")
        val q = assertNotNull(VaultQuestion.of(r.str("ask"), vaultId, kid("service"), now))
        assertEquals(r.str("req"), q.req)
        assertEquals(r.str("from"), kid("phone"))
        assertEquals(listOf("GET", "api.example.com", "/v1/things"), listOf(q.target.method, q.target.host, q.target.path))
        assertEquals(listOf("example", "one", "T-1", "made up"), listOf(q.project, q.chat, q.task, q.why))
        assertEquals(1L to 120L, q.scope.count.toLong() to q.scope.seconds.toLong())
        assertNull(VaultQuestion.of(r.str("ask"), "v_AAAAAAAAAAAAAAAAAAAAAA", kid("service"), now))
        assertNull(VaultQuestion.of(r.str("ask"), vaultId, kid("service"), q.until))
        val key = Base64Url.decode(r.str("key"))
        fun opened(box: Box, req: String = q.req) = sealer.openBox("aitrack-vault-release-v1", "$vaultId\n$req\n${q.part}", kid("phone"), box, kid("service"), ecdh(Base64Url.decode(v.obj("keys").obj("request").str("d"))))
        // As the computer's side closed it, and as this phone does.
        val theirs = v.obj("envelopes").all("valid").first { it.str("name") == "one secret let go" }.record("envelope")
        val body = Json.parseToJsonElement(Base64Url.decode(theirs.payload).decodeToString()).jsonObject.obj("body")
        assertEquals(q.req, body.str("req"))
        assertContentEquals(key, opened(Json.decodeFromJsonElement(body.getValue("box"))))
        val ours = VaultWriter(sealer, NoKeys).release(vaultId, q, kid("phone"), key)
        assertContentEquals(key, opened(ours))
        assertNull(opened(ours, vaultHash("another request")))
        // A form of the browser is another use: this version shows none.
        val fill = Base64Url.encode(Base64Url.decode(r.str("ask")).decodeToString().replace("\"use\":\"api\"", "\"use\":\"fill\"").encodeToByteArray())
        assertNull(VaultQuestion.of(fill, vaultId, kid("service"), now))
    }
}
