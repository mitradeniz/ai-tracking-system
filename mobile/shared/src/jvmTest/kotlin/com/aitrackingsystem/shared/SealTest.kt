package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** What TypeScript closed opens here, and nothing else does: protocol/vectors/seal.json. */
class SealTest {
    private val v: JsonObject = run {
        var dir = File("").absoluteFile
        while (!File(dir, "protocol/vectors/seal.json").exists()) dir = dir.parentFile
        Json.parseToJsonElement(File(dir, "protocol/vectors/seal.json").readText()).jsonObject
    }
    private val now = System.currentTimeMillis()
    private fun text(o: JsonObject, name: String) = o.getValue(name).jsonPrimitive.content
    private inline fun <reified T> read(e: JsonElement): T = Json.decodeFromJsonElement(e)

    private class SoftKey(d: String, val x963: ByteArray) {
        val private: PrivateKey = KeyFactory.getInstance("EC").generatePrivate(
            ECPrivateKeySpec(BigInteger(1, Base64Url.decode(d)), AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }),
        )
    }

    private class SoftCrypto(private val key: SoftKey) : JcaCrypto() {
        override fun encPublicKeyX963() = key.x963
        override fun agree(peerX963: ByteArray) = agreeWith(key.private, peerX963, null)
    }

    private class SoftSigner(private val key: SoftKey) : DeviceSigner {
        override val requiresPerson = false
        override fun publicKeyX963() = key.x963
        override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(key.private); update(data); sign() }
    }

    private inner class Dev(name: String) {
        val o = v.getValue(name).jsonObject
        val kid = text(o, "kid")
        val jwk: Jwk = read(o.getValue("jwk"))
        val enc: Jwk = read(o.getValue("enc"))
        val crypto = SoftCrypto(SoftKey(text(o, "encD"), x963Of(enc)))
        val sealer = Sealer(crypto, kid)
        val signer = EnvelopeSigner(SoftSigner(SoftKey(text(o, "d"), x963Of(jwk))), crypto)
    }

    private val mac = Dev("mac")
    private val phone = Dev("phone")
    private val project = text(v, "project")

    @Test
    fun opensHowAComputerIsDoing() {
        val record: Envelope = read(v.getValue("status"))
        val from = TrustedDevice(mac.kid, mac.jwk, mac.enc, "Mac", "typed", 0, computer = true)
        val told = assertNotNull(phone.sealer.openStatus(record, from, now))
        assertEquals(text(v, "statusAt").toLong(), told.at)
        val limit = VitalLimit("Claude Code", epochMs("2025-12-25T03:00:00.000Z")!!, true)
        assertEquals(Vitals("0.3.0", 37, Space(2_800_000_000, 17_179_869_184), Space(14_000_000_000, 494_384_795_648), 3, listOf(limit)), told.vitals)
        assertNull(phone.sealer.openStatus(record, from.copy(jwk = phone.jwk), now), "signed by somebody else")
        assertNull(phone.sealer.openStatus(record.copy(sig = record.sig.reversed()), from, now))
        assertNull(mac.sealer.openStatus(record, from, now), "for another device")
        assertNull(phone.sealer.openStatus(read(v.getValue("record")), from, now), "another kind of record")
        assertNull(phone.sealer.openStatus(record, from, told.at - 3_600_000), "from the future")
    }

    @Test
    fun opensWhatTypeScriptClosed() {
        assertEquals(mac.enc, phone.sealer.encKeyOf(read(v.getValue("record")), mac.jwk, now))
        val key = assertNotNull(phone.sealer.openGrant(read(v.getValue("grant")), mac.jwk, now))
        assertEquals(project, key.project)
        val jwkOf = { k: String -> if (k == mac.kid) mac.jwk else null }
        val keyOf = { k: String, id: String -> if (k == mac.kid && id == key.id) key else null }
        val content = assertNotNull(phone.sealer.openContent(v.getValue("doc"), project, "doc:board", jwkOf, keyOf))
        val expected = v.getValue("content").jsonObject
        assertEquals(expected.getValue("body"), content.body)
        assertEquals(text(expected, "seq").toLong(), content.seq)
        assertEquals(mac.kid, content.by)
        assertEquals(v.getValue("commandBody"), mac.sealer.unbox("command", phone.kid, read(v.getValue("command"))))
        assertEquals(v.getValue("resultBody"), phone.sealer.unbox("result:" + text(v, "commandId"), mac.kid, read(v.getValue("result"))))
    }

    @Test
    fun opensNothingElse() {
        val grant: Envelope = read(v.getValue("grant"))
        assertNull(phone.sealer.openGrant(grant, phone.jwk, now), "signed by another")
        assertNull(mac.sealer.openGrant(grant, mac.jwk, now), "for another device")
        assertNull(phone.sealer.encKeyOf(read(v.getValue("record")), phone.jwk, now))
        assertNull(phone.sealer.encKeyOf(read(v.getValue("record")), mac.jwk, 1), "from the future")
        val key = phone.sealer.openGrant(grant, mac.jwk, now)!!
        val doc = v.getValue("doc").jsonObject
        fun open(d: JsonElement, p: String = project, slot: String = "doc:board") = phone.sealer.openContent(d, p, slot, { if (it == mac.kid) mac.jwk else null }, { _, _ -> key })
        assertNull(open(doc, slot = "doc:manager"))
        assertNull(open(doc, p = "other"))
        for ((name, value) in mapOf("c" to "AAAA", "n" to "AAAAAAAAAAAAAAAA", "kid" to phone.kid, "sig" to "A".repeat(86))) {
            assertNull(open(JsonObject(doc + (name to kotlinx.serialization.json.JsonPrimitive(value)))), name)
        }
        // Not a point on the curve, and a box meant for another message.
        val box: Box = read(v.getValue("command"))
        assertNull(mac.sealer.unbox("command", phone.kid, box.copy(epk = box.epk.copy(x = box.epk.y))))
        assertNull(mac.sealer.unbox("command", mac.kid, box))
        assertNull(mac.sealer.unbox("result:x", phone.kid, box))
        assertNull(phone.sealer.openContent(null, project, "doc:board", { null }, { _, _ -> null }))
    }

    @Test
    fun opensAFileAndClosesOne() {
        val file = v.getValue("file").jsonObject
        val ref: FileRef = read(file.getValue("ref"))
        val closed: ClosedFile = read(file.getValue("closed"))
        assertEquals(text(file, "text"), phone.sealer.openFile(project, ref, closed)?.decodeToString())
        assertNull(phone.sealer.openFile("other", ref, closed))
        assertNull(phone.sealer.openFile(project, ref.copy(file = "0".repeat(32)), closed))
        assertNull(phone.sealer.openFile(project, ref.copy(key = "AAAA"), closed))
        val (mine, sealed) = phone.sealer.closeFile(project, byteArrayOf(1, 2, 3))
        assertEquals(listOf<Byte>(1, 2, 3), mac.sealer.openFile(project, mine, sealed)?.toList())
    }

    @Test
    fun writesEveryFieldTheOthersCheck() {
        val e = Json.encodeToJsonElement(Envelope.serializer(), phone.signer.sign("auth", "hub", JsonObject(emptyMap()), now)).jsonObject
        assertEquals(setOf("v", "alg", "kid", "payload", "sig"), e.keys)
        assertEquals(setOf("kty", "crv", "x", "y"), Json.encodeToJsonElement(Jwk.serializer(), phone.jwk).jsonObject.keys)
    }

    @Test
    fun closesACommandForOneComputer() {
        val body = phone.sealer.commandBody(mac.kid, mac.enc, project, "manager.message", JsonObject(mapOf("text" to kotlinx.serialization.json.JsonPrimitive("T-02 ne durumda?"))))
        assertEquals(setOf("box"), body.keys)
        assertEquals(v.getValue("commandBody"), mac.sealer.unbox("command", phone.kid, read(body.getValue("box"))))
        assertNull(phone.sealer.unbox("command", phone.kid, read(body.getValue("box"))))
        // For TypeScript to open: /tmp is only written when asked.
        System.getProperty("aitrack.out")?.let { File(it).writeText(Json.encodeToString(Envelope.serializer(), phone.signer.sign("command", mac.kid, body, now))) }
    }

    @Test
    fun believesOnlyTheComputerWhoseCodeWasTyped() {
        val store = mutableMapOf<String, String?>()
        val prefs = object : Prefs {
            override fun get(key: String) = store[key]
            override fun set(key: String, value: String?) { store[key] = value }
        }
        val record: Envelope = read(v.getValue("record"))
        val listed = HubDevice("Mac mini", "node", mac.jwk, "active", record)
        val trust = PhoneTrust(prefs, phone.sealer)
        assertNull(trust.addByCode(listOf(listed.copy(jwk = phone.jwk)), deviceCode(mac.jwk), now), "the hub lists another key")
        assertNull(trust.addByCode(listOf(listed), "123456", now))
        assertEquals(mac.enc, trust.addByCode(listOf(listed), deviceCode(mac.jwk).lowercase().replace("-", " "), now)?.enc)
        assertEquals(mac.jwk, PhoneTrust(prefs, phone.sealer).jwkOf(mac.kid), "kept")
        assertNull(trust.jwkOf(phone.kid))

        // Another computer: approved by the first. The approval may be old; one signed by nobody trusted is not taken.
        fun device(jwk: Jwk) = kotlinx.serialization.json.buildJsonObject {
            put("device", kotlinx.serialization.json.buildJsonObject {
                put("kind", kotlinx.serialization.json.JsonPrimitive("node"))
                put("kid", kotlinx.serialization.json.JsonPrimitive(deviceId(jwk)))
                put("name", kotlinx.serialization.json.JsonPrimitive("MacBook"))
                put("jwk", Json.encodeToJsonElement(Jwk.serializer(), jwk))
            })
        }
        val other: Jwk = read(v.getValue("command").jsonObject.getValue("epk"))
        val day = 24 * 3_600_000L
        val approval = mac.signer.sign("device.trust", "*", device(other), now - 3 * day)
        val byItself = phone.signer.sign("device.trust", "*", device(other), now - 3 * day)
        trust.sync(listOf(listed, HubDevice("x", "node", other, "active", null, byItself)), now)
        assertNull(trust.jwkOf(deviceId(other)))
        trust.sync(listOf(listed, HubDevice("x", "node", other, "active", null, approval)), now)
        assertEquals("MacBook", trust.get(deviceId(other))?.name)
        // Revoked; the old approval again does not bring it back.
        val gone = kotlinx.serialization.json.buildJsonObject { put("kid", kotlinx.serialization.json.JsonPrimitive(deviceId(other))) }
        val revocation = mac.signer.sign("device.revoke", "*", gone, now - day)
        trust.sync(listOf(listed, HubDevice("x", "node", other, "revoked", null, approval, revocation)), now)
        assertNull(trust.jwkOf(deviceId(other)))
        trust.sync(listOf(listed, HubDevice("x", "node", other, "active", null, approval)), now)
        assertNull(trust.jwkOf(deviceId(other)))
        assertNotNull(trust.jwkOf(mac.kid))
    }
}
