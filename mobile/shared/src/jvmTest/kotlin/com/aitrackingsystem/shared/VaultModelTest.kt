package com.aitrackingsystem.shared

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Phones with a vault, and a hub that keeps the real one's rules for it (hub/server/vaults.go). Made-up secrets only. */
class VaultModelTest {
    private companion object {
        const val SECRET = "made-up password: ğüşiöç 1"
        const val SECOND = "made-up password 2"
        const val CODE = "MADEUPTOTPSECRET"
    }

    private object Crypto : JcaCrypto() {
        private val own = looseKey()
        override fun encPublicKeyX963() = own.publicX963
        /** The phone's encryption key opens nothing of a vault: only what its service sends. */
        @Volatile var opens = false
        override fun agree(peerX963: ByteArray): ByteArray = if (opens) looseAgree(own.half, peerX963) else error("the phone's encryption key opens nothing of a vault")
    }

    private class MapFiles : VaultFiles {
        val map = ConcurrentHashMap<String, String>()
        @Volatile var full = false
        @Volatile var fullNote = false
        override fun read(name: String) = map[name]
        override fun write(name: String, text: String) { if (full || fullNote && name == "note") throw java.io.IOException("no room"); map[name] = text }
        override fun add(name: String, line: String) { if (full) throw java.io.IOException("no room"); map.merge(name, line + "\n") { a, b -> a + b } }
        override fun delete(name: String) { map.remove(name) }
        override fun names() = map.keys.toList()
        override fun clear() = map.clear()
    }

    private val hub = FakeVaultHub(Crypto)
    /** The hub says of every vault that it was removed. */
    @Volatile private var says410 = false
    private val phones = CopyOnWriteArrayList<TestPhone>()

    @AfterTest
    fun end() = runBlocking { phones.forEach { it.model.close() } }

    private inner class TestPhone(val files: MapFiles = MapFiles(), idle: Long = 120_000, showing: Long = 30_000, keeping: Long = 300_000) {
        /** Every question to the person, and what they do: anything thrown is a no. */
        val asked = CopyOnWriteArrayList<Confirm.Vault>()
        @Volatile var answer: (Confirm.Vault) -> Unit = {}
        @Volatile var member: LooseKey? = Crypto.looseKey()
        val day = Crypto.looseKey()
        private fun ask(what: Confirm) { asked += what as Confirm.Vault; answer(what) }

        val signer = object : VaultSigner {
            override val vaultJwk get() = member?.let { jwkOf(it.publicX963) }
            override suspend fun vaultRecord(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope {
                val k = member ?: throw NoticeException(Say.VaultNoSigner)
                ask(what)
                val payload = recordPayload(typ, body, now)
                return Envelope(kid = deviceId(jwkOf(k.publicX963)), payload = payload, sig = signatureText(Crypto.looseSign(k.half, (Protocol.RECORD_CONTEXT + payload).encodeToByteArray())))
            }
            override suspend fun vaultEnvelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm): Envelope {
                val k = member ?: throw NoticeException(Say.VaultNoSigner)
                ask(what)
                val payload = envelopePayload(Crypto, typ, aud, body, now, 60_000)
                return Envelope(kid = deviceId(jwkOf(k.publicX963)), payload = payload, sig = signatureText(Crypto.looseSign(k.half, (Protocol.CONTEXT + payload).encodeToByteArray())))
            }
        }
        val keys = object : VaultKeys {
            @Volatile var open: LooseKey? = null
            @Volatile var release: LooseKey? = null
            override val soft = false
            override fun able() = VaultAble.Ready
            override fun openX963() = open?.publicX963
            override fun releaseX963() = release?.publicX963
            override fun make() { open = Crypto.looseKey(); release = Crypto.looseKey() }
            override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray { val k = open ?: throw KeyGone(); ask(what); return Crypto.looseAgree(k.half, peerX963) }
            override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (ByteArray) -> ByteArray): ByteArray { val k = open ?: throw KeyGone(); ask(what); return FakeVaultService.release(Crypto, k, release!!, peerX963, payload) }
            override fun forget() { open = null; release = null }
        }
        private val everyday = object : DeviceSigner {
            override val requiresPerson = false
            override fun publicKeyX963() = day.publicX963
            override fun sign(data: ByteArray) = Crypto.looseSign(day.half, data)
        }
        private val sealer = Sealer(Crypto, deviceId(jwkOf(day.publicX963)))
        @Volatile var online = true
        private val link = Hub("https://hub", "hub", EnvelopeSigner(everyday, Crypto), sealer, object : Transport by hub {
            override suspend fun request(method: String, url: String, token: String?, body: String?) = if (says410 && "/v1/vaults" in url) HttpAnswer(410, "{}") else hub.request(method, url, token, body)
        })
        private val idleFor = idle
        private val showFor = showing
        private val keepFor = keeping
        // The numbers of a real kit are tried in VaultPartsTest; here the smaller ones, so that this is not slow.
        @Volatile var patience = 5_000L
        private fun start() = VaultModel(Crypto, jwkOf(day.publicX963), signer, keys, files, { link.takeIf { online } }, { "https://hub.example.com" }, Dispatchers.Default, VaultKits(Crypto, sealer, Dispatchers.Default, listOf(64 * 1024)), idleFor, showFor, keepFor, patience)
        @Volatile var model = start()
        val view get() = model.view.value
        val kid get() = signer.vaultJwk!!.let(::deviceId)
        init { phones += this }

        suspend fun until(what: String = "", test: (VaultView) -> Boolean): VaultView = try {
            withTimeout(10_000) { model.view.first(test) }
        } catch (e: Exception) {
            throw AssertionError("$what: $view")
        }

        /** The app was closed and opened again: only what is on the disk is there. */
        suspend fun restart() {
            model.close()
            model = start()
            until("restarted") { it.stage != VaultView.Stage.Loading }
        }
        suspend fun look(what: String = "", test: (VaultView) -> Boolean): VaultView { model.look(); return until(what, test) }

        /** From nothing to a vault whose kit was tried: its page and words. */
        suspend fun begin(): FreshKit {
            until { it.stage == VaultView.Stage.None }
            assertTrue(model.setUp(), "$view")
            val kit = assertNotNull(view.fresh)
            model.kitSaved()
            assertTrue(model.tryKit("Written by the app:\n${kit.text}\n", kit.words, "Trial"), "$view")
            until("ready and sent") { it.stage == VaultView.Stage.Ready && it.waiting == 0 && it.hub == VaultHub.Same }
            return kit
        }
        suspend fun add(title: String, secrets: Map<SecretKind, VaultSecret?> = mapOf(SecretKind.Password to VaultSecret(SECRET))): VaultEntry {
            assertTrue(model.save(VaultDraft(null, null, title, "me@example.com", listOf("https://shop.example.com"), listOf("home"), secrets)), "$view")
            return entry(title)
        }
        fun entry(title: String) = view.items.single { it.text.title == title }
        suspend fun change(e: VaultEntry, title: String = e.text.title, secrets: Map<SecretKind, VaultSecret?> = emptyMap()) = model.save(VaultDraft(e.item, e.sides.first().ver, title, e.text.account, e.text.sites, e.text.tags, secrets))
        suspend fun secret(title: String, kind: SecretKind = SecretKind.Password, side: Int = 0): VaultSecret {
            val e = entry(title)
            assertTrue(model.reveal(e.item, e.sides[side].ver, kind), "$view")
            return view.shown!!.secret
        }
        fun took(work: suspend () -> Unit): List<VaultStep> { asked.clear(); runBlocking { work() }; return asked.map { it.step } }
    }

    /** The second phone, let in with the kit while the first stays: "gone" null. */
    private suspend fun recovered(kit: FreshKit, gone: Set<String> = emptySet()): Pair<TestPhone, FreshKit> {
        val b = TestPhone()
        b.until { it.stage == VaultView.Stage.None }
        assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}")
        assertTrue(b.model.recover(gone), "${b.view}")
        val next = assertNotNull(b.view.fresh)
        b.model.kitSaved()
        assertTrue(b.model.tryKit(next.text, next.words, "Trial"), "${b.view}")
        b.until("ready") { it.stage == VaultView.Stage.Ready && it.waiting == 0 }
        return b to next
    }

    @Test
    fun nothingIsKeptBeforeTheKitWasTried() = runBlocking {
        val a = TestPhone()
        a.until { it.stage == VaultView.Stage.None }
        assertEquals(listOf(VaultStep.Make), a.took { assertTrue(a.model.setUp()) })
        val kit = a.view.fresh!!
        assertEquals(6, kit.words.size)
        assertEquals(VaultView.Stage.Setup, a.view.stage)
        assertFalse(a.model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())))
        assertEquals(0, a.view.count)
        assertFalse(a.model.tryKit(kit.text, kit.words.reversed(), "Trial"))
        assertEquals(Say.VaultWrongWords, a.view.problem)
        assertFalse(a.model.tryKit("no kit", kit.words, "Trial"))
        assertEquals(Say.VaultNoKit, a.view.problem)
        // The words are nowhere in what is saved, and the page says no word of what it opens.
        assertTrue(kit.words.none { w -> Regex("\\b$w\\b").containsMatchIn(kit.text) })
        assertEquals(listOf(VaultStep.Trial, VaultStep.Show, VaultStep.Tried), a.took { assertTrue(a.model.tryKit(kit.text, kit.words, "Trial"), "${a.view}") })
        assertNull(a.view.fresh)
        assertEquals(VaultView.Stage.Ready, a.view.stage)
        assertTrue(a.view.items.single().trial)
    }

    @Test
    fun addsFindsChangesAndDeletes() = runBlocking {
        val a = TestPhone()
        a.begin()
        assertEquals(listOf(VaultStep.Save), a.took { a.add("Örnek mağaza", mapOf(SecretKind.Password to VaultSecret(SECRET), SecretKind.Code to VaultSecret(CODE), SecretKind.Note to VaultSecret("made-up note"))) })
        a.add("Example API", mapOf(SecretKind.Api to VaultSecret("made-up-api-key")))
        assertEquals(listOf("Örnek mağaza"), a.view.items.search("ORNEK magaza").map { it.text.title })
        assertEquals(2, a.view.items.search("shop.example").size)
        assertEquals(0, a.view.items.search("made-up").size)
        assertEquals(CODE, a.secret("Örnek mağaza", SecretKind.Code).secret)
        assertEquals("made-up note", a.secret("Örnek mağaza", SecretKind.Note).secret)

        // Another title opens nothing, and the secret goes along as it was closed.
        val parts = a.entry("Örnek mağaza").sides.single().parts
        assertEquals(listOf(VaultStep.Save), a.took { assertTrue(a.change(a.entry("Örnek mağaza"), "Mağaza")) })
        assertEquals(parts, a.entry("Mağaza").sides.single().parts)
        // Another password: the one before is kept beside it, each with the day it ended, and can be forgotten.
        a.model.hideShown()
        assertEquals(listOf(VaultStep.Keep, VaultStep.Save), a.took { assertTrue(a.change(a.entry("Mağaza"), secrets = mapOf(SecretKind.Password to VaultSecret(SECOND)))) })
        val now = a.secret("Mağaza")
        assertEquals(SECOND to listOf(SECRET), now.secret to now.old.map { it.secret })
        for (n in 1..6) assertTrue(a.change(a.entry("Mağaza"), secrets = mapOf(SecretKind.Password to VaultSecret("made-up $n"))))
        assertEquals(listOf("made-up 5", "made-up 4", "made-up 3", "made-up 2", "made-up 1"), a.secret("Mağaza").old.map { it.secret })
        assertEquals(9, a.entry("Mağaza").history.size)
        val e = a.entry("Mağaza")
        assertTrue(a.model.forgetOld(e.item, e.sides.single().ver))
        assertEquals("made-up 6" to emptyList(), a.secret("Mağaza").let { it.secret to it.old })

        // What stands on a screen is changed only if it is still that.
        assertFalse(a.model.save(VaultDraft(e.item, e.sides.single().ver, "old", "", emptyList(), emptyList(), emptyMap())))
        assertEquals(Say.VaultChanged, a.view.problem)
        assertTrue(a.model.delete(e.item, a.entry("Mağaza").sides.map { it.ver }))
        assertEquals(listOf("Example API", "Trial"), a.view.items.map { it.text.title })
        a.look("sent") { it.waiting == 0 }
        // Neither here nor at the hub is anything left of what was replaced or deleted.
        assertEquals(2, hub.vaults.values.single().bodies.size)
        assertEquals(2, a.files.names().count { it.startsWith("b-") })
    }

    @Test
    fun worksWithoutTheHubAndSendsLater() = runBlocking {
        val a = TestPhone()
        a.begin()
        hub.down = true
        a.add("Train")
        assertTrue(a.entry("Train").waits)
        a.restart()
        assertFalse(a.view.open)
        assertEquals(2, a.view.count)
        assertTrue(a.model.unlock())
        assertEquals(SECRET, a.secret("Train").secret)
        assertEquals(1, a.look { it.hub == VaultHub.Unreached }.waiting)
        hub.down = false
        a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        assertFalse(a.entry("Train").waits)
        assertEquals(VaultView.Stage.Ready, a.view.stage)
    }

    @Test
    fun anAnswerThatWasLostDoesNothingTwice() = runBlocking {
        val a = TestPhone()
        a.begin()
        hub.loses = { it.endsWith("/changes") }
        a.add("Once")
        a.look { it.hub == VaultHub.Unreached }
        assertEquals(1, a.view.waiting)
        hub.loses = { false }
        a.look { it.waiting == 0 }
        assertEquals(2, hub.vaults.values.single().seqs.size)
        assertEquals(1, a.view.items.count { it.text.title == "Once" })
    }

    @Test
    fun aNoOfThePersonChangesNothing() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("Kept")
        a.look { it.waiting == 0 }
        fun kept() = a.files.map.toMap() - "note"
        val before = kept()
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        val e = a.entry("Kept")
        assertFalse(a.model.save(VaultDraft(null, null, "No", "", emptyList(), emptyList(), mapOf(SecretKind.Password to VaultSecret(SECOND)))))
        assertFalse(a.model.delete(e.item, e.sides.map { it.ver }))
        assertFalse(a.model.reveal(e.item, e.sides.single().ver, SecretKind.Password))
        assertFalse(a.model.newKit())
        assertEquals(Say.NotConfirmed to null, a.view.problem to a.view.shown)
        assertEquals(before, kept())
        assertEquals(0, a.view.waiting)
        a.answer = {}
        a.files.full = true
        assertFalse(a.model.save(VaultDraft(null, null, "No room", "", emptyList(), emptyList(), emptyMap())))
        assertEquals(Say.VaultNotKept, a.view.problem)
        a.files.full = false
        a.restart()
        a.model.unlock()
        assertEquals(listOf("Kept", "Trial"), a.view.items.map { it.text.title })
    }

    @Test
    fun locksByItselfAndHidesWhatItShowed() = runBlocking {
        val a = TestPhone(idle = 1_500, showing = 300)
        a.begin()
        a.add("Short")
        a.secret("Short")
        a.until("hidden") { it.shown == null && it.open }
        a.secret("Short")
        a.until("locked") { !it.open }
        assertTrue(a.view.items.isEmpty() && a.view.shown == null)
        // Locked while the person was asked: what they said yes to is not shown any more.
        assertTrue(a.model.unlock())
        val e = a.entry("Short")
        a.answer = { a.model.lock() }
        assertFalse(a.model.reveal(e.item, e.sides.single().ver, SecretKind.Password))
        assertEquals(Triple(Say.VaultLocked, null, false), Triple(a.view.problem, a.view.shown, a.view.open))
        assertFalse(a.view.toString().contains("made-up"))
    }

    @Test
    fun aNewPhoneHasAllFromThePageAndTheWords() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop", mapOf(SecretKind.Password to VaultSecret(SECRET), SecretKind.Code to VaultSecret(CODE)))
        a.add("Deleted").let { a.model.delete(it.item, it.sides.map { s -> s.ver }) }
        a.look { it.waiting == 0 }
        a.online = false

        val b = TestPhone()
        b.until { it.stage == VaultView.Stage.None }
        assertFalse(b.model.openKit(kit.text, KitWords.pick(Crypto::random)))
        assertEquals(Say.VaultWrongWords, b.view.problem)
        assertEquals(emptyList(), b.took { assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}") })
        val found = b.view.found!!
        assertEquals(listOf(2, a.kid, false), listOf(found.items, found.by, found.inside))
        assertEquals(listOf(a.kid), found.phones.map { it.kid })
        // One question for the titles, one for all that is closed for this phone.
        assertEquals(listOf(VaultStep.Unlock, VaultStep.CloseAll), b.took { assertTrue(b.model.recover(setOf(a.kid)), "${b.view}") })
        assertEquals(VaultView.Stage.Setup, b.view.stage)
        val next = b.view.fresh!!
        assertNotEquals(kit.words, next.words)
        b.model.kitSaved()
        assertTrue(b.model.tryKit(next.text, next.words, "Trial"), "${b.view}")
        assertEquals(listOf("Shop", "Trial"), b.view.items.map { it.text.title })
        assertEquals(SECRET, b.secret("Shop").secret)
        assertEquals(CODE, b.secret("Shop", SecretKind.Code).secret)
        // The lost phone could open these: until they are changed they stand in the list.
        assertEquals(listOf(a.kid) to listOf("Shop", "Trial"), b.view.lost to b.view.toChange.map { it.text.title })
        assertTrue(b.change(b.entry("Shop"), secrets = mapOf(SecretKind.Password to VaultSecret(SECOND))))
        assertEquals(listOf("Trial"), b.view.toChange.map { it.text.title })
        assertTrue(b.model.notLost())
        assertTrue(b.view.toChange.isEmpty())
        assertNull(b.view.kitUsed)
        b.look { it.waiting == 0 }

        // The phone that is out gets nothing any more; the page that was used is of no use.
        a.online = true
        a.look { it.hub == VaultHub.Refused }
        val c = TestPhone()
        assertFalse(c.model.openKit(kit.text, kit.words))
        assertEquals(Say.VaultOldKit, c.view.problem)
        assertTrue(c.model.openKit(next.text, next.words), "${c.view}")
    }

    @Test
    fun aRecoveryThatWasBrokenOffGoesOn() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}")
        b.answer = { if (it.step == VaultStep.CloseAll) throw NoticeException(Say.NotConfirmed) }
        assertFalse(b.model.recover(setOf(a.kid)))
        b.until { it.stage == VaultView.Stage.Setup && it.shut.size == 2 && it.needsKit }
        b.answer = {}
        b.restart()
        assertTrue(b.view.needsKit)
        assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}")
        assertTrue(b.view.found!!.inside)
        assertTrue(b.model.recover(emptySet()), "${b.view}")
        assertEquals(Triple(0, 0, false), Triple(b.view.unclosed, b.view.shut.size, b.view.needsKit))
        assertEquals(SECRET, b.secret("Shop").secret)
        // Its new page was lost with the app: another one is made.
        assertTrue(b.model.newKit(), "${b.view}")
        val next = b.view.fresh!!
        assertTrue(b.model.tryKit(next.text, next.words, "Trial"), "${b.view}")
        assertEquals(VaultView.Stage.Ready, b.view.stage)
    }

    @Test
    fun theAnswerToARecoveryWasLost() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        hub.loses = { it.endsWith("/rosters") }
        assertFalse(b.model.recover(setOf(a.kid)))
        hub.loses = { false }
        // The hub has this phone in already, and here nothing says so.
        b.restart()
        assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}")
        assertTrue(b.model.recover(setOf(a.kid)), "${b.view}")
        assertEquals(SECRET, b.secret("Shop").secret)
    }

    @Test
    fun twoPhonesChangeTheSameItem() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look("told of the kit") { it.kitUsed != null && it.phones.size == 2 && !it.open }
        assertTrue(a.model.kitUseSeen())
        assertNull(a.view.kitUsed)
        assertTrue(a.model.unlock(), "${a.view}")
        a.add("Shop")
        a.look { it.waiting == 0 }
        b.look { it.items.size == 2 }
        assertEquals(SECRET, b.secret("Shop").secret)

        // Both without a connection.
        a.online = false
        b.online = false
        assertTrue(a.change(a.entry("Shop"), "Shop A", mapOf(SecretKind.Password to VaultSecret("made-up A"))))
        assertTrue(b.change(b.entry("Shop"), "Shop B", mapOf(SecretKind.Password to VaultSecret("made-up B"))))
        a.online = true
        b.online = true
        a.look { it.waiting == 0 }
        b.look { it.waiting == 0 && it.items.any { e -> e.conflict } }
        a.look { it.items.any { e -> e.conflict } }
        for (p in listOf(a, b)) assertEquals(setOf("Shop A", "Shop B"), p.view.items.single { it.conflict }.sides.map { it.text.title }.toSet())
        val e = b.view.items.single { it.conflict }
        // Neither is changed or lost before the person has chosen.
        assertFalse(b.change(e, "x"))
        assertTrue(b.model.choose(e.item, e.sides.single { it.text.title == "Shop A" }.ver, both = true), "${b.view}")
        for (t in listOf("A", "B")) assertEquals("made-up $t", b.secret("Shop $t").secret)
        b.look { it.waiting == 0 }
        a.look { it.items.size == 3 && it.items.none { e -> e.conflict } }
        for (t in listOf("A", "B")) assertEquals("made-up $t", a.secret("Shop $t").secret)
        assertEquals(VaultView.Stage.Ready to VaultView.Stage.Ready, a.view.stage to b.view.stage)

        // Deleted on one, changed on the other without knowing: it stays, and says so.
        a.online = false
        assertTrue(a.change(a.entry("Shop A"), "Shop C"))
        b.entry("Shop A").let { assertTrue(b.model.delete(it.item, it.sides.map { s -> s.ver })) }
        b.look { it.waiting == 0 }
        a.online = true
        a.look { it.waiting == 0 && it.items.any { e -> e.deletedBy == b.kid } }
        b.look { it.items.any { e -> e.text.title == "Shop C" } }
        assertEquals(b.kid, b.entry("Shop C").deletedBy)
    }

    @Test
    fun whatWaitedIsClosedAnewForWhoIsInNow() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        a.add("Before")
        a.look { it.waiting == 0 }
        b.look { it.items.size == 2 }
        // "a" writes on a train; meanwhile "c" comes with the kit of "b", and "b" goes.
        a.online = false
        a.add("Train")
        assertTrue(a.change(a.entry("Train"), "Train 2"))
        assertTrue(a.change(a.entry("Before"), "Before 2"))
        assertTrue(b.model.newKit(), "${b.view}")
        val kit = b.view.fresh!!
        assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"))
        b.look { it.waiting == 0 }
        val (c, _) = recovered(kit, setOf(b.kid))
        a.online = true
        a.look { it.again && !it.open }
        assertEquals(3, a.view.waiting)
        assertTrue(a.model.again(), "${a.view}")
        a.look("sent") { it.waiting == 0 && !it.again }
        assertEquals(1, a.took { }.size + 1)
        c.look { it.items.size == 3 }
        assertEquals(setOf("Before 2", "Train 2", "Trial"), c.view.items.map { it.text.title }.toSet())
        assertEquals(SECRET, c.secret("Train 2").secret)
        assertEquals(SECRET, c.secret("Before 2").secret)
        assertEquals(0, c.view.unclosed)
        assertTrue(hub.vaults.values.single().book.newest.member(b.kid) == null)
    }

    @Test
    fun aPhoneIsTakenOut() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        b.add("Shared")
        b.look { it.waiting == 0 }
        a.look { it.phones.size == 2 }
        a.model.unlock()
        assertTrue(a.model.takeOut(b.kid, "B"), "${a.view}")
        assertEquals(listOf(a.kid), a.view.phones.map { it.kid })
        assertEquals(setOf("Shared", "Trial"), a.view.toChange.map { it.text.title }.toSet())
        assertTrue(a.change(a.entry("Shared"), "Shared 2", mapOf(SecretKind.Password to VaultSecret(SECOND))), "${a.view}")
        a.look { it.waiting == 0 }
        // What is written now is closed for nobody who is out, not even with a sweep key from before.
        val body = hub.vaults.values.single().bodies.values.map { Json.decodeFromJsonElement<VaultItem>(Payload.read(it)!!) }.single { i -> i.item == a.entry("Shared 2").item }
        assertTrue(body.parts.single().wraps.none { it.to == b.kid })
        b.look { it.hub == VaultHub.Refused }
        // What it writes all the same reaches nobody.
        assertTrue(b.change(b.entry("Shared"), "Shared by B"))
        b.look { it.hub == VaultHub.Refused }
        a.look { it.items.size == 2 }
        assertEquals("Shared 2", a.entry("Shared 2").text.title)
    }

    @Test
    fun aHubThatLostEverythingGetsItAgain() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("Shop")
        assertTrue(a.change(a.entry("Shop"), "Shop 2"))
        a.look { it.waiting == 0 }
        hub.vaults.clear()
        a.add("Later")
        a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        assertEquals(3, hub.vaults.values.single().bodies.size)
        assertEquals(4, hub.vaults.values.single().seqs.size)
        assertEquals(VaultView.Stage.Ready, a.view.stage)
    }

    @Test
    fun anUntrueHubIsNoticed() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("One")
        a.look { it.waiting == 0 }
        val (b, next) = recovered(kit)
        // It leaves out a change in the middle.
        b.add("Two")
        b.add("Three")
        b.look { it.waiting == 0 }
        val left = hub.vaults.values.single().seqs.size - 1L
        hub.lies = { path, o -> if ("/changes?" in path) JsonObject(o + ("changes" to JsonArray(o.getValue("changes").jsonArray.filter { it.jsonObject.getValue("seq").jsonPrimitive.content.toLong() != left }))) else o }
        a.look { it.stage == VaultView.Stage.Behind }
        a.model.unlock()
        assertTrue(a.view.items.none { it.text.title == "Two" })
        hub.lies = { _, o -> o }
        a.look { it.stage == VaultView.Stage.Ready && it.items.size == 4 }

        // It changes what is in a body.
        b.add("Four")
        b.look { it.waiting == 0 }
        hub.lies = { path, o -> if ("/bodies/" in path) buildJsonObject { put("text", (o.getValue("text") as JsonPrimitive).content.let { it.dropLast(8) + "AAAAAAAA" }) } else o }
        a.look { it.stage == VaultView.Stage.Behind }
        assertTrue(a.view.items.none { it.text.title == "Four" })
        hub.lies = { _, o -> o }
        a.look { it.stage == VaultView.Stage.Ready && it.items.size == 5 }

        // It shows a new phone the vault as it was before the kit was made.
        hub.lies = { path, o -> if ("/rosters?" in path) JsonObject(o + ("rosters" to JsonArray(emptyList<JsonElement>().ifEmpty { o.getValue("rosters").jsonArray.filter { r -> Json.decodeFromJsonElement<Envelope>(r).let { Payload.read(it.payload)!!.getValue("body").jsonObject.number("n")!! <= 2 } } }))) else o }
        val c = TestPhone()
        assertFalse(c.model.openKit(next.text, next.words))
        assertEquals(Say.VaultOldHistory, c.view.problem)
    }

    @Test
    fun twoHistoriesAreNoticed() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        // The hub shows each its own: both make a roster after the same one.
        val before = hub.vaults.toMap()
        assertTrue(a.model.newKit(), "${a.view}")
        a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        a.online = false
        a.look { it.hub == VaultHub.Unreached }
        hub.vaults.clear()
        hub.vaults.putAll(before)
        assertTrue(b.model.newKit(), "${b.view}")
        a.online = true
        a.look { it.stage == VaultView.Stage.Split }
        assertFalse(a.model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())))
    }

    /** The other history has fewer changes: what is missing there is brought again, but not to a hub with another list of who is in. */
    @Test
    fun aShorterHistoryIsNoticedToo() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        val before = hub.vaults.toMap()
        assertTrue(a.model.newKit(), "${a.view}")
        val kit = assertNotNull(a.view.fresh)
        a.model.kitSaved()
        assertTrue(a.model.tryKit(kit.text, kit.words, "Trial"), "${a.view}")
        a.add("Mine")
        a.look("sent") { it.waiting == 0 && it.hub == VaultHub.Same }
        a.online = false
        a.look("away") { it.hub == VaultHub.Unreached }
        hub.vaults.clear()
        hub.vaults.putAll(before)
        assertTrue(b.model.newKit(), "${b.view}")
        b.look("the other is there") { it.waiting == 0 && it.hub == VaultHub.Same }
        a.online = true
        a.look("noticed") { it.stage == VaultView.Stage.Split }
        assertFalse(a.model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())))
    }

    @Test
    fun newFingersEndTheKeysAndTheKitBringsItBack() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.online = false
        a.add("Not sent yet")
        // A finger was added: every key that asks is gone.
        a.answer = { throw KeyGone() }
        assertFalse(a.model.reveal(a.entry("Not sent yet").item, a.entry("Not sent yet").sides.single().ver, SecretKind.Password))
        assertEquals(Say.KeyGone, a.view.problem)
        a.answer = {}
        // The key that signs is told of it only when it is used: until then the app says that it has to be made anew.
        a.look("out") { it.stage == VaultView.Stage.Out && !it.open && it.signerUsed }
        a.member = null
        a.look("no signer") { !it.signer && !it.signerUsed }
        assertFalse(a.model.unlock())
        // Set up anew, and let in by a computer again.
        a.member = Crypto.looseKey()
        a.online = true
        assertTrue(a.model.openKit(kit.text, kit.words), "${a.view}")
        assertEquals(0, a.view.found!!.unsent)
        assertFalse(a.view.found!!.inside || a.view.signerUsed)
        // The app left the front: the opened page is not kept for later.
        a.model.lock()
        assertNull(a.view.found)
        assertFalse(a.model.recover(emptySet()))
        assertTrue(a.model.openKit(kit.text, kit.words), "${a.view}")
        assertTrue(a.model.recover(a.view.found!!.phones.map { it.kid }.toSet()), "${a.view}")
        assertEquals(SECRET, a.secret("Not sent yet").secret)
    }

    @Test
    fun anOlderHubLeavesItOnThePhone() = runBlocking {
        hub.old = true
        val a = TestPhone()
        a.until { it.stage == VaultView.Stage.None }
        a.model.setUp()
        val kit = a.view.fresh!!
        assertTrue(a.model.tryKit(kit.text, kit.words, "Trial"), "${a.view}")
        a.add("Alone")
        a.look { it.hub == VaultHub.Old }
        a.restart()
        a.model.unlock()
        assertEquals(SECRET, a.secret("Alone").secret)
        // Updated: what waited is closed for the roster of now, and goes.
        hub.old = false
        a.look { it.hub == VaultHub.Same }
        if (a.view.again) assertTrue(a.model.again(), "${a.view}")
        a.look { it.waiting == 0 }
        assertEquals(2, hub.vaults.values.single().bodies.size)
    }

    /** Every form in which it could stand in a file or a request. */
    private fun forms(s: String): List<String> = s.encodeToByteArray().let { b ->
        listOf(s, java.util.Base64.getEncoder().encodeToString(b).trimEnd('=').dropLast(2), Base64Url.encode(b).dropLast(2), b.joinToString("") { "%02x".format(it) }, java.net.URLEncoder.encode(s, "UTF-8"))
    }

    @Test
    fun nothingInClearIsKeptOrSent() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        b.add("Hidden title", mapOf(SecretKind.Password to VaultSecret(SECRET), SecretKind.Code to VaultSecret(CODE)))
        assertTrue(b.change(b.entry("Hidden title"), secrets = mapOf(SecretKind.Password to VaultSecret(SECOND))))
        b.look { it.waiting == 0 }
        val all = (a.files.map.values + b.files.map.values + hub.sent + hub.vaults.values.flatMap { it.bodies.values }).flatMap { t ->
            // Also inside of what is base64url itself.
            listOf(t) + Regex("[A-Za-z0-9_-]{40,}").findAll(t).mapNotNull { m -> runCatching { Base64Url.decode(m.value).decodeToString() }.getOrNull() }
        }
        for (s in listOf(SECRET, SECOND, CODE, "Hidden title", "me@example.com", "shop.example.com")) for (f in forms(s)) assertTrue(all.none { f in it }, "$s is there as $f")
        assertContentEquals(listOf("changes", "note", "rosters"), b.files.names().filterNot { it.startsWith("b-") }.sorted())
    }

    // --- what a review of this code by another chat's agent found ---

    @Test
    fun aRecoveryThatIsTriedAgainKeepsItsKeys() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        hub.loses = { it.endsWith("/rosters") }
        assertFalse(b.model.recover(setOf(a.kid)))
        hub.loses = { false }
        val keys = b.keys.openX963()
        assertTrue(b.model.recover(setOf(a.kid)), "${b.view}")
        assertContentEquals(keys, b.keys.openX963())
        val next = assertNotNull(b.view.fresh)
        assertEquals(SECRET, b.secret("Shop").secret)
        b.model.kitSaved()
        assertTrue(b.model.tryKit(next.text, next.words, "Trial"), "${b.view}")
        // The new page brings it back too.
        val (c, _) = recovered(next, setOf(b.kid))
        assertEquals(SECRET, c.secret("Shop").secret)
    }

    @Test
    fun aRecoveryThatNeverArrivedIsSentAgain() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        b.answer = { hub.down = true }
        hub.down = true
        assertFalse(b.model.recover(setOf(a.kid)))
        b.answer = {}
        hub.down = false
        assertTrue(b.model.recover(setOf(a.kid)), "${b.view}")
        assertEquals(SECRET, b.secret("Shop").secret)
    }

    @Test
    fun aNewPasswordThatWaitedWinsAlsoAfterAnotherChange() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        val e = a.add("Shop")
        a.look { it.waiting == 0 }
        a.online = false
        assertTrue(a.change(e, "Shop", mapOf(SecretKind.Password to VaultSecret(SECOND))))
        val (c, _) = recovered(kit)
        a.online = true
        a.look { it.again }
        assertTrue(a.model.unlock())
        if (a.view.unclosed > 0) assertTrue(a.model.closeRest(), "${a.view}")
        assertTrue(a.model.again(), "${a.view}")
        a.look { it.waiting == 0 && !it.again }
        assertEquals(SECOND, a.secret("Shop").secret)
        c.model.unlock()
        c.look("the other phone has it") { v -> v.hub == VaultHub.Same && v.items.any { it.text.title == "Shop" } }
        // Read in between, the item may just have become a newer one: then it is opened once more.
        withTimeout(10_000) { while (runCatching { c.secret("Shop").secret }.getOrNull() != SECOND) { c.model.look(); kotlinx.coroutines.delay(100) } }
    }

    @Test
    fun whatWasWrittenOnTheWayIsClosedForAPhoneThatIsOut() = runBlocking {
        val a = TestPhone()
        val (b, next) = recovered(a.begin())
        val (c, _) = recovered(next)
        b.look { it.waiting == 0 }
        a.look { it.phones.size == 3 }
        a.model.unlock()
        val old = hub.vaults.values.single().book.newest.body.sweep.id
        a.online = false
        a.add("Train")
        c.model.unlock()
        assertTrue(c.model.takeOut(b.kid, "b"), "${c.view}")
        a.online = true
        a.look { it.again }
        assertTrue(a.model.again(), "${a.view}")
        a.look { it.waiting == 0 && !it.again }
        val k = hub.vaults.values.single()
        val item = a.entry("Train").item
        val part = k.bodies.values.map { t -> Json.decodeFromString(VaultItem.serializer(), Base64Url.decode(t).decodeToString()) }.single { it.item == item }.parts.single()
        assertNotEquals(old, k.book.newest.body.sweep.id)
        assertTrue(part.wraps.none { it.to == old })
        assertTrue(part.wraps.any { it.to == k.book.newest.body.sweep.id })
        assertEquals(SECRET, a.secret("Train").secret)
    }

    @Test
    fun theHubsWordAloneEndsNoVault() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        says410 = true
        a.look { it.hub == VaultHub.Refused }
        assertEquals(VaultView.Stage.Ready, a.view.stage)
        assertEquals(SECRET, a.secret("Shop").secret)
        a.restart()
        says410 = false
        a.look { it.hub == VaultHub.Same }
        assertTrue(a.model.unlock())
        assertEquals(SECRET, a.secret("Shop").secret)
    }

    @Test
    fun aLockWhileTheHubIsAskedStays() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        hub.loses = { if (it.endsWith("/rosters")) a.model.lock(); false }
        a.answer = { if (it.step == VaultStep.Unlock) throw NoticeException(Say.NotConfirmed) }
        a.model.newKit()
        assertFalse(a.view.open)
        assertEquals(emptyList(), a.view.items)
        // It is in the roster already: its words have to be seen all the same.
        assertNotNull(a.view.fresh)
        Unit
    }

    @Test
    fun whatCouldNotBeWrittenIsNotBuiltOn() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.files.fullNote = true
        assertFalse(a.model.save(VaultDraft(null, null, "One", "", emptyList(), emptyList(), mapOf(SecretKind.Password to VaultSecret(SECRET)))))
        assertEquals(Say.VaultNotKept, a.view.problem)
        assertTrue(a.view.items.none { it.text.title == "One" })
        a.files.fullNote = false
        a.add("Two")
        a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        a.restart()
        assertTrue(a.model.unlock())
        a.add("Three")
        a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        assertEquals(setOf("Trial", "Two", "Three"), a.view.items.map { it.text.title }.toSet())
        assertEquals(VaultView.Stage.Ready, a.view.stage)
    }

    @Test
    fun oneItemThatThePageCannotOpenDoesNotStopARecovery() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        a.add("Shop")
        a.look { it.waiting == 0 }
        b.look { it.items.size == 2 }
        // While "b" is asked for its new kit, "a" sends one more.
        b.answer = { if (it.step == VaultStep.NewKit) runBlocking { a.add("Late"); a.look { v -> v.waiting == 0 } } }
        val made = b.model.newKit()
        b.answer = {}
        // The hub may also refuse the roster, as the vault went on; then it is tried once more.
        if (!made) assertTrue(b.model.newKit(), "${b.view}")
        val k = b.view.fresh!!
        b.model.kitSaved()
        assertTrue(b.model.tryKit(k.text, k.words, "Trial"), "${b.view}")
        b.look { it.waiting == 0 }
        val c = TestPhone()
        assertTrue(c.model.openKit(k.text, k.words))
        assertTrue(c.model.recover(setOf(a.kid, b.kid)), "${c.view}")
        assertFalse(c.view.needsKit)
        assertEquals(SECRET, c.secret("Shop").secret)
        for (e in c.view.shut) assertEquals("Late", e.text.title)
    }

    @Test
    fun theNextUseOfAPageIsTold() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        b.answer = { if (it.step == VaultStep.CloseAll) throw NoticeException(Say.NotConfirmed) }
        assertFalse(b.model.recover(setOf(a.kid)))
        b.answer = {}
        b.look { it.hub == VaultHub.Same }
        assertTrue(b.view.needsKit)
        assertTrue(b.model.openKit(kit.text, kit.words), "${b.view}")
        assertTrue(b.model.recover(emptySet()), "${b.view}")
        assertFalse(b.view.needsKit)
        assertTrue(b.model.newKit(), "${b.view}")
        val n = b.view.fresh!!
        b.model.kitSaved()
        assertTrue(b.model.tryKit(n.text, n.words, "Trial"))
        b.look { it.waiting == 0 && it.hub == VaultHub.Same }
        assertNull(b.view.kitUsed)
        val other = TestPhone()
        assertTrue(other.model.openKit(n.text, n.words), "${other.view}")
        b.look("told") { it.kitUsed != null }
        Unit
    }

    @Test
    fun whatAPhoneThatIsOutSignedDoesNotCountAtOnce() = runBlocking {
        val a = TestPhone(); val (x, _) = recovered(a.begin()); a.look { it.phones.size == 2 }; a.model.unlock()
        val e = a.add("Shop"); a.look { it.waiting == 0 }; x.look { it.items.size == 2 }
        val (b, _) = run { assertTrue(x.model.newKit()); val k = x.view.fresh!!; x.model.kitSaved(); assertTrue(x.model.tryKit(k.text, k.words, "T")); x.look { it.waiting == 0 }; recovered(k) }
        b.look { it.waiting == 0 }; b.model.unlock(); b.look { it.open && it.items.size >= 2 }
        x.look { it.phones.size == 3 }; x.model.unlock(); a.look { it.phones.size == 3 }; a.model.unlock()
        a.look { it.unclosed == 0 }; x.look { it.unclosed == 0 && it.hub == VaultHub.Same }
        // "x" is taken out by "a"; the hub shows "x" and "b" nothing of it, and gives "b" what "x" signs afterwards.
        val id = hub.vaults.keys.single()
        x.online = false; b.online = false
        assertTrue(x.change(x.entry("Shop"), "Shop by the ousted", mapOf(SecretKind.Password to VaultSecret("made-up attack"))))
        val note = Json.decodeFromString(VaultNote.serializer(), x.files.map["note"]!!)
        val w = note.waits.single()
        val texts = x.files.map.filterKeys { it.startsWith("b-") }.mapKeys { it.key.removePrefix("b-") }
        assertTrue(a.model.takeOut(x.kid, "x"), "${a.view}"); a.look { it.waiting == 0 && it.hub == VaultHub.Same }
        val n = hub.vaults[id]!!.book.newest.body.n
        val seqs = hub.vaults[id]!!.seqs.size
        var hides = true
        hub.lies = { path, o ->
            when {
                path == "v1/vaults" && hides -> JsonObject(mapOf("vaults" to buildJsonArray { add(buildJsonObject { put("vault", id); put("roster", n - 1); put("seq", seqs + 1) }) }))
                "/rosters?" in path && hides -> buildJsonObject { put("rosters", buildJsonArray { for (r in o.getValue("rosters").jsonArray) { val env = Json.decodeFromJsonElement(Envelope.serializer(), r); if (Payload.read(env.payload)!!.getValue("body").jsonObject.number("n")!! < n) add(r) } }); put("last", n - 1) }
                "/changes?" in path && hides -> buildJsonObject { put("changes", buildJsonArray { o.getValue("changes").jsonArray.forEach { add(it) }; if (o.getValue("changes").jsonArray.isEmpty() || path.substringAfter("after=").toLong() + 3 >= seqs) add(buildJsonObject { put("seq", seqs + 1); put("record", Json.encodeToJsonElement(Envelope.serializer(), w)) }) }); put("last", seqs + 1) }
                else -> o
            }
        }
        hub.vaults[id]!!.bodies.putAll(texts)
        b.online = true; b.look { it.hub == VaultHub.Same }; kotlinx.coroutines.delay(500)
        if (!b.view.open) b.model.unlock()
        assertTrue(b.view.items.any { it.text.title == "Shop by the ousted" }, "${b.view}")
        hides = false
        b.look { it.phones.size == 2 }; b.model.unlock()
        assertEquals(setOf("Shop", "Trial"), b.view.items.map { it.text.title }.toSet())
        assertEquals(SECRET, b.secret("Shop").secret)
        Unit
    }

    @Test
    fun theWordsOfANewPageDoNotStayForEver() = runBlocking {
        val a = TestPhone(keeping = 300)
        a.until { it.stage == VaultView.Stage.None }
        assertTrue(a.model.setUp())
        a.model.lock()
        val v = a.until("gone") { it.fresh == null }
        assertEquals(Say.VaultWordsGone, v.problem)
        assertEquals(VaultView.Stage.Setup, v.stage)
        assertTrue(a.model.newKit(), "${a.view}")
        assertNotNull(a.view.fresh)
        Unit
    }

    /** "b" has sent its recovery, the hub took it, and the answer got lost: nobody but "b" is in now, and "b" does not know it. */
    private suspend fun lost(): Pair<TestPhone, FreshKit> {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        hub.loses = { it.endsWith("/rosters") }
        assertFalse(b.model.recover(setOf(a.kid)))
        hub.loses = { false }
        return b to kit
    }

    private suspend fun TestPhone.opensWith(kit: FreshKit) {
        assertTrue(model.openKit(kit.text, kit.words), "$view")
        assertTrue(model.recover(emptySet()), "$view")
        assertEquals(SECRET, secret("Shop").secret)
    }

    @Test
    fun aNewVaultDoesNotTakeTheKeysOfARecoveryWhoseAnswerWasLost() = runBlocking {
        val (b, kit) = lost()
        val keys = b.keys.openX963()
        b.model.dropKit()
        assertTrue(b.view.unsure)
        assertFalse(b.model.setUp())
        assertEquals(Say.VaultThere, b.view.problem)
        assertContentEquals(keys, b.keys.openX963())
        assertEquals(1, hub.vaults.size)
        b.opensWith(kit)
    }

    @Test
    fun aRecoveryWhoseAnswerWasLostIsRememberedByAnAppThatWasClosed() = runBlocking {
        val (b, kit) = lost()
        val keys = b.keys.openX963()
        b.online = false
        b.restart()
        // Nobody can say now whether it arrived.
        assertTrue(b.view.unsure)
        assertFalse(b.model.setUp())
        assertEquals(Say.VaultUnsure, b.view.problem)
        assertContentEquals(keys, b.keys.openX963())
        b.online = true
        assertFalse(b.model.setUp())
        assertContentEquals(keys, b.keys.openX963())
        b.restart()
        b.opensWith(kit)
        assertFalse(b.view.unsure)
    }

    /** Without the note too (an app from before it, or a phone that was full): keys without a vault are from a recovery. */
    @Test
    fun keysWithoutAVaultAreSparedAlsoWhenNothingWasNoted() = runBlocking {
        val (b, kit) = lost()
        val keys = b.keys.openX963()
        b.files.clear()
        b.online = false
        b.restart()
        assertFalse(b.model.setUp())
        assertEquals(Say.VaultUnsure, b.view.problem)
        b.online = true
        assertFalse(b.model.setUp())
        assertEquals(Say.VaultThere, b.view.problem)
        assertContentEquals(keys, b.keys.openX963())
        b.opensWith(kit)
    }

    /** What the settings have to say before the pairing goes: these keys were the only ones. */
    @Test
    fun withThePairingTheOnlyKeysOfAnUnfinishedRecoveryGo() = runBlocking {
        val (b, kit) = lost()
        // As AppModel.leave does it.
        b.model.close(forget = true)
        assertNull(b.keys.openX963())
        assertEquals(emptyMap(), b.files.map.toMap())
        val c = TestPhone()
        val opened = c.model.openKit(kit.text, kit.words)
        assertFalse(opened && c.model.recover(emptySet()), "${c.view}")
        assertEquals(Say.VaultOldKit, c.view.problem)
    }

    /** What is not there any more cannot be lost: a new finger ended the keys. */
    @Test
    fun withoutItsKeysARecoveryIsNotCalledUnfinished() = runBlocking {
        val (b, _) = lost()
        assertTrue(b.view.unsure)
        b.keys.forget()
        b.restart()
        withTimeout(5_000) { b.model.view.first { it.stage != VaultView.Stage.Loading } }
        assertFalse(b.view.unsure)
    }

    /** The key that signs is the other half: with a new one the same page helps no more. */
    @Test
    fun withoutItsSigningKeyAnUnfinishedRecoveryIsLostToo() = runBlocking {
        val (b, kit) = lost()
        b.member = Crypto.looseKey()
        b.restart()
        val opened = b.model.openKit(kit.text, kit.words)
        assertFalse(opened && b.model.recover(emptySet()), "${b.view}")
        assertEquals(Say.VaultOldKit, b.view.problem)
    }

    /** A page of another vault makes keys too. */
    @Test
    fun aRecoveryOfAnotherVaultDoesNotTakeThemEither() = runBlocking {
        val (b, kit) = lost()
        val other = TestPhone().begin()
        val keys = b.keys.openX963()
        assertTrue(b.model.openKit(other.text, other.words), "${b.view}")
        assertFalse(b.model.recover(emptySet()))
        assertEquals(Say.VaultThere, b.view.problem)
        assertContentEquals(keys, b.keys.openX963())
        b.opensWith(kit)
    }

    /** The hub says that it did not arrive: then a new vault takes nothing from anybody, and the page still counts. */
    @Test
    fun afterARecoveryThatNeverArrivedANewVaultCanBeSetUp() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Shop")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        assertTrue(b.model.openKit(kit.text, kit.words))
        hub.down = true
        assertFalse(b.model.recover(setOf(a.kid)))
        assertFalse(b.model.setUp())
        assertEquals(Say.VaultUnsure, b.view.problem)
        hub.down = false
        assertTrue(b.model.setUp(), "${b.view}")
        assertFalse(b.view.unsure)
        val (c, _) = recovered(kit)
        assertEquals(SECRET, c.secret("Shop").secret)
    }

    /** A phone that never had one does not need the hub for its first. */
    @Test
    fun aFirstVaultNeedsNoHub() = runBlocking {
        val a = TestPhone()
        a.online = false
        a.until { it.stage == VaultView.Stage.None }
        assertTrue(a.model.setUp(), "${a.view}")
        assertNotNull(a.view.fresh)
        Unit
    }

    // --- chats ---------------------------------------------------------------------------------

    private val rules = ChatRules(listOf("api.example.com"), listOf("GET", "POST", "DELETE"), listOf("/v1/"), "Authorization", "Bearer ", listOf("/v1/pay/"))
    private val key = "made-up-api-key-1"

    private suspend fun TestPhone.api(title: String = "Example API"): VaultEntry = add(title, mapOf(SecretKind.Api to VaultSecret(key)))
    private suspend fun TestPhone.opened(title: String = "Example API", r: ChatRules? = rules) = entry(title).let { e -> model.openToChats(e.item, e.sides.single().ver, r) }
    private val TestPhone.dayId get() = deviceId(jwkOf(day.publicX963))

    /** A phone with a vault, the service in it, and one item that chats may ask for. */
    private suspend fun withService(): Pair<TestPhone, FakeVaultService> {
        Crypto.opens = true
        val a = TestPhone()
        a.begin()
        val s = FakeVaultService(Crypto, hub, jwkOf(Crypto.encPublicKeyX963()))
        assertTrue(a.model.letServiceIn(s.join()), "${a.view}")
        a.api()
        assertTrue(a.opened(), "${a.view}")
        a.look("sent") { it.waiting == 0 && it.hub == VaultHub.Same }
        return a to s
    }

    private suspend fun TestPhone.asks(s: FakeVaultService, ask: String): VaultAsk {
        model.heard(s.request(dayId, ask))
        val req = vaultHash(ask)
        return until("asked") { v -> v.asks.any { it.question.req == req } }.asks.first { it.question.req == req }
    }

    @Test
    fun theServiceComesInWithItsCodeOnlyAndLearnsNothingByItself() = runBlocking {
        Crypto.opens = true
        val a = TestPhone()
        a.begin()
        a.api()
        val s = FakeVaultService(Crypto, hub, jwkOf(Crypto.encPublicKeyX963()))
        assertFalse(a.model.letServiceIn("nothing"))
        assertEquals(Say.VaultNoJoin, a.view.problem)
        // Without a service nothing can be opened to chats.
        assertFalse(a.opened())
        assertEquals(Say.VaultRules, a.view.problem)
        val code = s.join()
        val stranger = FakeVaultService(Crypto, hub, jwkOf(Crypto.encPublicKeyX963()))
        stranger.join()
        assertFalse(a.model.letServiceIn(deviceCode(s.jwk)), "the code of a key alone is not that of what it says")
        assertEquals(listOf(VaultStep.LetIn), a.took { assertTrue(a.model.letServiceIn(code.lowercase()), "${a.view}") })
        a.look("in") { it.service?.kid == s.kid }
        assertEquals(VaultReader(Sealer(Crypto, s.kid)).code(hub.vaults.values.single().book.rosterRecords.first()), a.view.code)
        assertEquals(emptyList(), s.cards(), "nothing is open to chats before the person says so")
        assertFalse(a.model.letServiceIn(stranger.join()), "one Mac")
        // A phone does not come in this way: the page and the words do that.
        a.restart()
        assertEquals(s.kid, a.view.service?.kid)

        assertEquals(listOf(VaultStep.ServiceOut), a.took { assertTrue(a.model.takeServiceOut(), "${a.view}") })
        assertNull(a.view.service)
        assertFalse(a.model.letServiceIn(s.join()))
        assertEquals(Say.VaultServiceOut, a.view.problem)
        assertTrue(a.model.letServiceIn(stranger.join()), "${a.view}")
        assertFalse(a.model.letServiceIn(FakeVaultService(Crypto, hub, jwkOf(Crypto.encPublicKeyX963())).join("service")))
    }

    @Test
    fun anItemIsOpenedToChatsByItsRulesAndStaysAsThePersonSaid() = runBlocking {
        val (a, s) = withService()
        val (item, card) = s.cards().single()
        val part = item.parts.single().id
        assertEquals(setOf("title", "account", "part", "hosts", "methods", "paths", "header", "prefix", "once"), card.keys)
        assertEquals(listOf("Example API", "me@example.com", part), listOf("title", "account", "part").map { card.text(it) })
        assertEquals(rules, ChatRules.of(JsonObject(card - listOf("title", "account", "part"))))
        assertEquals(rules to true, a.entry("Example API").sides.single().let { it.text.chats to it.open })
        assertFalse(a.entry("Trial").sides.single().open)
        // Nothing of it asks for the secret; the title goes along, and a new key takes the place of the old one in the card.
        assertEquals(listOf(VaultStep.OpenToChats), a.took { assertTrue(a.opened(r = rules.copy(methods = listOf("GET")))) })
        assertEquals(listOf(VaultStep.Save), a.took { assertTrue(a.change(a.entry("Example API"), "Another name", mapOf(SecretKind.Api to VaultSecret("made-up-api-key-2")))) })
        a.look("sent") { it.waiting == 0 }
        s.cards().single().let { (i, c) ->
            assertEquals(listOf("Another name", i.parts.single().id), listOf(c.text("title"), c.text("part")))
            assertNotEquals(part, i.parts.single().id)
            assertEquals(listOf("GET"), ChatRules.of(JsonObject(c - listOf("title", "account", "part")))!!.methods)
        }
        // Chats ask by the title, so no two of them have the same.
        a.api()
        assertTrue(a.change(a.entry("Example API"), " another NAME"))
        assertFalse(a.opened("another NAME"))
        assertEquals(Say.VaultSameTitle, a.view.problem)
        assertFalse(a.model.openToChats(a.entry("another NAME").item, a.entry("another NAME").sides.single().ver, rules.copy(hosts = listOf("localhost"))))
        assertEquals(Say.VaultRules, a.view.problem)
        assertTrue(a.model.delete(a.entry("another NAME").item, a.entry("another NAME").sides.map { it.ver }))
        // Closed again, or without a key: no card is left, and it does not come back by itself.
        assertEquals(listOf(VaultStep.CloseToChats), a.took { assertTrue(a.opened("Another name", null)) })
        a.look("sent") { it.waiting == 0 }
        assertEquals(emptyList(), s.cards())
        assertNull(a.entry("Another name").text.chats)
        assertTrue(a.opened("Another name"))
        assertTrue(a.change(a.entry("Another name"), secrets = mapOf(SecretKind.Api to null, SecretKind.Note to VaultSecret("made-up note"))))
        assertNull(a.entry("Another name").text.chats)
        a.look("sent") { it.waiting == 0 }
        assertEquals(emptyList(), s.cards())
        assertTrue(a.change(a.entry("Another name"), secrets = mapOf(SecretKind.Api to VaultSecret(key))))
        a.look("sent") { it.waiting == 0 }
        assertEquals(emptyList(), s.cards())
    }

    /** Another service that comes in later gets nothing that was open for the one before it. */
    @Test
    fun whatWasOpenForOneServiceIsNotForTheNext() = runBlocking {
        val (a, _) = withService()
        assertTrue(a.model.takeServiceOut())
        assertFalse(a.entry("Example API").sides.single().open)
        val next = FakeVaultService(Crypto, hub, jwkOf(Crypto.encPublicKeyX963()))
        assertTrue(a.model.letServiceIn(next.join()), "${a.view}")
        assertFalse(a.entry("Example API").sides.single().open)
        assertTrue(a.change(a.entry("Example API"), "Example API 2"))
        a.look("sent") { it.waiting == 0 }
        assertEquals(emptyList(), next.cards())
        assertTrue(a.opened("Example API 2"))
        a.look("sent") { it.waiting == 0 }
        assertEquals(1, next.cards().size)
    }

    @Test
    fun oneConfirmationLetsTheSecretGoForOneRequest() = runBlocking {
        val (a, s) = withService()
        val ask = a.asks(s, s.question())
        assertEquals(AskState.Fits, ask.state)
        assertEquals("Example API" to "me@example.com", ask.title to ask.account)
        assertEquals(listOf("landing-page", "writer", "LP-3", "I need the list of things."), ask.question.run { listOf(project, chat, task, why) })
        a.asked.clear()
        assertTrue(a.model.approve(ask.question.req, 1), "${a.view}")
        assertEquals(listOf(Confirm.Vault(VaultStep.Approve, "Example API", 1, where = "GET api.example.com")), a.asked.toList())
        assertEquals(listOf(key to 1L), s.got.toList())
        assertEquals(emptyList(), a.view.asks)
        assertEquals(VaultSaid(VaultSaid.What.Approved, "api.example.com"), a.view.said)
        // It is over, also when the hub brings the same question again.
        a.model.heard(s.request(a.dayId, Base64Url.encode("x".encodeToByteArray())))
        assertFalse(a.model.approve(ask.question.req, 1))
        assertEquals(Say.VaultAskGone, a.view.problem)
        assertTrue(ask.question.req in a.view.settled)
        // No secret, title or word of the request is in what the phone keeps or the hub got.
        for (text in a.files.map.values + hub.sent) for (word in listOf(key, "Example API", "api.example.com", "list of things")) assertFalse(word in text)
    }

    @Test
    fun aWiderScopeIsChosenAndNeverMoreThanWasAskedFor() = runBlocking {
        val (a, s) = withService()
        val three = a.asks(s, s.question(count = 3))
        assertFalse(a.model.approve(three.question.req, 4))
        assertTrue(a.model.approve(three.question.req, 3), "${a.view}")
        val again = a.asks(s, s.question(count = 3))
        assertTrue(a.model.approve(again.question.req, 1), "${a.view}")
        assertEquals(listOf(3L, 1L), s.got.map { it.second })
        // What is approved one by one is not asked for by a good service, and not shown as if it could be by this phone.
        for (q in listOf(s.question("DELETE", count = 2), s.question(path = "/v1/PAY/1", count = 2))) a.asks(s, q).let {
            assertEquals(AskState.Outside, it.state)
            assertFalse(a.model.approve(it.question.req, 1))
        }
        assertTrue(a.asks(s, s.question("DELETE")).single)
        assertEquals(2, s.got.size)
    }

    @Test
    fun whileLockedARequestSaysNoAccountAndIsOnlyDeclined() = runBlocking {
        val (a, s) = withService()
        a.model.lock()
        val ask = a.asks(s, s.question())
        assertEquals(AskState.Locked, ask.state)
        assertNull(ask.title)
        assertFalse(a.model.approve(ask.question.req, 1))
        assertEquals(Say.VaultLocked, a.view.problem)
        assertEquals(emptyList(), a.took { assertTrue(a.model.deny(ask.question.req), "${a.view}") })
        assertEquals(listOf("vault.deny"), s.heard.toList())
        assertEquals(emptyList(), s.got.toList())
        assertEquals(emptyList(), a.view.asks)

        val next = a.asks(s, s.question())
        assertTrue(a.model.unlock())
        a.until("the account") { v -> v.asks.single().let { it.state == AskState.Fits && it.title == "Example API" } }
        // Locked behind the question to the person: what they said yes to goes nowhere.
        a.answer = { if (it.step == VaultStep.Approve) a.model.lock() }
        assertFalse(a.model.approve(next.question.req, 1))
        a.answer = {}
        assertEquals(AskState.Locked, a.view.asks.single().state)
        assertNull(a.view.asks.single().title)
        assertEquals(emptyList(), s.got.toList())
        // Not confirmed: nothing goes, and it waits on.
        assertTrue(a.model.unlock())
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(a.model.approve(next.question.req, 1))
        assertEquals(listOf("vault.deny"), s.heard.toList())
        assertEquals(1, a.view.asks.size)
    }

    @Test
    fun onlyTheServiceOfTheVaultIsHeard() = runBlocking {
        val (a, s) = withService()
        val good = s.question()
        val stranger = Crypto.looseKey()
        val args = buildJsonObject { put("ask", good) }
        for (e in listOf(
            s.request(a.dayId, good, stranger), s.request(a.dayId, good, a.member!!), s.request(a.dayId, good, a.day), s.request(s.kid, good), s.command(a.dayId, "vault.request", args, vault = "v_" + "A".repeat(22)),
            s.command(a.dayId, "vault.answer", args), s.command(a.dayId, "vault.request", JsonObject(args + ("x" to JsonPrimitive(1)))), s.request(a.dayId, good).copy(sig = "A".repeat(86)),
            // Filling in a browser is another use, with a question of its own: half of one and half of the other is neither.
            s.request(a.dayId, s.question(over = mapOf("use" to JsonPrimitive("fill")))), s.request(a.dayId, s.question(over = mapOf("limit" to JsonPrimitive(1)))),
        )) a.model.heard(e)
        val ask = a.asks(s, good)
        assertEquals(listOf(ask), a.view.asks)
        // The same once more, as the service sends it every few minutes.
        a.model.heard(s.request(a.dayId, good))
        // By this phone's own copy of the item, whatever the service says of it.
        fun state(over: Map<String, JsonElement?>, path: String = "/v1/things") = runBlocking { a.asks(s, s.question(path = path, over = over)).state }
        assertEquals(AskState.Outside, state(mapOf("host" to JsonPrimitive("api.example.com.evil.example"))))
        assertEquals(AskState.Outside, state(mapOf("method" to JsonPrimitive("PUT"))))
        assertEquals(AskState.Outside, state(emptyMap(), "/v2/things"))
        assertEquals(AskState.Closed, state(mapOf("part" to JsonPrimitive("0".repeat(32)))))
        assertEquals(AskState.Closed, state(mapOf("item" to JsonPrimitive("0".repeat(32)))))
        assertEquals(AskState.Changed, state(mapOf("ver" to JsonPrimitive("A".repeat(43)))))
        val trial = a.entry("Trial")
        assertEquals(AskState.Closed, state(mapOf("item" to JsonPrimitive(trial.item), "ver" to JsonPrimitive(trial.sides.single().ver), "part" to JsonPrimitive(trial.sides.single().parts.values.single()))))
        for (x in a.view.asks.filter { it.state != AskState.Fits }) assertFalse(a.model.approve(x.question.req, 1))
        assertEquals(emptyList(), s.got.toList())
        // Settled elsewhere, by the word of the service only.
        a.model.heard(s.command(a.dayId, "vault.settled", buildJsonObject { put("req", ask.question.req); put("state", "denied") }, stranger))
        a.model.heard(s.settled(a.dayId, vaultHash("x")))
        assertTrue(a.until("the other one") { vaultHash("x") in it.settled }.asks.any { it.question.req == ask.question.req })
        a.model.heard(s.settled(a.dayId, ask.question.req))
        a.until("settled") { v -> v.asks.none { it.question.req == ask.question.req } && ask.question.req in v.settled }
        a.model.heard(s.request(a.dayId, good))
        a.asks(s, s.question())
        assertTrue(a.view.asks.none { it.question.req == ask.question.req }, "told once")
    }

    @Test
    fun aRequestEndsWithTheItemTheServiceOrItsTime() = runBlocking {
        val (a, s) = withService()
        val short = a.asks(s, s.question(over = mapOf("until" to JsonPrimitive(nowMillis() + 1_500))))
        a.until("run out") { v -> v.asks.isEmpty() && short.question.req in v.settled }
        val ask = a.asks(s, s.question())
        assertTrue(a.change(a.entry("Example API"), "Changed"))
        assertEquals(emptyList(), a.view.asks)
        assertTrue(ask.question.req in a.view.settled)
        assertFalse(a.model.approve(ask.question.req, 1))
        a.look("sent") { it.waiting == 0 }
        val closed = a.asks(s, s.question())
        assertEquals(AskState.Fits, closed.state)
        assertTrue(a.opened("Changed", null))
        assertEquals(emptyList(), a.view.asks)
        assertTrue(a.opened("Changed"))
        a.look("sent") { it.waiting == 0 }
        a.asks(s, s.question())
        assertTrue(a.model.takeServiceOut())
        assertEquals(emptyList(), a.view.asks)
        a.model.heard(s.request(a.dayId, "x"))
        assertEquals(emptyList(), s.got.toList())
    }

    @Test
    fun whatTheServiceDoesNotTakeIsNotSaidToBeDone() = runBlocking {
        val (a, s) = withService()
        val ask = a.asks(s, s.question())
        s.says = { "refused" }
        assertFalse(a.model.approve(ask.question.req, 1))
        assertEquals(Say.VaultAskRefused to 1, a.view.problem to a.view.asks.size)
        a.model.close()
        a.patience = 700
        a.restart()
        assertTrue(a.model.unlock())
        a.look("connected") { it.hub == VaultHub.Same }
        val next = a.asks(s, s.question())
        s.says = { null }
        assertFalse(a.model.deny(next.question.req))
        assertEquals(Say.VaultServiceSilent to 1, a.view.problem to a.view.asks.size)
        assertNull(a.view.said)
        s.says = { "gone" }
        assertFalse(a.model.approve(next.question.req, 1))
        assertEquals(Say.VaultAskGone to 0, a.view.problem to a.view.asks.size)
        a.online = false
        assertFalse(a.model.lockService())
        assertEquals(Say.Unreachable, a.view.problem)
        a.online = true
        s.says = { "right" }
        assertEquals(emptyList(), a.took { assertTrue(a.model.lockService(), "${a.view}") })
        assertEquals(VaultSaid(VaultSaid.What.Locked), a.view.said)
        assertEquals(listOf(VaultStep.ServiceOn), a.took { assertTrue(a.model.unlockService(), "${a.view}") })
        assertEquals(listOf(true, false), s.locks.toList())
    }

    // --- the person's browser ----------------------------------------------------------------------

    private val shopPassword = "made-up-password-1"
    private val codes = Totp.of("JBSWY3DPEHPK3PXP", 6, 30)!!

    private suspend fun TestPhone.site(title: String, site: String, password: String = shopPassword, code: Boolean = false): VaultEntry {
        val secrets = mapOf(SecretKind.Password to VaultSecret(password)) + if (code) mapOf(SecretKind.Code to VaultSecret(codes.secret)) else emptyMap()
        assertTrue(model.save(VaultDraft(null, null, title, "me@example.com", listOf(site), emptyList(), secrets)), "$view")
        return entry(title)
    }
    private val VaultEntry.ver get() = sides.single().ver

    private suspend fun TestPhone.browses(s: FakeVaultService, ask: String): BrowserAsk {
        model.heard(s.request(dayId, ask))
        return until("asked") { v -> v.browser.any { it.req == vaultHash(ask) } }.browser.first { it.req == vaultHash(ask) }
    }
    private suspend fun TestPhone.offers(s: FakeVaultService, offer: Pair<String, JsonObject>): BrowserAsk {
        model.heard(s.command(dayId, "vault.offer", offer.second))
        return until("offered") { v -> v.browser.any { it.req == offer.first } }.browser.first { it.req == offer.first }
    }

    @Test
    fun aFormOfTheBrowserGetsThePasswordOfExactlyItsAddress() = runBlocking {
        val (a, s) = withService()
        val shop = a.site("Shop", "https://shop.example.com/login", code = true)
        val alike = listOf("https://www.shop.example.com", "https://shop.example.com.evil.example", "https://shop.example.com:8443", "http://shop.example.com", "https://me@shop.example.com", "https://example.com").mapIndexed { i, x -> a.site("Alike $i", x) }
        val ask = s.form()
        val q = a.browses(s, ask)
        assertEquals("shop.example.com" to codeOfHash(Sha256.digest(ask.encodeToByteArray())).take(4), q.host to q.code)
        assertEquals(emptyList(), a.view.asks, "it is no request of a chat")
        assertEquals(listOf(shop.item), a.view.items.isFor(q.place, true).map { it.item })
        // Not by another way either, whatever the screen offers.
        for (x in alike + a.entry("Example API") + a.entry("Trial")) assertFalse(a.model.fillForm(q.req, x.item, x.ver, false))
        assertFalse(a.model.fillForm(q.req, shop.item, alike.first().ver, false))
        assertEquals(emptyList(), s.heard.toList())

        a.asked.clear()
        assertTrue(a.model.fillForm(q.req, shop.item, shop.ver, false), "${a.view}")
        assertEquals(listOf(Confirm.Vault(VaultStep.FillBrowser, "Shop", where = "shop.example.com", code = q.code)), a.asked.toList())
        assertEquals(mapOf("account" to "me@example.com", "secret" to shopPassword), s.filled.single().mapValues { it.value.jsonPrimitive.content })
        assertEquals(VaultSaid(VaultSaid.What.Filled, "shop.example.com"), a.view.said)
        assertEquals(emptyList(), a.view.browser)
        // Once: neither again, nor when the hub brings it again.
        assertFalse(a.model.fillForm(q.req, shop.item, shop.ver, false))
        assertEquals(Say.VaultAskGone, a.view.problem)
        a.model.heard(s.request(a.dayId, ask))

        // With the code of the moment: the one more confirmation is for that, and what makes the codes is not in it.
        val next = a.browses(s, s.form())
        assertEquals(listOf(next), a.view.browser)
        assertEquals(listOf(VaultStep.FillCode, VaultStep.FillBrowser), a.took { assertTrue(a.model.fillForm(next.req, shop.item, shop.ver, true), "${a.view}") })
        val sent = s.filled.last()
        assertEquals(setOf("account", "secret", "code"), sent.keys)
        assertTrue(sent.text("code") in listOf(0, 30_000).map { codes.code(nowMillis() - it) })
        assertFalse(codes.secret in "$sent")
        for (text in a.files.map.values + hub.sent) for (word in listOf(shopPassword, codes.secret, "shop.example.com")) assertFalse(word in text)
        // An item without one sends none.
        val plain = a.site("Plain", "https://plain.example.com")
        val third = a.browses(s, s.form("plain.example.com"))
        assertFalse(a.model.fillForm(third.req, plain.item, plain.ver, true))
        assertEquals(2, s.filled.size)
    }

    @Test
    fun aFormIsRefusedRunsOutOrEndsElsewhere() = runBlocking {
        val (a, s) = withService()
        val shop = a.site("Shop", "https://shop.example.com")
        // A no needs no finger and no open vault; a yes needs both.
        a.model.lock()
        val q = a.browses(s, s.form())
        assertFalse(a.model.fillForm(q.req, shop.item, shop.ver, false))
        assertEquals(Say.VaultLocked, a.view.problem)
        assertEquals(emptyList(), a.took { assertTrue(a.model.deny(q.req), "${a.view}") })
        assertEquals(listOf("vault.deny") to VaultSaid(VaultSaid.What.Denied, "shop.example.com"), s.heard.toList() to a.view.said)
        assertEquals(emptyList(), a.view.browser)

        assertTrue(a.model.unlock())
        val short = a.browses(s, s.form(over = mapOf("until" to JsonPrimitive(nowMillis() + 1_500))))
        a.until("run out") { v -> v.browser.isEmpty() && short.req in v.settled && v.said == VaultSaid(VaultSaid.What.Ended, "shop.example.com") }
        // The vault often locks itself at about the same time: the line stays.
        a.model.lock()
        assertEquals(VaultSaid(VaultSaid.What.Ended, "shop.example.com"), a.view.said)
        assertTrue(a.model.unlock())
        assertFalse(a.model.fillForm(short.req, shop.item, shop.ver, false))
        // It runs out while the person is asked: their yes comes too late.
        val late = a.browses(s, s.form(over = mapOf("until" to JsonPrimitive(nowMillis() + 1_500))))
        a.answer = { if (it.step == VaultStep.FillBrowser) Thread.sleep(1_700) }
        assertFalse(a.model.fillForm(late.req, shop.item, shop.ver, false))
        assertEquals(Say.VaultAskGone, a.view.problem)
        // Locked behind that question, or not confirmed: nothing goes.
        a.answer = { if (it.step == VaultStep.FillBrowser) a.model.lock() }
        val next = a.browses(s, s.form())
        assertFalse(a.model.fillForm(next.req, shop.item, shop.ver, false))
        assertTrue(a.model.unlock())
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(a.model.fillForm(next.req, shop.item, shop.ver, false))
        a.answer = {}
        assertEquals(listOf(next), a.view.browser)
        // The page went, says the service, and nobody else can say so.
        a.model.heard(s.command(a.dayId, "vault.settled", buildJsonObject { put("req", next.req); put("state", "expired") }, Crypto.looseKey()))
        a.model.heard(s.settled(a.dayId, next.req, "expired"))
        a.until("ended") { v -> v.browser.isEmpty() && v.said?.what == VaultSaid.What.Ended }
        assertEquals(listOf("vault.deny"), s.heard.toList())
        // The item was changed meanwhile, or the service is out.
        val last = a.browses(s, s.form())
        assertTrue(a.change(a.entry("Shop"), "Shop 2"))
        assertFalse(a.model.fillForm(last.req, shop.item, shop.ver, false))
        assertTrue(a.model.takeServiceOut())
        assertEquals(emptyList(), a.view.browser)
        assertEquals(emptyList(), s.filled.toList())
    }

    @Test
    fun aQuestionOfTheBrowserThatIsNotPlainIsNotShown() = runBlocking {
        val (a, s) = withService()
        fun n(x: Long) = JsonPrimitive(x)
        fun t(x: String) = JsonPrimitive(x)
        val now = nowMillis()
        val wrong = listOf(
            mapOf("host" to t("shop.example.com:8443")), mapOf("host" to t("Shop.example.com")), mapOf("host" to t("localhost")), mapOf("host" to t("127.0.0.1")), mapOf("host" to t("shop.example.com/login")), mapOf("host" to null),
            mapOf("item" to t("0".repeat(32))), mapOf("epk" to null), mapOf("v" to n(2)), mapOf("roster" to n(0)), mapOf("use" to t("save")), mapOf("use" to t("api")), mapOf("vault" to t("v_" + "A".repeat(22))),
            mapOf("until" to n(now - 1)), mapOf("until" to n(now + 10 * 60_000)), mapOf("at" to n(now + 60 * 60_000), "until" to n(now + 61 * 60_000)),
        )
        for (x in wrong) a.model.heard(s.request(a.dayId, s.form(over = x)))
        val stranger = Crypto.looseKey()
        val (req, offer) = s.offer(a.kid)
        for (e in listOf(
            s.request(a.dayId, s.form(), stranger), s.request(a.dayId, s.form(), a.member!!), s.command(a.dayId, "vault.offer", offer, stranger), s.command(a.dayId, "vault.offer", JsonObject(offer - "box")), s.command(a.dayId, "vault.request", JsonObject(offer - "box")),
            s.command(a.dayId, "vault.offer", JsonObject(offer + ("x" to n(1)))), s.command(a.dayId, "vault.offer", s.offer(a.kid, over = mapOf("until" to n(now + 60 * 60_000))).second), s.command(a.dayId, "vault.offer", s.offer(a.kid, over = mapOf("epk" to t("x"))).second),
        )) a.model.heard(e)
        val good = a.browses(s, s.form())
        assertEquals(listOf(good), a.view.browser)
        assertEquals(emptyList(), a.view.asks)
        assertTrue(a.offers(s, req to offer).code.length == 4)
        assertEquals(setOf(good.req, req), a.view.wanted.keys)
        // One question is not answered as if it were the other.
        val shop = a.site("Shop", "https://shop.example.com")
        assertFalse(a.model.fillForm(req, shop.item, shop.ver, false))
        assertFalse(a.model.openOffer(good.req))
        assertFalse(a.model.approve(good.req, 1))
        assertEquals(emptyList(), s.heard.toList())
    }

    @Test
    fun aNewPasswordOfTheBrowserIsOpenedAndKeptByThePersonOnly() = runBlocking {
        val (a, s) = withService()
        val o = a.offers(s, s.offer(a.kid, "new@example.com", "made-up-new-1"))
        // Nothing of what is in it is there before the person opens it.
        assertNull(a.view.offered)
        assertFalse(a.model.keepOffer(o.req, "Shop"))
        assertEquals(listOf(Confirm.Vault(VaultStep.OpenOffer, where = "shop.example.com", code = o.code)), run { a.asked.clear(); assertTrue(a.model.openOffer(o.req), "${a.view}"); a.asked.toList() })
        assertEquals(OpenOffer(o.req, "new@example.com"), a.view.offered)
        assertFalse("made-up-new-1" in "${a.view}")
        // Behind the lock it is closed again.
        a.model.lock()
        assertNull(a.view.offered)
        assertFalse(a.model.keepOffer(o.req, "Shop"))
        assertTrue(a.model.unlock())
        assertFalse(a.model.keepOffer(o.req, "Shop"))
        assertNull(a.view.offered)
        assertTrue(a.model.openOffer(o.req))
        assertEquals(listOf(VaultStep.Save), a.took { assertTrue(a.model.keepOffer(o.req, "Shop"), "${a.view}") })
        assertEquals(listOf(o.req) to VaultSaid(VaultSaid.What.Kept, "shop.example.com"), s.saved.toList() to a.view.said)
        assertEquals(null to emptyList(), a.view.offered to a.view.browser)
        val e = a.entry("Shop")
        assertEquals("new@example.com" to listOf("https://shop.example.com"), e.text.account to e.text.sites)
        assertTrue(a.model.reveal(e.item, e.ver, SecretKind.Password))
        assertEquals("made-up-new-1", a.view.shown!!.secret.secret)

        // Over an item: only of exactly this address, with the account that was typed, and the password before it stays beside it.
        val other = a.site("Other", "https://www.shop.example.com")
        val again = a.offers(s, s.offer(a.kid, "changed@example.com", "made-up-new-2"))
        assertTrue(a.model.openOffer(again.req))
        assertFalse(a.model.keepOffer(again.req, "", other.item to other.ver))
        assertEquals(emptyList(), s.saved.drop(1))
        a.model.hideShown()
        assertEquals(listOf(VaultStep.Keep, VaultStep.Save), a.took { assertTrue(a.model.keepOffer(again.req, "", e.item to e.ver), "${a.view}") })
        val changed = a.entry("Shop")
        assertEquals(e.item to "changed@example.com", changed.item to changed.text.account)
        assertTrue(a.model.reveal(changed.item, changed.ver, SecretKind.Password))
        assertEquals("made-up-new-2" to listOf("made-up-new-1"), a.view.shown!!.secret.let { it.secret to it.old.map { x -> x.secret } })
        for (text in a.files.map.values + hub.sent) for (word in listOf("made-up-new", "changed@example.com")) assertFalse(word in text)
    }

    @Test
    fun anOfferIsForThisPhoneAndEndsWithItsTimeOrAnotherAnswer() = runBlocking {
        val (a, s) = withService()
        // Closed for something else, or with something in it that has no place there: it does not open.
        for (x in listOf(s.offer(a.kid, purpose = "fill"), s.offer(a.kid, value = mapOf("code" to "123456")), s.offer(a.kid, secret = ""), s.offer(a.kid, account = "a\nb"), s.offer(a.kid, account = "me\u202e@example.com"), s.offer(a.kid, account = "me\u200b@example.com"))) {
            val q = a.offers(s, x)
            assertFalse(a.model.openOffer(q.req))
            assertEquals(Say.VaultBroken to null, a.view.problem to a.view.offered)
            assertTrue(a.model.deny(q.req), "${a.view}")
        }
        val (elsewhere, mine) = s.offer(a.kid) to s.offer(a.kid)
        val q = a.offers(s, elsewhere)
        a.offers(s, mine)
        assertTrue(a.model.openOffer(q.req))
        // The box of the one is not taken for the other.
        val mixed = s.offer(a.kid)
        a.offers(s, mixed.first to JsonObject(mixed.second + ("box" to mine.second.getValue("box"))))
        assertFalse(a.model.openOffer(mixed.first))
        assertEquals(q.req, a.view.offered?.req)
        a.model.heard(s.settled(a.dayId, q.req, "approved"))
        a.until("kept elsewhere") { v -> v.offered == null && v.browser.none { it.req == q.req } }
        assertFalse(a.model.keepOffer(q.req, "Shop"))
        assertEquals(emptyList(), s.saved.toList())
        // Kept here, though the service says nothing or that it is too late: it is not kept a second time.
        val n = a.view.count
        assertTrue(a.model.openOffer(mine.first))
        s.says = { "refused" }
        assertTrue(a.model.keepOffer(mine.first, "Shop"), "${a.view}")
        assertEquals(Say.VaultAskRefused to VaultSaid(VaultSaid.What.Kept, "shop.example.com"), a.view.problem to a.view.said)
        assertFalse(a.model.keepOffer(mine.first, "Shop"))
        assertEquals(n + 1, a.view.count)
        s.says = { "right" }
        // Blanks are no account: the item's own stays.
        val shop = a.entry("Shop")
        val blank = a.offers(s, s.offer(a.kid, "   ", "made-up-new-3"))
        assertTrue(a.model.openOffer(blank.req))
        assertEquals("", a.view.offered!!.account)
        assertTrue(a.model.keepOffer(blank.req, "", shop.item to shop.ver), "${a.view}")
        assertEquals("me@example.com", a.entry("Shop").text.account)
        val short = a.offers(s, s.offer(a.kid, over = mapOf("until" to JsonPrimitive(nowMillis() + 1_500))))
        assertTrue(a.model.openOffer(short.req))
        a.until("run out") { v -> v.offered == null && v.browser.none { it.req == short.req } }
        assertFalse(a.model.keepOffer(short.req, "Shop"))
    }

    /** Two phones: one closes the item to chats, the other changed it without knowing. Until the person chose nobody gets anything. */
    @Test
    fun inConflictItIsClosedToChats() = runBlocking {
        val (a, s) = withService()
        val b = recovered(a.model.let { assertTrue(it.newKit(), "${a.view}"); a.view.fresh!!.also { _ -> a.model.kitSaved() } }).first
        a.look("both") { it.phones.size == 2 && it.hub == VaultHub.Same }
        if (!a.view.open) assertTrue(a.model.unlock())
        val e = b.entry("Example API")
        assertTrue(e.sides.single().open, "the rules came to the other phone too")
        a.online = false
        assertTrue(a.opened(r = null), "${a.view}")
        assertTrue(b.change(e, "Example API b"), "${b.view}")
        b.look("sent") { it.waiting == 0 }
        val ask = b.asks(s, s.question())
        a.online = true
        a.look("sent") { it.waiting == 0 && it.hub == VaultHub.Same }
        b.look("conflict") { v -> v.items.any { it.conflict } }
        assertTrue(b.view.asks.none { it.question.req == ask.question.req })
        assertFalse(b.model.approve(ask.question.req, 1))
        val both = b.view.items.single { it.conflict }
        // The copy that is kept beside the chosen one is nobody's to ask for.
        // The one that is open is chosen, but the other phone says that it is closed: it does not open again by the way.
        assertTrue(b.model.choose(both.item, both.sides.single { it.text.chats != null }.ver, both = true), "${b.view}")
        assertTrue(b.view.items.none { x -> x.sides.any { it.open || it.text.chats != null } })
    }

    @Test
    fun aFilesItemsGoInWithOneQuestionForAHundred() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.add("Was here")
        val before = a.view.count
        fun drafts(n: Int, note: String = "") = (1..n).map { CsvLine("Item $it", "me", listOf("https://s$it.example.com"), password = "made-up-$it", note = note).draft() }
        assertEquals(listOf(VaultStep.TakeIn, VaultStep.TakeIn), a.took { assertEquals(TakenIn(130, emptyList()), a.model.takeIn(drafts(130))) })
        assertEquals(listOf<Int?>(100, 30), a.asked.map { it.count })
        a.until("sent") { it.count == before + 130 && it.waiting == 0 }
        assertEquals("made-up-77", a.secret("Item 77").secret)
        assertTrue(a.view.items.none { it.sides.single().open })
        // The other phone opens them too, and nothing of them is in clear at the hub or on the disk.
        val (b, _) = recovered(kit)
        assertEquals("made-up-130", b.secret("Item 130").secret)
        assertTrue(a.files.map.values.none { "made-up-7" in it || "s77.example" in it })

        // One that is too long is named and left out. The rest is in.
        val long = drafts(1).single().let { d -> d.copy(title = "Long", secrets = d.secrets + (SecretKind.Note to VaultSecret("x".repeat(40_000)))) }
        assertEquals(TakenIn(1, listOf("Long")), a.model.takeIn(listOf(long, drafts(1).single().copy(title = "Short"))))
        // More than the hub takes: none of them, and nobody is asked.
        assertEquals(emptyList(), a.took { assertEquals(0, a.model.takeIn(drafts(900)).taken) })
        assertEquals(Say.VaultNoRoom, a.view.problem)
    }

    @Test
    fun whatWasSignedBeforeANoStays() = runBlocking {
        val a = TestPhone()
        a.begin()
        val before = a.view.count
        val drafts = (1..150).map { CsvLine("Item $it", password = "made-up-$it").draft() }
        var n = 0
        a.answer = { if (it.step == VaultStep.TakeIn && ++n == 2) throw NoticeException(Say.NotConfirmed) }
        // One too long among those that were declined is not done with either.
        val long = drafts[120].copy(secrets = mapOf(SecretKind.Note to VaultSecret("x".repeat(40_000))))
        assertEquals(TakenIn(100, emptyList()), a.model.takeIn(drafts.take(120) + long + drafts.drop(121)))
        assertEquals(Say.NotConfirmed, a.view.problem)
        assertEquals(before + 100, a.view.count)
        // Locked while the person is asked: nothing is taken in after it.
        a.answer = { if (it.step == VaultStep.TakeIn) throw NoticeException(Say.NotConfirmed) }
        a.model.lock()
        assertEquals(0, a.model.takeIn(drafts.takeLast(50)).taken)
        assertEquals(before + 100, a.view.count)
    }

    @Test
    fun aPasswordIsFilledInOnlyAtItsPlaceAndAfterAYes() = runBlocking {
        val a = TestPhone()
        a.begin()
        val e = a.add("Shop")
        val here = FillPlace.Site("shop.example.com", "com.android.chrome")
        val ver = e.sides.single().ver
        a.model.lock()
        // Opened, and once more for the one password. It is in no view.
        assertEquals(listOf(VaultStep.Unlock, VaultStep.Fill), a.took { a.model.fill(e.item, ver, here, true)!!.let { assertEquals("me@example.com" to SECRET, it.account to it.password) } })
        assertEquals("shop.example.com", a.asked.last().where)
        assertNull(a.view.shown)
        assertFalse(SECRET in a.view.toString())
        assertEquals(emptyList(), a.took { assertNull(a.model.fill(e.item, ver, here, false)!!.password) })
        // The engine itself looks at the place, whatever the screen offered: nobody is asked.
        for (no in listOf(FillPlace.Site("www.shop.example.com", here.app), FillPlace.App("com.example.shop", emptySet()))) {
            assertEquals(emptyList(), a.took { assertNull(a.model.fill(e.item, ver, no, true)) })
            assertEquals(Say.VaultChanged, a.view.problem)
        }
        // A no, a lock while the person is asked, and a version that does not count any more.
        a.answer = { if (it.step == VaultStep.Fill) throw NoticeException(Say.NotConfirmed) }
        assertNull(a.model.fill(e.item, ver, here, true))
        a.answer = { if (it.step == VaultStep.Fill) a.model.lock() }
        assertNull(a.model.fill(e.item, ver, here, true))
        assertEquals(Say.VaultLocked, a.view.problem)
        a.answer = {}
        assertTrue(a.model.unlock())
        assertTrue(a.change(a.entry("Shop"), title = "Shop 2"))
        assertNull(a.model.fill(e.item, ver, here, true))
        // Only what is for it is offered, and never the trial.
        assertEquals(listOf("Shop 2"), a.view.items.isFor(here, true).map { it.text.title })
    }

    @Test
    fun appsOfAnItemStayUnlessTheyAreChanged() = runBlocking {
        val a = TestPhone()
        a.begin()
        val app = "android://${"A".repeat(85)}Q@com.example.shop"
        assertTrue(a.model.save(VaultDraft(null, null, "Shop", "me", emptyList(), emptyList(), mapOf(SecretKind.Password to VaultSecret(SECRET)), listOf(app))))
        assertTrue(a.change(a.entry("Shop"), title = "Shop 2"))
        assertEquals(listOf(app), a.entry("Shop 2").text.apps)
        val e = a.entry("Shop 2")
        assertEquals(SECRET, a.model.fill(e.item, e.sides.single().ver, FillPlace.App("com.example.shop", setOf(app)), true)?.password)
        assertTrue(a.model.save(VaultDraft(e.item, e.sides.single().ver, "Shop 2", "me", emptyList(), emptyList(), emptyMap(), emptyList())))
        assertEquals(emptyList(), a.entry("Shop 2").text.apps)
    }
}
