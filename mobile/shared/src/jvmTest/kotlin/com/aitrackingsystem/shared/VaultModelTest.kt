package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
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
    private val trusted by lazy { FakeMaker() }
    /** The hub says of every vault that it was removed. */
    @Volatile private var says410 = false
    private val phones = CopyOnWriteArrayList<TestPhone>()

    @AfterTest
    fun end() = runBlocking { phones.forEach { it.model.close() } }

    /** "maker": of an Android phone, which has to prove its keys; null: an iPhone. */
    private inner class TestPhone(val files: MapFiles = MapFiles(), private val maker: FakeMaker? = null, idle: Long = 120_000, showing: Long = 30_000, keeping: Long = 300_000) {
        /** Every question to the person, and what they do: anything thrown is a no. */
        val asked = CopyOnWriteArrayList<Confirm.Vault>()
        @Volatile var answer: (Confirm.Vault) -> Unit = {}
        @Volatile var member: LooseKey? = Crypto.looseKey()
        val day = Crypto.looseKey()
        /** Its key that signs is from before the app asked for proofs. */
        @Volatile var old = false
        private fun ask(what: Confirm) { asked += what as Confirm.Vault; answer(what) }

        val signer = object : VaultSigner {
            override val vaultJwk get() = member?.let { jwkOf(it.publicX963) }
            override val vaultChain get() = maker?.takeIf { !old }?.chain(vaultJwk!!, maker.says(ProvenKey.Strong))?.map(Base64Url::decode)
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
            private var by = ""
            override val proves = maker != null
            override fun chain(use: ProvenKey) = maker?.chain(jwkOf((if (use == ProvenKey.Open) open else release)!!.publicX963), maker.says(use, by))?.map(Base64Url::decode)
            override fun make(by: String) { this.by = by; open = Crypto.looseKey(); release = Crypto.looseKey() }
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
        private fun start() = VaultModel(Crypto, jwkOf(day.publicX963), signer, keys, files, { link.takeIf { online } }, { "https://hub.example.com" }, Dispatchers.Default, VaultKits(Crypto, sealer, Dispatchers.Default, listOf(64 * 1024)), idleFor, showFor, keepFor, patience, proofs = KeyProofs(setOf(trusted.root)))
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

        /**
         * What a phone took from the person is at first only on that phone, and goes to the hub a moment later. The fake hub tells nobody that it has
         * something new, as the real one does: whoever is to find it looks after this.
         */
        suspend fun sent(): VaultView = look("sent") { it.waiting == 0 && it.hub == VaultHub.Same }

        /** Without a connection. A look that goes on when it is lost has ended after this: it writes nothing into what the hub is then. */
        suspend fun away(): VaultView {
            online = false
            return look("away") { it.hub == VaultHub.Unreached }
        }

        /** It has just looked, and the hub answered: it does not look again by itself, as it does for a while after a hub that did not. */
        suspend fun quiet() {
            away()
            online = true
            look("back") { it.hub == VaultHub.Same }
        }

        /** The answer to its next question for "what" is ready at the hub, but does not get here before "then" ends. What comes out ends when that is so. */
        fun holds(what: String, then: suspend () -> Unit): CompletableDeferred<Unit> {
            val held = CompletableDeferred<Unit>()
            hub.coming = { method, path, who -> if (who == dayId && method == "GET" && path.substringBefore('?').endsWith("/$what") && held.complete(Unit)) then() }
            return held
        }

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
        a.away()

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
        a.away()
        b.away()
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
        a.away()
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
        a.away()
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

    /** What the warning says is what the person is asked then: items, whenever they were written, and not each change of them. */
    @Test
    fun theWarningCountsWhatIsClosedAnew() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        a.away()
        a.add("Written before")
        assertTrue(b.model.newKit(), "${b.view}")
        val kit = b.view.fresh!!
        assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"))
        b.look { it.waiting == 0 }
        val (c, _) = recovered(kit, setOf(b.kid))
        a.online = true
        a.look { it.again }
        assertEquals(1, a.view.anew)

        // It is known here now who is in. What is written from here on waits behind the other, and goes with it.
        a.model.unlock()
        a.add("Written after")
        assertEquals(2, a.view.anew)
        assertTrue(a.change(a.entry("Written after"), "Written after 2"))
        assertEquals(2, a.view.anew, "the same item, changed again")
        a.add("Gone")
        assertEquals(3, a.view.anew)
        assertTrue(a.entry("Gone").let { a.model.delete(it.item, it.sides.map { v -> v.ver }) }, "${a.view}")
        assertEquals(2, a.view.anew, "never sent, and deleted again")
        assertEquals(5, a.view.waiting)
        assertTrue(a.view.again)

        a.asked.clear()
        assertTrue(a.model.again(), "${a.view}")
        assertEquals(listOf(2), a.asked.filter { it.step == VaultStep.Again }.map { it.count })
        a.look("sent") { it.waiting == 0 && !it.again && it.anew == 0 }
        c.look { it.items.size == 3 }
        assertEquals(setOf("Trial", "Written before", "Written after 2"), c.view.items.map { it.text.title }.toSet())
    }

    @Test
    fun whatWasDeletedBeforeItWentIsNothingToCloseAnew() = runBlocking {
        val a = TestPhone()
        val (b, _) = recovered(a.begin())
        a.look { it.phones.size == 2 }
        a.model.unlock()
        a.away()
        a.add("Gone")
        assertTrue(b.model.newKit(), "${b.view}")
        val kit = b.view.fresh!!
        assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"))
        b.look { it.waiting == 0 }
        recovered(kit, setOf(b.kid))
        a.online = true
        a.look { it.again }
        a.model.unlock()
        assertTrue(a.entry("Gone").let { a.model.delete(it.item, it.sides.map { v -> v.ver }) }, "${a.view}")
        assertEquals(0, a.view.anew)
        assertTrue(a.view.again)
        a.asked.clear()
        assertTrue(a.model.again(), "${a.view}")
        assertEquals(emptyList(), a.asked.filter { it.step == VaultStep.Again })
        a.look("nothing waits") { it.waiting == 0 && !it.again }
        assertEquals(setOf("Trial"), a.view.items.map { it.text.title }.toSet())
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
        a.away()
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
        a.away()
        a.look("away") { it.hub == VaultHub.Unreached }
        hub.vaults.clear()
        hub.vaults.putAll(before)
        assertTrue(b.model.newKit(), "${b.view}")
        b.look("the other is there") { it.waiting == 0 && it.hub == VaultHub.Same }
        a.online = true
        a.look("noticed") { it.stage == VaultView.Stage.Split }
        assertFalse(a.model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())))
    }

    // --- a second phone with two codes -------------------------------------------------------------

    /** Lets "b" in on "a", with the codes read from one screen and typed on the other. */
    private suspend fun letIn(a: TestPhone, b: TestPhone) {
        b.until("begun") { it.stage == VaultView.Stage.None || it.stage == VaultView.Stage.Out }
        assertTrue(b.model.askIn(), "${b.view}")
        a.model.unlock()
        assertTrue(a.model.findPhone(b.view.asked!!.code.lowercase()), "${a.view}")
        assertTrue(a.model.letPhoneIn(), "${a.view}")
        a.look("closed for both") { it.waiting == 0 && it.unclosed == 0 }
        assertTrue(b.model.comeIn(a.view.let!!.code), "${b.view}")
        b.look("in") { it.stage == VaultView.Stage.Ready && it.hub == VaultHub.Same }
    }

    @Test
    fun aSecondPhoneComesInWithTwoCodesAndTheKitStays() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        for (n in 1..3) a.add("Item $n")
        a.look("sent") { it.waiting == 0 }
        val b = TestPhone()
        b.until { it.stage == VaultView.Stage.None }
        assertEquals(listOf(VaultStep.AskIn), b.took { assertTrue(b.model.askIn(), "${b.view}") })
        val asked = b.view.asked!!
        assertNotNull(asked.until)
        // It is not in yet, and no code of the other phone changes that.
        assertFalse(b.model.comeIn(a.view.code))
        assertEquals(Say.VaultNotLetIn, b.view.problem)
        // Closed and opened again: the same code, and no question.
        b.restart()
        assertEquals(asked.code to null, b.view.asked?.let { it.code to it.until })
        assertFalse(b.view.unsure)
        assertEquals(emptyList(), b.took { assertTrue(b.model.askIn(), "${b.view}") })
        assertEquals(asked.code, b.view.asked!!.code)

        // A wrong code finds nobody.
        val wrong = asked.code.let { (if (it[0] == '0') "1" else "0") + it.drop(1) }
        assertFalse(a.model.findPhone(wrong))
        assertEquals(Say.VaultNoPhone to null, a.view.problem to a.view.guest)
        assertFalse(a.model.letPhoneIn())
        assertTrue(a.model.findPhone(asked.code), "${a.view}")
        assertEquals(VaultGuest(b.kid, asked.code, false), a.view.guest)
        assertEquals(1, a.view.phones.size)
        // One finger opens all secrets, one signs who is in, one all that was closed anew.
        assertEquals(listOf(VaultStep.OpenAll, VaultStep.LetPhone, VaultStep.CloseAll), a.took { assertTrue(a.model.letPhoneIn(), "${a.view}") })
        assertEquals(listOf(a.kid to false, b.kid to false), a.view.phones.map { it.kid to it.proven })
        a.look("closed for both") { it.waiting == 0 && it.unclosed == 0 && it.guest == null }

        // The code of another vault, or a mistyped one, leads nowhere.
        assertFalse(b.model.comeIn(wrong))
        assertEquals(Say.VaultOtherVault, b.view.problem)
        assertTrue(b.model.comeIn(a.view.let!!.code), "${b.view}")
        b.until("all there") { it.stage == VaultView.Stage.Ready && it.count == 4 && it.asked == null && it.kitUsed == null }
        for (n in 1..3) assertEquals(SECRET, b.secret("Item $n").secret)
        // Both write.
        b.add("From b")
        b.look { it.waiting == 0 }
        a.look { it.count == 5 }
        assertEquals(SECRET, a.secret("From b").secret)
        assertTrue(a.change(a.entry("Item 1"), "Changed"))
        a.look { it.waiting == 0 }
        b.look { v -> v.items.any { it.text.title == "Changed" } }

        // The page from before is still the one: a third phone comes in with it, also to what was written since.
        val c = TestPhone()
        c.until { it.stage == VaultView.Stage.None }
        assertTrue(c.model.openKit(kit.text, kit.words), "${c.view}")
        assertEquals(setOf(a.kid, b.kid), c.view.found!!.phones.map { it.kid }.toSet())
        assertTrue(c.model.recover(emptySet()), "${c.view}")
        assertEquals(SECRET, c.secret("From b").secret)
    }

    @Test
    fun anAndroidPhoneHasToProveItsKeys() = runBlocking {
        val a = TestPhone(maker = trusted)
        a.begin()
        assertTrue(a.view.phones.single().proven)
        val b = TestPhone(maker = trusted)
        letIn(a, b)
        assertEquals(listOf(true, true), a.view.phones.map { it.proven })
        assertEquals(listOf(true, true), b.view.phones.map { it.proven })

        // An emulator brings something too: it is refused, and there is nothing for the person to decide.
        val c = TestPhone(maker = FakeMaker())
        c.until { it.stage == VaultView.Stage.None }
        assertTrue(c.model.askIn(), "${c.view}")
        assertFalse(a.model.findPhone(c.view.asked!!.code))
        assertEquals(Say.VaultProofBad to null, a.view.problem to a.view.guest)
        assertFalse(a.model.letPhoneIn())
        assertEquals(2, hub.vaults.values.single().book.newest.body.members.count { it.role == "phone" })
        // On its own vault it says of itself that it is not proven.
        assertTrue(c.model.dropAsk(), "${c.view}")
        assertNull(c.view.asked)
        c.begin()
        assertFalse(c.view.phones.single().proven)

        // A key from before the app asked for proofs: it is said here, before anything is made.
        val d = TestPhone(maker = trusted).also { it.old = true }
        d.until { it.stage == VaultView.Stage.None }
        assertEquals(emptyList(), d.took { assertFalse(d.model.askIn()) })
        assertEquals(Say.VaultNoProof to null, d.view.problem to d.keys.openX963())
        d.old = false
        letIn(a, d)
    }

    /** The hub shows another record under the code, or one that was changed on the way. */
    @Test
    fun nobodyComesInThePlaceOfTheOther() = runBlocking {
        val a = TestPhone()
        a.begin()
        val b = TestPhone()
        val c = TestPhone()
        for (p in listOf(b, c)) { p.until { it.stage == VaultView.Stage.None }; assertTrue(p.model.askIn()) }
        hub.joins.removeIf { it.kid == b.kid }
        assertFalse(a.model.findPhone(b.view.asked!!.code))
        assertEquals(Say.VaultNoPhone, a.view.problem)
        // The record of the one under the name of the other.
        hub.joins += hub.joins.single().copy(kid = b.kid)
        assertFalse(a.model.findPhone(b.view.asked!!.code))
        hub.joins.removeIf { it.kid == b.kid }
        assertTrue(b.model.askIn())
        assertTrue(a.model.findPhone(b.view.asked!!.code))
        // Locked meanwhile: what was found is not let in later by itself.
        a.model.lock()
        assertNull(a.view.guest)
        assertFalse(a.model.letPhoneIn())
        // In already, or once: these keys come no second time.
        letIn(a, b)
        hub.joins += c.model.let { hub.joins.first { it.kid == c.kid } }
        assertTrue(b.model.takeOut(a.kid, "a"), "${b.view}")
        a.look("out") { it.hub == VaultHub.Refused }
        assertTrue(a.model.remove())
        assertTrue(a.model.askIn(), "${a.view}")
        assertFalse(b.model.findPhone(a.view.asked!!.code))
        assertEquals(Say.VaultPhoneIn, b.view.problem)
        assertTrue(a.model.dropAsk(), "${a.view}")
        a.member = Crypto.looseKey()
        letIn(b, a)
        assertEquals(2, b.view.phones.size)
    }

    @Test
    fun whatBreaksOffWhileAPhoneIsLetInGoesOn() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("One")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        b.until { it.stage == VaultView.Stage.None }
        assertTrue(b.model.askIn())
        assertTrue(a.model.findPhone(b.view.asked!!.code))
        // The hub took it, and only the answer was lost.
        hub.loses = { it.endsWith("/rosters") }
        assertFalse(a.model.letPhoneIn())
        hub.loses = { false }
        a.look("in all the same") { it.phones.size == 2 && it.unclosed == 2 }
        // Typed once more: it is in, and nobody is told to take it out.
        assertFalse(a.model.findPhone(b.view.asked!!.code))
        assertEquals(Say.VaultPhoneThere, a.view.problem)
        // The new phone is in, sees what there is, and closes the rest by itself: it has the sweep key.
        assertTrue(b.model.comeIn(a.view.let!!.code), "${b.view}")
        b.until { it.count == 2 && it.unclosed == 2 }
        assertTrue(b.model.closeRest(), "${b.view}")
        b.look { it.waiting == 0 && it.unclosed == 0 }
        assertEquals(SECRET, b.secret("One").secret)
        // While it waits, its keys are not made anew: they may be in a vault.
        val c = TestPhone()
        c.until { it.stage == VaultView.Stage.None }
        assertTrue(c.model.askIn())
        assertTrue(a.model.unlock())
        a.look { it.unclosed == 0 }
        assertTrue(a.model.findPhone(c.view.asked!!.code), "${a.view}")
        assertTrue(a.model.letPhoneIn(), "${a.view}")
        assertFalse(c.model.dropAsk())
        assertFalse(c.model.setUp())
        assertEquals(Say.VaultIsIn, c.view.problem)
        assertTrue(c.model.comeIn(a.view.let!!.code), "${c.view}")
    }

    /**
     * As in the app: the hub tells of a change after it took it, and the phone looks. That word comes here while the phone still looks, with the
     * answer to each of its requests already made; and the person does something at that moment, which breaks the look off. It has the change
     * in the end, and nobody tells it a second time.
     */
    @Test
    fun aChangeThatIsToldDuringALookIsNotLost() = runBlocking {
        val (a, b) = TestPhone() to TestPhone()
        a.begin()
        letIn(a, b)
        b.model.unlock()
        b.look("closed for it") { it.unclosed == 0 }
        b.sent()
        for (person in listOf("does nothing", "does something after it", "does something before it")) for (what in listOf("vaults", "rosters", "changes")) {
            val title = "New at $what, the person $person"
            b.quiet()
            val go = CompletableDeferred<Unit>()
            val held = b.holds(what) { go.await() }
            b.model.look()
            withTimeout(10_000) { held.await() }
            // The answer that is on its way does not have it.
            a.add(title)
            a.sent()
            val own = "Own, $title"
            if (person == "does something before it") b.add(own)
            b.model.look()
            if (person == "does something after it") b.add(own)
            go.complete(Unit)
            b.until(title) { v -> v.items.any { it.text.title == title } }
            b.sent()
            if (person != "does nothing") a.look(own) { v -> v.items.any { it.text.title == own } }
        }
    }

    /** The word came, and the look that it began is broken off by the person who opens the vault: it is looked at again without another word. */
    @Test
    fun aLookThatThePersonBreaksOffIsMadeAgain() = runBlocking {
        val (a, b) = TestPhone() to TestPhone()
        a.begin()
        letIn(a, b)
        b.model.unlock()
        b.look("closed for it") { it.unclosed == 0 }
        b.sent()
        for (what in listOf("vaults", "rosters", "changes")) {
            val title = "New at $what"
            b.quiet()
            a.add(title)
            a.sent()
            // This answer never comes.
            val held = b.holds(what) { awaitCancellation() }
            b.model.look()
            withTimeout(10_000) { held.await() }
            assertTrue(b.model.unlock(), "${b.view}")
            b.until(title) { v -> v.items.any { it.text.title == title } }
        }
    }

    // --- two lists of who is in ------------------------------------------------------------------------

    /** A change is a while on its way: whoever looks for it too early does not find it, each time and not only on a busy computer. */
    private fun slowly(ms: Long): suspend (String, String, String) -> Unit = { method, path, _ -> if (method == "POST" && path.endsWith("/changes")) delay(ms) }

    /** The hub forgets what "side" does and goes on from before: then this phone has a list that is not the hub's. */
    private suspend fun apart(side: TestPhone, work: suspend () -> Unit) {
        val before = hub.vaults.toMap()
        work()
        side.look("told the hub") { it.waiting == 0 && it.hub == VaultHub.Same }
        side.away()
        hub.vaults.clear()
        hub.vaults.putAll(before)
    }

    @Test
    fun twoListsAreJoinedAndNothingIsLost() = runBlocking {
        hub.going = slowly(50)
        val a = TestPhone()
        a.begin()
        for (t in listOf("Both", "Mine", "Theirs", "Deleted here", "Deleted there", "Same")) a.add(t)
        a.look { it.waiting == 0 }
        val (b, e) = TestPhone() to TestPhone()
        letIn(a, b)
        letIn(a, e)
        b.model.unlock(); b.look { it.phones.size == 3 && it.unclosed == 0 }
        b.model.unlock()
        val (c, d) = TestPhone() to TestPhone()
        // On one side "c" comes in, "e" is there too and writes; on the other "d".
        apart(b) {
            letIn(b, c)
            assertTrue(b.change(b.entry("Both"), "Both, by b", mapOf(SecretKind.Password to VaultSecret(SECOND))), "${b.view}")
            assertTrue(b.change(b.entry("Mine"), "Mine, by b"))
            assertTrue(b.model.delete(b.entry("Deleted here").item, b.entry("Deleted here").sides.map { it.ver }))
            assertTrue(b.change(b.entry("Deleted there"), "Changed by b"))
            b.add("New at b")
            b.sent()
            c.look { v -> v.items.any { it.text.title == "New at b" } }
            c.add("New at c")
            c.look { it.waiting == 0 }
            c.away()
            e.model.unlock()
            e.look { v -> v.phones.size == 4 && v.items.isEmpty() || v.phones.size == 4 }
            e.model.unlock()
            e.add("New at e")
            e.look { it.waiting == 0 }
            e.away()
            e.add("Never sent by e")
            b.look { v -> v.count == 9 }
        }
        a.model.unlock()
        letIn(a, d)
        assertTrue(a.change(a.entry("Both"), "Both, by a"), "${a.view}")
        assertTrue(a.change(a.entry("Theirs"), "Theirs, by a"))
        assertTrue(a.change(a.entry("Deleted here"), "Changed by a"))
        assertTrue(a.model.delete(a.entry("Deleted there").item, a.entry("Deleted there").sides.map { it.ver }))
        a.look { it.waiting == 0 }

        b.online = true
        val split = b.look("noticed") { it.stage == VaultView.Stage.Split && it.split?.can == VaultSplit.Can.Yes }.split!!
        assertEquals(listOf(c.kid) to listOf(d.kid), split.here to split.there)
        assertEquals(7, split.changes)
        assertFalse(split.kit || split.service)
        assertFalse(b.model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())))
        // A no changes nothing.
        b.answer = { if (it.step == VaultStep.JoinLists) throw NoticeException(Say.NotConfirmed) }
        assertFalse(b.model.joinLists())
        assertEquals(VaultView.Stage.Split, b.view.stage)
        b.answer = {}
        assertTrue(b.model.joinLists(), "${b.view}")
        b.look("joined and sent") { it.stage == VaultView.Stage.Ready && it.waiting == 0 && it.unclosed == 0 && it.stuck == 0 }
        assertEquals(listOf(a.kid, b.kid, e.kid), b.view.phones.map { it.kid })

        // All is there on the other side too, and what both changed stands beside each other.
        a.look("the other side") { it.phones.size == 3 && it.waiting == 0 }
        assertTrue(a.model.unlock())
        val all = setOf("Same", "Trial", "Mine, by b", "Theirs, by a", "Changed by a", "Changed by b", "New at b", "New at c", "New at e")
        for (p in listOf(a, b)) {
            p.look("all of it") { v -> v.items.filter { !it.conflict }.map { it.text.title }.toSet() == all }
            assertEquals(setOf("Both, by a", "Both, by b"), p.view.items.single { it.conflict }.sides.map { it.text.title }.toSet())
            for (t in listOf("Mine, by b", "Theirs, by a", "New at c", "New at e")) assertEquals(SECRET, p.secret(t).secret)
            assertEquals(VaultView.Stage.Ready, p.view.stage)
        }
        val both = a.view.items.single { it.conflict }
        assertTrue(a.model.choose(both.item, both.sides.first { it.text.title == "Both, by b" }.ver, false), "${a.view}")
        assertEquals(SECOND, a.secret("Both, by b").secret)

        // "e" had the list that went: it follows by itself, and brings what only it has.
        e.online = true
        e.look("followed") { it.stage == VaultView.Stage.Ready && it.again && it.waiting == 1 }
        assertTrue(e.model.again(), "${e.view}")
        e.look { it.waiting == 0 && it.stuck == 0 }
        assertEquals(emptyList(), e.files.names().filter { it == "rosters" || it == "changes" })
        a.look { v -> v.items.any { it.text.title == "Never sent by e" } }
        // Who was in only one of them is out, and comes in again with a new key.
        c.online = true
        c.look("in the list that went") { it.split?.can == VaultSplit.Can.NotIn }
        assertFalse(c.model.joinLists())
        d.look("out") { it.hub == VaultHub.Refused }
        assertTrue(d.model.remove())
        d.member = Crypto.looseKey()
        letIn(a, d)
        // Every one of them writes on.
        for (p in listOf(a, b, d, e)) { p.look { it.phones.size == 4 && it.unclosed == 0 }; p.model.unlock(); p.add("After ${p.kid}"); p.look { it.waiting == 0 && it.stage == VaultView.Stage.Ready } }
        for (p in listOf(a, b, d, e)) { p.look { v -> v.count == 15 }; for (q in listOf(a, b, d, e)) assertEquals(SECRET, p.secret("After ${q.kid}").secret) }
        // The next one costs three fingers again: all is closed for the new sweep key.
        val f = TestPhone()
        f.until { it.stage == VaultView.Stage.None }
        assertTrue(f.model.askIn())
        a.look { it.unclosed == 0 && it.waiting == 0 }
        assertTrue(a.model.findPhone(f.view.asked!!.code), "${a.view}")
        assertEquals(listOf(VaultStep.OpenAll, VaultStep.LetPhone, VaultStep.CloseAll), a.took { assertTrue(a.model.letPhoneIn(), "${a.view}") })
    }

    @Test
    fun joiningThatBreaksOffGoesOn() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("One")
        a.look { it.waiting == 0 }
        val b = TestPhone()
        letIn(a, b)
        b.model.unlock()
        apart(b) { assertTrue(b.model.newKit(), "${b.view}"); b.model.kitSaved(); assertTrue(b.view.stage == VaultView.Stage.Setup) }
        val c = TestPhone()
        letIn(a, c)
        b.online = true
        b.look { it.split?.can == VaultSplit.Can.Yes }
        assertTrue(b.view.split!!.kit)
        // The answer is lost: the hub has the joined list, and this phone finds it by itself.
        hub.loses = { it.endsWith("/rosters") }
        assertFalse(b.model.joinLists())
        hub.loses = { false }
        b.look("found") { it.stage == VaultView.Stage.Setup && it.phones.size == 2 }
        // The disk is full at the next step: the lists from before are still there after a restart.
        b.restart()
        assertEquals(2, b.view.phones.size)
        assertTrue(b.model.unlock())
        // No page of either side is in both: a new one is needed, and then both write.
        assertTrue(b.model.newKit(), "${b.view}")
        val kit = b.view.fresh!!
        b.model.kitSaved()
        assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"), "${b.view}")
        b.look { it.stage == VaultView.Stage.Ready && it.waiting == 0 && it.unclosed == 0 }
        b.add("From b")
        b.look { it.waiting == 0 }
        a.look { it.stage == VaultView.Stage.Ready && it.count == 3 }
        a.model.unlock()
        assertEquals(SECRET, a.secret("From b").secret)
        a.add("From a")
        a.look { it.waiting == 0 }
        b.look { it.count == 4 }
        assertEquals(SECRET, b.secret("From a").secret)
    }

    @Test
    fun whatCannotBeJoinedIsSaid() = runBlocking {
        val a = TestPhone()
        a.begin()
        val (b, c) = TestPhone() to TestPhone()
        letIn(a, b)
        letIn(a, c)
        // "b" takes "c" out, and "c" goes on writing where nobody knows of that.
        b.look { it.phones.size == 3 }
        b.model.unlock()
        apart(b) { assertTrue(b.model.takeOut(c.kid, "c"), "${b.view}") }
        c.model.unlock()
        c.add("From c")
        c.look { it.waiting == 0 }
        a.look { it.count == 2 }
        // A list that differs is needed: until then the hub simply gets it.
        a.model.unlock()
        assertTrue(a.model.newKit(), "${a.view}")
        b.online = true
        b.look("late") { it.split?.can == VaultSplit.Can.Late }
        assertFalse(b.model.joinLists())
        assertEquals(Say.VaultNotJoined to VaultView.Stage.Split, b.view.problem to b.view.stage)
        // Nothing is thrown away here either.
        assertEquals(1, b.view.count)
    }

    /** What a phone signs that keeps to no rule of the app, and a hub that takes it. */
    private suspend fun TestPhone.writes(vararg items: VaultChangeItem, texts: Map<String, String> = emptyMap()) {
        val k = hub.vaults.values.single()
        val mine = k.book.place(kid)
        val body = ChangeBody(1, k.book.newest.vault, k.book.newest.hash, (mine?.n ?: 0) + 1, k.book.seen(kid), items.toList(), mine?.hash)
        val record = signer.vaultRecord("vault.change", Json.encodeToJsonElement(ChangeBody.serializer(), body).jsonObject, nowMillis(), Confirm.Vault(VaultStep.Save))
        assertNull(k.book.change(record, nowMillis()))
        k.seqs += record
        k.bodies.putAll(texts)
        items.flatMap { it.over }.forEach { k.bodies.remove(it) }
    }

    /** This body, said to be another item's. */
    private fun String.of(item: String): String =
        Base64Url.encode(JsonObject(Json.parseToJsonElement(Base64Url.decode(this)!!.decodeToString()).jsonObject + ("item" to JsonPrimitive(item))).toString().encodeToByteArray())

    /**
     * A phone that was taken out goes on with the list from before, together with a hub that hides that from it: it lets in one of its own,
     * which deletes and replaces what it likes. Joining the two loses nothing of it, and says so before.
     */
    @Test
    fun whoeverIsOutTakesNothingAlongWhenListsAreJoined() = runBlocking {
        val a = TestPhone()
        a.begin()
        for (t in listOf("Deleted", "Replaced", "Said to be the same", "Left alone")) a.add(t)
        a.look { it.waiting == 0 }
        val b = TestPhone()
        letIn(a, b)
        b.look { it.count == 5 && it.unclosed == 0 }
        b.away()
        a.model.unlock()
        apart(a) {
            assertTrue(a.model.takeOut(b.kid, "b"), "${a.view}")
            a.add("Only at a")
        }
        b.online = true
        val e = TestPhone()
        e.until { it.stage == VaultView.Stage.None }
        assertTrue(e.model.askIn())
        b.model.unlock()
        assertTrue(b.model.findPhone(e.view.asked!!.code), "${b.view}")
        // It writes nothing itself: by that it would be seen that it is out.
        b.answer = { if (it.step == VaultStep.CloseAll) throw NoticeException(Say.NotConfirmed) }
        assertFalse(b.model.letPhoneIn())
        assertTrue(e.model.comeIn(b.view.let!!.code), "${e.view}")
        e.model.unlock()
        e.look { it.items.size == 5 }
        fun TestPhone.ver(t: String) = entry(t).let { it.item to it.sides.single().ver }
        val (deleted, d) = e.ver("Deleted")
        assertTrue(e.change(e.entry("Replaced"), "Rubbish"), "${e.view}")
        e.look { it.waiting == 0 }
        // It says that it only closed this one anew, and put something else there; and that it has what only "a" ever had.
        val (same, s) = e.ver("Said to be the same")
        val other = hub.vaults.values.single().let { k -> k.bodies.getValue(e.ver("Rubbish").second) }.of(same)
        val name = hub.reader.hash(other)
        e.writes(VaultChangeItem(deleted, listOf(d), gone = true), VaultChangeItem(same, listOf(s), name, same = true), texts = mapOf(name to other))
        val (only, o) = a.ver("Only at a")
        e.writes(VaultChangeItem(only, listOf(o), gone = true))

        a.online = true
        val split = a.look("split") { it.split?.can == VaultSplit.Can.Yes }.split!!
        assertEquals(listOf(b.kid, e.kid) to 3, split.there to split.undone)
        a.model.unlock()
        assertTrue(a.model.joinLists(), "${a.view}")
        a.look("joined") { it.stage == VaultView.Stage.Ready && it.waiting == 0 && it.stuck == 0 }
        assertEquals(listOf(a.kid), a.view.phones.map { it.kid })
        for (t in listOf("Deleted", "Said to be the same", "Left alone", "Only at a")) assertEquals(SECRET, a.secret(t).secret)
        assertEquals(setOf("Replaced", "Rubbish"), a.view.items.single { it.conflict }.sides.map { it.text.title }.toSet())
        assertEquals(6, a.view.count)
        assertFalse(a.view.again)
    }

    /**
     * The same, but what it writes names the bodies of other items: as what an item of its own takes the place of, and as an item of its own.
     * A true hub takes neither. No item may go by that without anybody having said so.
     */
    @Test
    fun aChangeOfOneItemTakesNoOtherAlong() = runBlocking {
        val a = TestPhone()
        a.begin()
        for (t in listOf("Named as replaced", "Named as another", "Left alone")) a.add(t)
        a.look { it.waiting == 0 }
        val b = TestPhone()
        letIn(a, b)
        b.look { it.count == 4 && it.unclosed == 0 }
        b.away()
        a.model.unlock()
        apart(a) { assertTrue(a.model.takeOut(b.kid, "b"), "${a.view}") }
        b.online = true
        b.model.unlock()
        val e = TestPhone()
        e.until { it.stage == VaultView.Stage.None }
        assertTrue(e.model.askIn())
        assertTrue(b.model.findPhone(e.view.asked!!.code), "${b.view}")
        b.answer = { if (it.step == VaultStep.CloseAll) throw NoticeException(Say.NotConfirmed) }
        assertFalse(b.model.letPhoneIn())
        assertTrue(e.model.comeIn(b.view.let!!.code), "${e.view}")
        e.model.unlock()
        e.look { it.items.size == 4 }
        fun ver(t: String) = e.entry(t).let { it.item to it.sides.single().ver }
        val (first, second) = "1".repeat(32) to "2".repeat(32)
        val body = hub.vaults.values.single().bodies.getValue(ver("Left alone").second).of(first)
        e.writes(VaultChangeItem(first, listOf(ver("Named as replaced").second), hub.reader.hash(body)), texts = mapOf(hub.reader.hash(body) to body))
        // First it calls the body its own, then it deletes the item that this body is of.
        val (named, v) = ver("Named as another")
        e.writes(VaultChangeItem(second, emptyList(), v))
        e.writes(VaultChangeItem(named, listOf(v), gone = true))

        a.online = true
        a.look("split") { it.split?.can == VaultSplit.Can.Yes }
        a.model.unlock()
        assertTrue(a.model.joinLists(), "${a.view}")
        a.look("joined") { it.stage == VaultView.Stage.Ready && it.waiting == 0 }
        for (t in listOf("Named as replaced", "Named as another", "Left alone")) assertTrue(a.view.items.any { it.text.title == t }, "$t is gone: ${a.view.items.map { it.text.title }}")
    }

    /** The same hub shows a new phone the list that a phone which is out went on with: the vault's own code would fit there. */
    @Test
    fun aNewPhoneIsNotLedToWhoeverIsOut() = runBlocking {
        val a = TestPhone()
        a.begin()
        val b = TestPhone()
        letIn(a, b)
        b.look { it.unclosed == 0 }
        b.away()
        a.model.unlock()
        val before = hub.vaults.toMap()
        assertTrue(a.model.takeOut(b.kid, "b"), "${a.view}")
        val f = TestPhone()
        f.until { it.stage == VaultView.Stage.None }
        assertTrue(f.model.askIn())
        val code = f.view.asked!!.code
        assertTrue(a.model.findPhone(code) && a.model.letPhoneIn(), "${a.view}")
        a.look { it.waiting == 0 }
        val right = hub.vaults.toMap()
        a.away()
        hub.vaults.clear(); hub.vaults.putAll(before)
        b.online = true
        b.model.unlock()
        assertTrue(b.model.findPhone(code) && b.model.letPhoneIn(), "${b.view}")
        assertFalse(f.model.comeIn(a.view.let!!.code))
        assertEquals(Say.VaultOtherVault, f.view.problem)
        assertEquals(VaultView.Stage.None, f.view.stage)
        b.away()
        hub.vaults.clear(); hub.vaults.putAll(right)
        assertTrue(f.model.comeIn(a.view.let!!.code), "${f.view}")
        assertEquals(listOf(a.kid, f.kid), f.view.phones.map { it.kid })
    }

    /** Between finding a phone and letting it in another one takes a third out: there is a new key for the list by then. */
    @Test
    fun aPhoneThatIsLetInGetsTheKeysOfNow() = runBlocking {
        val a = TestPhone()
        a.begin()
        a.add("One")
        val (b, d) = TestPhone() to TestPhone()
        letIn(a, b)
        letIn(a, d)
        b.look { it.phones.size == 3 && it.unclosed == 0 }
        b.model.unlock()
        a.model.unlock()
        val f = TestPhone()
        f.until { it.stage == VaultView.Stage.None }
        assertTrue(f.model.askIn())
        assertTrue(a.model.findPhone(f.view.asked!!.code), "${a.view}")
        assertTrue(b.model.takeOut(d.kid, "d"), "${b.view}")
        assertTrue(a.model.letPhoneIn(), "${a.view}")
        a.look { it.waiting == 0 && it.unclosed == 0 }
        assertTrue(f.model.comeIn(a.view.let!!.code), "${f.view}")
        f.look { it.count == 2 }
        assertEquals(SECRET, f.secret("One").secret)
        // The same with a new page, made by a phone that did not hear of it either.
        val g = TestPhone()
        letIn(a, g)
        b.look { it.phones.size == 4 && it.unclosed == 0 }
        b.model.unlock()
        a.model.unlock()
        assertTrue(a.model.takeOut(g.kid, "g"), "${a.view}")
        assertTrue(b.model.newKit(), "${b.view}")
        for (p in listOf(a, b, f)) { p.look { it.unclosed == 0 && it.waiting == 0 }; p.model.unlock(); p.look { it.items.size == 2 && it.phones.size == 3 } }
    }

    /** One body that opens for nobody does not keep back what else is to be brought. */
    @Test
    fun oneThatDoesNotOpenKeepsNothingBack() = runBlocking {
        val a = TestPhone()
        a.begin()
        val b = TestPhone()
        letIn(a, b)
        a.model.unlock()
        b.model.unlock()
        apart(b) {
            assertTrue(b.model.newKit(), "${b.view}")
            val kit = b.view.fresh!!
            b.model.kitSaved()
            assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"), "${b.view}")
            b.add("Good")
            b.look { it.waiting == 0 }
            // The title of another item: it does not open here.
            val e = b.entry("Good")
            val id = "ab".repeat(16)
            val text = hub.vaults.values.single().bodies.getValue(e.sides.single().ver).of(id)
            val name = hub.reader.hash(text)
            b.writes(VaultChangeItem(id, emptyList(), name), texts = mapOf(name to text))
            b.look { it.count == 3 }
        }
        assertTrue(a.model.newKit(), "${a.view}")
        val now = a.view.fresh!!
        a.model.kitSaved()
        assertTrue(a.model.tryKit(now.text, now.words, "Trial"), "${a.view}")
        a.look { it.waiting == 0 }
        b.online = true
        b.look { it.split?.can == VaultSplit.Can.Yes }
        assertTrue(b.model.joinLists(), "${b.view}")
        b.look("the good one") { v -> v.waiting == 0 && v.stuck == 1 && v.items.any { it.text.title == "Good" } }
        assertEquals(SECRET, b.secret("Good").secret)
        assertTrue(b.model.forgetStuck(), "${b.view}")
        b.look { it.stuck == 0 }
        Unit
    }

    /** A page that is on the screen to be saved, and that another phone has just replaced. */
    @Test
    fun aPageThatWasReplacedIsNotSaved() = runBlocking {
        val a = TestPhone()
        a.begin()
        val b = TestPhone()
        letIn(a, b)
        a.model.unlock()
        b.model.unlock()
        assertTrue(a.model.newKit(), "${a.view}")
        assertNotNull(a.view.fresh)
        b.look { it.stage == VaultView.Stage.Setup }
        assertTrue(b.model.newKit(), "${b.view}")
        a.look("the page goes") { it.fresh == null && it.problem == Say.VaultOldKit }
        assertNotNull(b.view.fresh)
        Unit
    }

    /** A body from before that is not here: the rest is brought, and this is said until the person gives it up. */
    @Test
    fun whatCannotBeOpenedIsNotForgottenSilently() = runBlocking {
        val a = TestPhone()
        a.begin()
        val b = TestPhone()
        letIn(a, b)
        b.model.unlock()
        apart(b) {
            assertTrue(b.model.newKit())
            b.model.kitSaved()
            val kit = b.model.let { assertTrue(it.newKit()); b.view.fresh!! }
            b.model.kitSaved()
            assertTrue(b.model.tryKit(kit.text, kit.words, "Trial"), "${b.view}")
            b.add("Readable")
            b.add("Gone")
        }
        val gone = b.entry("Gone").sides.single().ver
        a.model.unlock()
        assertTrue(a.model.newKit(), "${a.view}")
        b.files.map.remove("b-$gone")
        b.restart()
        b.online = true
        b.look { it.split?.can == VaultSplit.Can.Yes }
        assertTrue(b.model.joinLists(), "${b.view}")
        b.look("one is left") { it.stuck == 1 && it.waiting == 0 && !it.again }
        assertEquals(listOf("Readable", "Trial"), b.view.items.map { it.text.title })
        assertTrue(b.model.forgetStuck(), "${b.view}")
        assertEquals(0, b.view.stuck)
    }

    @Test
    fun newFingersEndTheKeysAndTheKitBringsItBack() = runBlocking {
        val a = TestPhone()
        val kit = a.begin()
        a.away()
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
        a.away()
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
        // All of it is at the hub by now: the one that counts on the first phone comes to this one too.
        val now = a.entry("Shop").sides.single().ver
        c.look("the newest") { v -> v.items.single { it.text.title == "Shop" }.sides.map { it.ver } == listOf(now) }
        assertEquals(SECOND, c.secret("Shop").secret)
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
        a.away()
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
        x.away(); b.away()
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
        b.away()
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
        b.away()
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
        a.away()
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

    /** The service says it every few minutes for hours, and the app is closed and opened in between: the person reads of each once. */
    @Test
    fun anAnswerThatWasHeldBackIsToldOnce() = runBlocking {
        val (a, s) = withService()
        val item = a.entry("Example API").item
        suspend fun TestPhone.after(e: Envelope): VaultView {
            // What comes after it shows that it was read.
            val mark = vaultHash("after ${nowMillis()} ${asked.size} ${Math.random()}")
            model.heard(e); model.heard(s.settled(dayId, mark))
            return until("read") { mark in it.settled }
        }
        val ask = a.asks(s, s.question())
        val req = ask.question.req
        // Only by the word of the service, and only of what was held back.
        val args = buildJsonObject { put("req", req); put("state", "held"); put("item", item) }
        assertEquals(emptyList(), a.after(s.command(a.dayId, "vault.settled", args, Crypto.looseKey())).held)
        assertEquals(emptyList(), a.after(s.settled(a.dayId, vaultHash("other"), "expired")).held)
        // It was approved before, and that was told: this is another thing.
        a.after(s.settled(a.dayId, req, "approved"))
        val h = a.after(s.held(a.dayId, req, item)).held.single()
        assertEquals(HeldBack(item, "Example API", 1, h.at, setOf(req)), h)
        assertEquals(listOf(h), a.after(s.held(a.dayId, req, item)).held)
        // Locked: no name.
        a.model.lock()
        assertEquals(listOf(h.copy(title = null)), a.view.held)
        assertEquals(listOf(h.copy(title = null)), a.after(s.held(a.dayId, req, item)).held)
        // Opened anew: still there, as nobody has read it, and still one.
        a.restart()
        assertEquals(listOf(h.copy(title = null)), a.view.held)
        assertEquals(listOf(h.copy(title = null)), a.after(s.held(a.dayId, req, item)).held)
        // Read, also while it is locked: it does not come back, whatever is said again.
        assertTrue(a.model.heldSeen(setOf(req)))
        assertEquals(emptyList(), a.view.held)
        assertEquals(emptyList(), a.after(s.held(a.dayId, req, item)).held)
        a.restart()
        assertEquals(emptyList(), a.after(s.held(a.dayId, req, item)).held)
        // Another one of the same item: that is the second time. One that comes while the person reads is not read with it.
        val (two, three) = vaultHash("two") to vaultHash("three")
        assertEquals(listOf(2 to setOf(two)), a.after(s.held(a.dayId, two, item)).held.map { it.times to it.reqs })
        a.after(s.held(a.dayId, three, item))
        assertTrue(a.model.heldSeen(setOf(two)))
        assertEquals(listOf(3 to setOf(three)), a.view.held.map { it.times to it.reqs })
        // One that this phone does not have, and a name that is none: told all the same.
        assertTrue(a.model.unlock())
        assertEquals(setOf("Example API", null), a.after(s.held(a.dayId, vaultHash("four"), "0".repeat(32))).held.map { it.title }.toSet())
        assertTrue(a.after(s.held(a.dayId, vaultHash("five"), "../note")).held.any { it.item == null })
        // Nothing of an item's name is on the disk.
        assertTrue(a.files.map.values.none { "Example API" in it })
    }

    /** No room on the phone: it is told when the service says it again, and nothing else breaks. */
    @Test
    fun anAnswerThatWasHeldBackIsToldLaterWhenItCannotBeKept() = runBlocking {
        val (a, s) = withService()
        val item = a.entry("Example API").item
        a.files.fullNote = true
        a.model.heard(s.held(a.dayId, vaultHash("a"), item))
        assertEquals(emptyList(), a.until("read") { vaultHash("a") in it.settled }.held)
        a.files.fullNote = false
        a.model.heard(s.held(a.dayId, vaultHash("a"), item))
        assertEquals("Example API", a.until("told") { it.held.isNotEmpty() }.held.single().title)
        assertEquals(key, a.secret("Example API", SecretKind.Api).secret)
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
        a.away()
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
    fun aFormOfTheBrowserGetsThePasswordOfItsSite() = runBlocking {
        val (a, s) = withService()
        val shop = a.site("Shop", "https://shop.example.com/login", code = true)
        val alike = listOf("https://shop-example.com", "https://shop.example.com.evil.example", "https://shop.example.com:8443", "http://shop.example.com", "https://me@shop.example.com", "https://example.com.tr").mapIndexed { i, x -> a.site("Alike $i", x) }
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
        val plain = a.site("Plain", "https://plain.example.org")
        val third = a.browses(s, s.form("plain.example.org"))
        assertFalse(a.model.fillForm(third.req, plain.item, plain.ver, true))
        assertEquals(2, s.filled.size)
        // On another address of the same site it is found too.
        val login = a.browses(s, s.form("login.example.com"))
        assertEquals(listOf("Shop" to "shop.example.com"), a.view.items.isFor(login.place, true).map { it.text.title to it.text.near(login.place) })
        assertTrue(a.model.fillForm(login.req, shop.item, shop.ver, false), "${a.view}")
        assertEquals("login.example.com", a.asked.last().where)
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

        // Over an item: only of this site, with the account that was typed, and the password before it stays beside it.
        val other = a.site("Other", "https://www.shop.example.org")
        val again = a.offers(s, s.offer(a.kid, "changed@example.com", "made-up-new-2", host = "login.example.com"))
        assertTrue(a.model.openOffer(again.req))
        assertFalse(a.model.keepOffer(again.req, "", other.item to other.ver))
        assertEquals(emptyList(), s.saved.drop(1))
        a.model.hideShown()
        assertEquals(listOf(VaultStep.Keep, VaultStep.Save), a.took { assertTrue(a.model.keepOffer(again.req, "", e.item to e.ver), "${a.view}") })
        val changed = a.entry("Shop")
        assertEquals(e.item to "changed@example.com", changed.item to changed.text.account)
        assertEquals(listOf("https://shop.example.com"), changed.text.sites, "the page's own address is found by the site")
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
        hub.going = slowly(250)
        val (a, s) = withService()
        val b = recovered(a.model.let { assertTrue(it.newKit(), "${a.view}"); a.view.fresh!!.also { _ -> a.model.kitSaved(); a.sent() } }).first
        a.look("both") { it.phones.size == 2 && it.hub == VaultHub.Same }
        if (!a.view.open) assertTrue(a.model.unlock())
        val e = b.entry("Example API")
        assertTrue(e.sides.single().open, "the rules came to the other phone too")
        a.away()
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
        for (no in listOf(FillPlace.Site("shop.example.com.evil.example", here.app), FillPlace.App("com.example.shop", emptySet()))) {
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
    fun aSecretIsCopiedAfterAYesAndNeverShown() = runBlocking {
        val a = TestPhone()
        a.begin()
        val e = a.add("Shop", mapOf(SecretKind.Password to VaultSecret(SECRET), SecretKind.Code to VaultSecret(CODE)))
        val ver = e.sides.single().ver
        suspend fun copied(kind: SecretKind = SecretKind.Password, of: String = ver) = a.model.copied(e.item, of, kind)
        assertEquals(listOf(VaultStep.Copy), a.took { assertEquals(SECRET, copied()) })
        assertEquals("Shop", a.asked.last().title)
        assertNull(a.view.shown)
        assertFalse(SECRET in a.view.toString())
        // Of what makes the codes only the code of the moment.
        val code = assertNotNull(copied(SecretKind.Code))
        assertTrue(code in listOf(0, 1).map { Totp(CODE).code(nowMillis() - it * 30_000) }, code)
        // A no, a lock while the person is asked, a version that does not count, and a part that is not there.
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        assertNull(copied())
        assertEquals(Say.NotConfirmed, a.view.problem)
        a.answer = { a.model.lock() }
        assertNull(copied())
        assertEquals(Say.VaultLocked, a.view.problem)
        a.answer = {}
        // Locked, nobody is asked either: the person would not see which item it is.
        assertEquals(emptyList(), a.took { assertNull(copied()) })
        assertTrue(a.model.unlock())
        assertEquals(emptyList(), a.took { assertNull(copied(SecretKind.Note)) })
        assertTrue(a.change(a.entry("Shop"), title = "Shop 2"))
        assertEquals(emptyList(), a.took { assertNull(copied()) })
        assertEquals(Say.VaultChanged, a.view.problem)
    }

    /** Which items the person uses says something of them: it opens only together with the titles, and leaves the phone in no form. */
    @Test
    fun whatWasUsedLastIsReadOnlyWithTheVaultOpen() = runBlocking {
        val a = TestPhone()
        a.begin()
        for (t in listOf("Shop", "Mail", "Bank", "Radio")) a.add(t)
        a.sent()
        fun recent() = a.view.recent.map { it.text.title }
        suspend fun copy(title: String) = a.entry(title).let { assertEquals(SECRET, a.model.copied(it.item, it.sides.single().ver, SecretKind.Password)) }
        assertEquals(emptyList(), recent())
        assertNull(a.files.map["used"])
        val before = hub.sent.size
        copy("Shop")
        val one = a.files.map.getValue("used")
        // Shown and filled in counts as well. Three of them are shown, the last one first.
        a.secret("Mail")
        a.entry("Bank").let { assertNotNull(a.model.fill(it.item, it.sides.single().ver, FillPlace.Site("shop.example.com", "com.android.chrome"), true)) }
        assertEquals(listOf("Bank", "Mail", "Shop"), recent())
        copy("Radio")
        copy("Mail")
        assertEquals(listOf("Mail", "Radio", "Bank"), recent())
        // A no is no use.
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        a.entry("Shop").let { assertNull(a.model.copied(it.item, it.sides.single().ver, SecretKind.Password)) }
        a.answer = {}
        assertEquals(listOf("Mail", "Radio", "Bank"), recent())

        // On the disk neither an id nor a title, nor how many there are.
        val kept = a.files.map.getValue("used")
        assertEquals(one.length, kept.length)
        assertEquals(setOf("key", "n", "c"), Json.parseToJsonElement(kept).jsonObject.keys)
        for (e in a.view.items) for (word in listOf(e.item, e.text.title)) assertFalse(word in kept, word)
        // Nothing of it went to the hub, nor does with the next look.
        assertEquals(before, hub.sent.size)
        a.sent()
        val closed = Json.parseToJsonElement(kept).jsonObject.getValue("c").jsonPrimitive.content
        assertTrue(hub.sent.none { closed in it })

        // Locked it is empty, also after the app was closed; open again it is there.
        a.model.lock()
        assertEquals(emptyList(), a.view.recent)
        a.restart()
        a.until { it.stage == VaultView.Stage.Ready }
        assertEquals(emptyList(), a.view.recent)
        assertTrue(a.model.unlock())
        assertEquals(listOf("Mail", "Radio", "Bank"), recent())
        // Also after the keys of the vault changed, and without what was deleted meanwhile.
        assertTrue(a.model.newKit())
        val kit = a.view.fresh!!
        a.model.kitSaved()
        assertTrue(a.model.tryKit(kit.text, kit.words, "Trial"), "${a.view}")
        a.entry("Radio").let { assertTrue(a.model.delete(it.item, it.sides.map { s -> s.ver })) }
        assertEquals(listOf("Mail", "Bank", "Shop"), recent())

        // Somebody changed the file, or there is no room for it: the vault works as before.
        a.model.lock()
        a.files.map["used"] = kept.dropLast(8) + "AAAA\"}"
        assertTrue(a.model.unlock())
        assertEquals(emptyList(), recent())
        a.files.full = true
        copy("Bank")
        assertEquals(listOf("Bank"), recent())
        a.files.full = false
        assertNull(a.view.problem)
        assertTrue(a.model.remove())
        assertNull(a.files.map["used"])
    }

    /** What was typed on the phone: as a new item, or in the one that is there; only for its place, and only with the vault open. */
    @Test
    fun whatWasTypedIsKeptByThePersonOnly() = runBlocking {
        val a = TestPhone()
        a.begin()
        val page = FillPlace.Site("login.example.org", "com.android.chrome")
        val typed = Typed(page, "me@example.com", "made-up-typed-1")
        a.model.lock()
        assertNull(a.model.keep(typed, typed.account, "Shop"))
        assertEquals(Say.VaultLocked, a.view.problem)
        assertTrue(a.model.unlock())
        a.answer = { throw NoticeException(Say.NotConfirmed) }
        val before = a.view.items.size
        assertNull(a.model.keep(typed, typed.account, "Shop"))
        assertEquals(before, a.view.items.size)
        a.answer = {}
        assertEquals(listOf(VaultStep.Save), a.took { assertEquals(KeptAs.New, a.model.keep(typed, typed.account, "")) })
        val e = a.entry("login.example.org")
        assertEquals("me@example.com" to listOf("https://login.example.org"), e.text.account to e.text.sites)

        // The same once more: it is opened to look, and nothing is written.
        val again = Typed(FillPlace.Site("www.example.org", page.app), "", "made-up-typed-1")
        assertEquals(listOf(VaultStep.Keep), a.took { assertEquals(KeptAs.Same, a.model.keep(again, "", "", e.item to e.ver)) })
        assertEquals(e.ver, a.entry("login.example.org").ver)
        // Another one: the one before stays beside it, and so do its addresses and its account.
        val other = Typed(again.place, "", "made-up-typed-2")
        assertEquals(listOf(VaultStep.Keep, VaultStep.Save), a.took { assertEquals(KeptAs.Changed, a.model.keep(other, "", "", e.item to e.ver)) })
        val changed = a.entry("login.example.org")
        assertEquals(e.text.sites to e.text.account, changed.text.sites to changed.text.account)
        assertTrue(a.model.reveal(changed.item, changed.ver, SecretKind.Password))
        assertEquals("made-up-typed-2" to listOf("made-up-typed-1"), a.view.shown!!.secret.let { it.secret to it.old.map { x -> x.secret } })
        a.model.hideShown()
        // Not over an item of another site, nor over a version that does not count any more.
        val evil = Typed(FillPlace.Site("login.example.org.evil.example", page.app), "", "made-up-typed-3")
        for ((t, ver) in listOf(evil to changed.ver, other to e.ver)) {
            assertNull(a.model.keep(t, "", "", e.item to ver))
            assertEquals(Say.VaultChanged, a.view.problem)
        }

        // An app by the key it is signed with now.
        val ids = listOf("B", "A").map { "android://${it.repeat(85)}Q@com.example.shop" }
        assertEquals(KeptAs.New, a.model.keep(Typed(FillPlace.App("com.example.shop", ids.toSet()), "me", "made-up-typed-4"), "me", "The shop's app"))
        assertEquals(emptyList<String>() to listOf(ids[1]), a.entry("The shop's app").text.let { it.sites to it.apps })
        for (text in a.files.map.values) assertFalse("made-up-typed" in text)
        assertFalse("made-up-typed" in "${a.view}")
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
