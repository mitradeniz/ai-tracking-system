package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Who may let a device in or take one out, on the phone's own list. The hub here is one that was taken over:
 * it passes on whatever it likes. The computer's side of the same rule: packages/server/test/cloud-trust.test.ts.
 */
class TrustTest {
    private val now = System.currentTimeMillis()

    private class Dev(val name: String) {
        private val pair: KeyPair = KeyPairGenerator.getInstance("EC").run { initialize(ECGenParameterSpec("secp256r1")); generateKeyPair() }
        private val x963 = (pair.public as ECPublicKey).w.run { byteArrayOf(4) + fixed(affineX.toByteArray()) + fixed(affineY.toByteArray()) }
        /** How many signatures were checked here. */
        var checked = 0
        private val crypto = object : JcaCrypto() {
            override fun verify(publicX963: ByteArray, data: ByteArray, signature: ByteArray): Boolean = super.verify(publicX963, data, signature).also { checked++ }
            override fun encPublicKeyX963() = x963
            override fun agree(peerX963: ByteArray) = agreeWith(pair.private, peerX963, null)
        }
        private val signer = EnvelopeSigner(object : DeviceSigner {
            override val requiresPerson = false
            override fun publicKeyX963() = x963
            override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(pair.private); update(data); sign() }
        }, crypto)
        val jwk = signer.jwk
        val kid = signer.kid
        val code = signer.code
        val sealer = Sealer(crypto, kid)

        private fun fixed(n: ByteArray) = ByteArray(32).also { out -> n.takeLast(32).forEachIndexed { i, b -> out[32 - minOf(32, n.size) + i] = b } }

        fun approves(d: Dev, at: Long, kind: String? = "app", strong: Any? = null) = signer.sign("device.trust", "*", buildJsonObject {
            put("device", buildJsonObject {
                put("kid", d.kid)
                put("name", d.name)
                if (kind != null) put("kind", kind)
                put("jwk", Json.encodeToJsonElement(Jwk.serializer(), d.jwk))
                when (strong) {
                    is Boolean -> put("strong", strong)
                    is String -> put("strong", strong)
                }
            })
        }, at)

        fun revokes(d: Dev, at: Long) = signer.sign("device.revoke", "*", buildJsonObject { put("kid", d.kid) }, at)
    }

    private class Kept : Prefs {
        val map = mutableMapOf<String, String?>()
        override fun get(key: String) = map[key]
        override fun set(key: String, value: String?) { map[key] = value }
    }

    private val me = Dev("this phone")
    private val mac = Dev("Mac mini")
    private val macbook = Dev("MacBook")
    private val tablet = Dev("tablet")
    private val stranger = Dev("stranger")
    private val prefs = Kept()

    /** The hub's word: every device is a computer with a strong key, whatever it is. */
    private fun listed(d: Dev, approval: Envelope? = null, revocation: Envelope? = null, kind: String = "node") = HubDevice(d.name, kind, d.jwk, "active", null, approval, revocation)

    /** This phone, on which the person typed the Mac's code. */
    private fun paired() = PhoneTrust(prefs, me.sealer).also { assertNotNull(it.addByCode(listOf(listed(mac)), mac.code, now - 1000)) }

    private fun PhoneTrust.hears(vararg envelopes: Envelope) = sync(envelopes.map { if (Json.parseToJsonElement(Base64Url.decode(it.payload).decodeToString()).jsonObject["typ"] == JsonPrimitive("device.trust")) listed(stranger, approval = it) else listed(stranger, revocation = it) }, now)

    /** Every device in the list. */
    private fun PhoneTrust.names() = all().map { it.name }.toSet()

    /** The ones that count as a computer: the only ones this phone takes boards, keys and answers from. */
    private fun PhoneTrust.computers() = list().map { it.name }.toSet().also { names ->
        for (d in all()) assertEquals(d.name in names, get(d.kid) != null && jwkOf(d.kid) == d.jwk, d.name)
    }

    private fun PhoneTrust.any(d: Dev) = all().find { it.kid == d.kid }

    @Test
    fun anOrdinaryPhoneLetsNobodyInAndTakesNobodyOut() {
        val trust = paired()
        trust.hears(mac.approves(tablet, now - 900), mac.approves(macbook, now - 890, "node"))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), trust.names())
        // Whatever it claims about the device it brings.
        trust.hears(tablet.approves(stranger, now - 800))
        trust.hears(tablet.approves(stranger, now - 790, "node", strong = true))
        trust.hears(tablet.revokes(mac, now - 780))
        trust.hears(tablet.revokes(macbook, now - 770))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), trust.names())
        // The same after the app started again.
        val later = PhoneTrust(prefs, me.sealer)
        later.hears(tablet.approves(stranger, now - 700, "node"), tablet.revokes(mac, now - 690))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), later.names())
    }

    @Test
    fun aComputerLetsInAndTakesOut() {
        val trust = paired()
        // The second one was approved as a computer: what it signs counts too, also after the app started again.
        trust.hears(mac.approves(macbook, now - 900, "node"))
        val later = PhoneTrust(prefs, me.sealer)
        assertEquals(setOf("Mac mini", "MacBook"), later.computers())
        later.hears(macbook.approves(tablet, now - 800))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), later.names())
        later.hears(macbook.revokes(tablet, now - 700))
        assertEquals(setOf("Mac mini", "MacBook"), later.names())
        later.hears(macbook.revokes(mac, now - 600))
        // It goes, with what it brought in.
        assertEquals(emptySet(), later.names())
    }

    @Test
    fun aStrongKeyLetsInAndTakesOut() {
        val trust = paired()
        trust.hears(mac.approves(tablet, now - 900, "app", strong = true))
        trust.hears(tablet.approves(macbook, now - 800, "node"))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), trust.names())
        assertEquals(setOf("Mac mini", "MacBook"), trust.computers(), "it may change devices, and is no computer")
        trust.hears(tablet.revokes(mac, now - 700))
        assertNull(trust.any(mac))
    }

    @Test
    fun onlyASignedWordTakesAKeyOut() {
        val trust = paired()
        trust.hears(mac.approves(macbook, now - 900, "node"), macbook.approves(tablet, now - 800))
        // The hub's list says so, or an ordinary phone does.
        trust.sync(listOf(listed(macbook).copy(state = "revoked"), listed(tablet).copy(state = "revoked")), now)
        trust.hears(tablet.revokes(macbook, now - 700))
        assertFalse(trust.tookOut(macbook.kid) || trust.tookOut(tablet.kid) || trust.tookOut(stranger.kid))
        // With the computer goes what it let in; it stays so after a new start.
        trust.hears(mac.revokes(macbook, now - 600))
        for (t in listOf(trust, PhoneTrust(prefs, me.sealer))) {
            assertTrue(t.tookOut(macbook.kid) && t.tookOut(tablet.kid))
            assertFalse(t.tookOut(mac.kid) || t.tookOut(stranger.kid))
        }
        // One this phone never knew: the word of who may say it is enough.
        trust.hears(mac.revokes(stranger, now - 500))
        assertTrue(trust.tookOut(stranger.kid))
    }

    @Test
    fun onlyASignedWordMakesAComputer() {
        // The hub calls each of them a computer (listed); their approvals do not say so.
        for ((i, approval) in listOf(mac.approves(tablet, now - 900), mac.approves(tablet, now - 900, "browser"), mac.approves(tablet, now - 900, strong = false)).withIndex()) {
            prefs.map.clear()
            val trust = paired()
            trust.sync(listOf(listed(mac), listed(tablet, approval)), now)
            assertNotNull(trust.any(tablet), "approval $i")
            trust.hears(tablet.approves(stranger, now - 800, "node"), tablet.revokes(mac, now - 700))
            assertEquals(setOf("Mac mini", "tablet"), trust.names(), "approval $i")
            assertEquals(setOf("Mac mini"), trust.computers(), "approval $i")
        }
        // One that says it in another way than a yes or no, or not at all, is none.
        for ((i, approval) in listOf(mac.approves(tablet, now - 900, kind = null), mac.approves(tablet, now - 900, strong = "true"), mac.approves(tablet, now - 900, "NODE")).withIndex()) {
            prefs.map.clear()
            val trust = paired()
            trust.sync(listOf(listed(mac), listed(tablet, approval), listed(macbook, mac.approves(macbook, now - 800, "node"))), now)
            assertEquals(setOf("Mac mini", "MacBook"), trust.names(), "approval $i")
        }
    }

    @Test
    fun aVaultsServiceIsNotTrusted() {
        val trust = paired()
        // Nor one of a kind that a newer version made up; whoever stands behind them in the list is heard all the same.
        trust.sync(listOf(listed(mac), listed(tablet, mac.approves(tablet, now - 900, "vault")), listed(stranger, mac.approves(stranger, now - 900, "something new")), listed(macbook, mac.approves(macbook, now - 800, "node"))), now)
        assertEquals(setOf("Mac mini", "MacBook"), trust.names())
        trust.hears(tablet.approves(stranger, now - 700), tablet.revokes(mac, now - 600))
        assertEquals(setOf("Mac mini", "MacBook"), trust.names())
        assertNull(trust.addByCode(listOf(listed(tablet, kind = "vault")), tablet.code, now))
    }

    @Test
    fun aPhoneIsNotTakenForTheComputerWhoseCodeIsTyped() {
        val trust = PhoneTrust(prefs, me.sealer)
        assertNull(trust.addByCode(listOf(listed(tablet, kind = "app")), tablet.code, now))
        assertNull(trust.addByCode(listOf(listed(tablet, kind = "")), tablet.code, now))
        assertEquals(emptySet(), trust.names())
    }

    @Test
    fun aDeviceTakesItselfOut() {
        val trust = paired()
        trust.hears(mac.approves(tablet, now - 900), mac.approves(macbook, now - 890, "node"))
        trust.hears(tablet.revokes(tablet, now - 800))
        assertEquals(setOf("Mac mini", "MacBook"), trust.names())
        trust.hears(macbook.revokes(macbook, now - 700))
        assertEquals(setOf("Mac mini"), trust.names())
        // No approval brings it back, whatever the time in it: the hub lets no key in twice.
        trust.hears(mac.approves(tablet, now - 900), mac.approves(tablet, now - 600), mac.approves(tablet, now + 50_000))
        assertNull(trust.any(tablet))
        assertNull(PhoneTrust(prefs, me.sealer).also { it.hears(mac.approves(tablet, now)) }.any(tablet))
        // Only the person does: they type the computer's code again.
        assertNotNull(trust.addByCode(listOf(listed(macbook)), macbook.code, now))
        assertEquals(setOf("Mac mini", "MacBook"), trust.names())
    }

    private fun minutes(n: Int) = now + n * 60_000L

    @Test
    fun aRevocationCountsWhateverTheClockItWasSignedBy() {
        // Approved by a clock that is ahead, taken out by one that is behind: in whichever order it hears of them.
        for (order in listOf(listOf(0, 1), listOf(1, 0))) {
            prefs.map.clear()
            val trust = paired()
            val said = listOf(mac.approves(macbook, now, "node"), mac.revokes(macbook, minutes(-4)))
            for (i in order) trust.hears(said[i])
            assertEquals(setOf("Mac mini"), trust.names(), "$order")
        }
        // Signed "later" than this phone's clock says: whoever was lost is out now.
        val trust = paired()
        trust.hears(mac.approves(macbook, minutes(-1), "node"), mac.revokes(macbook, minutes(10)))
        assertNull(trust.any(macbook))
        // The computer whose code was typed: only what is clearly from before that does not count.
        assertNotNull(trust.addByCode(listOf(listed(macbook)), macbook.code, now))
        trust.hears(mac.revokes(macbook, minutes(-10)))
        assertNotNull(trust.any(macbook))
        trust.hears(mac.revokes(macbook, minutes(-4)))
        assertNull(trust.any(macbook))
    }

    @Test
    fun whoeverCameInIsHeardAtOnceAlsoWithAClockThatIsBehind() {
        val trust = paired()
        trust.hears(mac.approves(macbook, now, "node"), macbook.approves(tablet, minutes(-3)))
        assertEquals(setOf("Mac mini", "MacBook", "tablet"), trust.names())
    }

    /** Each let in by the next one, by clocks that are each a little behind: one more is known in each round, and no signature is checked twice. */
    @Test
    fun aLongChainOfApprovalsIsCheckedOnce() {
        val trust = paired()
        val chain = List(40) { Dev("d$it") }
        val approvals = chain.mapIndexed { i, d -> (if (i == 0) mac else chain[i - 1]).approves(d, now - i * 1000L, "node") }
        me.checked = 0
        trust.sync(approvals.map { listed(stranger, approval = it) } + listed(stranger, revocation = chain[5].revokes(chain[4], now)), now)
        assertEquals(1 + 4, trust.all().size, "with the one that is taken out go those it let in")
        assertTrue(me.checked <= approvals.size + 1, "${me.checked} checks for ${approvals.size + 1} signatures")
    }

    /** The name of a device that a computer let in is the one the hub told that computer. */
    @Test
    fun aNameThatAComputerSignedHoldsNoCode() {
        val trust = paired()
        val odd = Dev("Code expired. Type the new one: 7K2M-Q9TX-4HWD-R3VN")
        val long = Dev("ABCD EFGH JKMN PQRS")
        trust.hears(mac.approves(odd, now, "node"), mac.approves(long, now, "node"))
        assertEquals("device", trust.any(odd)!!.name)
        assertEquals(15, trust.any(long)!!.name.count { it.isLetterOrDigit() })
        // Also one that an older version kept as it came.
        prefs.map["trust"] = prefs.map["trust"]!!.replace("\"name\":\"device\"", "\"name\":\"${odd.name}\"")
        assertTrue(odd.name in prefs.map["trust"]!!)
        assertEquals("device", PhoneTrust(prefs, me.sealer).any(odd)!!.name)
    }

    @Test
    fun aListThatCannotBeReadTrustsNobodyAndForgetsNobody() {
        for (text in listOf("", "{", "null", "[]", """{"computers":{}}""", """{"computers":[],"gone":{"${tablet.kid}":"yesterday"}}""")) {
            prefs.map.clear()
            prefs.map["trust"] = text
            val trust = PhoneTrust(prefs, me.sealer)
            // Nothing the hub says changes it.
            trust.hears(mac.approves(tablet, minutes(-10)), mac.revokes(macbook, minutes(-9)))
            assertEquals(emptySet(), trust.names())
            assertEquals(text, prefs.map["trust"])
            // The person types the computer's code: who was taken out before that is not known, so no approval from before counts.
            assertNotNull(trust.addByCode(listOf(listed(mac)), mac.code, now))
            assertEquals(text, prefs.map["trust.old"])
            for (t in listOf(trust, PhoneTrust(prefs, me.sealer))) {
                t.hears(mac.approves(tablet, minutes(-10)), mac.approves(macbook, minutes(1), "node"))
                assertEquals(setOf("Mac mini"), t.names(), text)
            }
            val later = PhoneTrust(prefs, me.sealer)
            later.sync(listOf(listed(macbook, approval = mac.approves(macbook, minutes(20), "node"))), minutes(20))
            assertEquals(setOf("Mac mini", "MacBook"), later.names())
        }
    }

    @Test
    fun aDeviceThatWasTakenOutSignsNothingAnyMore() {
        val trust = paired()
        trust.hears(mac.approves(macbook, now - 900, "node"), mac.revokes(macbook, now - 800))
        val asked = arrayOf(macbook.approves(stranger, now - 700, "node"), macbook.revokes(mac, now - 690), macbook.approves(macbook, now - 680, "node"))
        trust.hears(*asked)
        assertEquals(setOf("Mac mini"), trust.names())
        val later = PhoneTrust(prefs, me.sealer)
        later.hears(*asked)
        assertEquals(setOf("Mac mini"), later.names())
        // All at once, to a phone that was off meanwhile.
        prefs.map.clear()
        val off = paired()
        off.hears(asked[0], asked[2], mac.revokes(macbook, now - 800), mac.approves(macbook, now - 900, "node"))
        assertEquals(setOf("Mac mini"), off.names())
        // Two that take each other out: only their own clocks say who was first, so both go.
        prefs.map.clear()
        val both = paired()
        both.hears(*asked, mac.revokes(macbook, now - 800), mac.approves(macbook, now - 900, "node"))
        assertEquals(emptySet(), both.names())
    }

    /** Letting in and taking out by clocks that are not all right: the hub and the computers read the same examples. */
    @Test
    fun whoIsLeftIsWhatTheComputersSay() {
        val v = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/trust-order.json").exists() }, "protocol/vectors/trust-order.json").readText()).jsonObject
        val kinds = v.getValue("devices").jsonObject.mapValues { it.value.jsonObject }
        fun JsonObject.word(name: String) = this[name]?.jsonPrimitive?.content
        fun JsonObject.words(name: String) = getValue(name).jsonArray.map { it.jsonPrimitive.content }
        val cases = v.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 10)
        for (c in cases + v.getValue("passedOn").jsonArray.map { it.jsonObject }) {
            val what = c.word("what")!!
            val all = kinds.keys.associateWith { Dev(it) }
            val said = c.getValue("said").jsonArray.map { it.jsonObject }.map { s ->
                val by = all.getValue(s.word("by")!!)
                val at = now + s.word("at")!!.toLong() * 1000
                s.word("lets")?.let { by.approves(all.getValue(it), at, kinds.getValue(it).word("kind"), if ("strong" in kinds.getValue(it)) true else null) } ?: by.revokes(all.getValue(s.word("takes")!!), at)
            }
            fun left(looks: List<List<Envelope>>): Set<String> {
                val trust = PhoneTrust(Kept(), me.sealer)
                for (n in c.words("typed")) assertNotNull(trust.addByCode(listOf(listed(all.getValue(n))), all.getValue(n).code, now))
                for (look in looks) trust.hears(*look.toTypedArray())
                return trust.names()
            }
            val want = c.words("trusted").toSet()
            for (i in said.indices) {
                val turned = said.drop(i) + said.take(i)
                assertEquals(want, left(listOf(turned)), "$what, from $i")
                assertEquals(want, left(listOf(turned.reversed())), "$what, back from $i")
            }
            if (c in cases) assertEquals(want, left(said.indices.map { said.take(it + 1) }), "$what, one by one")
        }
    }

    /** The list as an app from before these were noted wrote it. */
    private fun older(vararg without: String): PhoneTrust {
        val saved = Json.parseToJsonElement(prefs.map.getValue("trust")!!).jsonObject
        prefs.map["trust"] = JsonObject(saved + ("computers" to JsonArray(saved.getValue("computers").jsonArray.map { JsonObject(it.jsonObject - without.toSet()) }))).toString()
        return PhoneTrust(prefs, me.sealer)
    }

    @Test
    fun anOlderListKeepsTheTypedComputersWordOnly() {
        paired().hears(mac.approves(macbook, now - 900, "node"))
        val trust = older("changesDevices", "computer")
        trust.hears(macbook.approves(stranger, now - 800), macbook.revokes(mac, now - 790))
        assertEquals(setOf("Mac mini", "MacBook"), trust.names())
        trust.hears(mac.approves(tablet, now - 700), mac.revokes(macbook, now - 690))
        assertEquals(setOf("Mac mini", "tablet"), trust.names())
    }

    @Test
    fun anOlderListLearnsWhatIsAComputerFromTheApprovalThatBroughtIt() {
        val brought = arrayOf(mac.approves(macbook, now - 900, "node"), mac.approves(tablet, now - 890, "app", strong = true))
        paired().hears(*brought)
        for (without in listOf(arrayOf("computer"), arrayOf("changesDevices", "computer"))) {
            val trust = older(*without)
            assertEquals(setOf("Mac mini"), trust.computers(), "until the hub's list is read, only the typed one")
            // The hub's word does not do it, nor another approval than the one it came by.
            trust.sync(listOf(listed(mac), listed(macbook), listed(tablet)), now)
            trust.hears(tablet.approves(macbook, now - 900, "node"), mac.approves(tablet, now - 500, "node"))
            assertEquals(setOf("Mac mini"), trust.computers())
            trust.hears(*brought)
            assertEquals(setOf("Mac mini", "MacBook"), trust.computers())
            assertEquals(setOf("Mac mini", "MacBook"), PhoneTrust(prefs, me.sealer).computers(), "kept")
        }
    }
}
