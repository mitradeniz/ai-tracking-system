package com.aitrackingsystem.shared

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import javax.imageio.ImageIO
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The phone's second key against a hub and a computer that keep the real ones' rules: a session belongs to one key, a
 * command is signed by the key of its session, and what is risky is taken only from a key noted as strong.
 */
class StrongTest {
    private fun pair(): KeyPair = KeyPairGenerator.getInstance("EC").run { initialize(ECGenParameterSpec("secp256r1")); generateKeyPair() }
    private fun signed(by: KeyPair, data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(by.private); update(data); sign() }

    private inner class Keys(val sign: KeyPair = pair(), val enc: KeyPair = pair()) : JcaCrypto(), DeviceSigner {
        override val requiresPerson = false
        override fun publicKeyX963() = x963Of(sign.public as ECPublicKey)
        override fun sign(data: ByteArray) = signed(sign, data)
        override fun encPublicKeyX963() = x963Of(enc.public as ECPublicKey)
        override fun agree(peerX963: ByteArray) = agreeWith(enc.private, peerX963, null)
    }

    /** The key that asks: "asked" is what the person was shown, "answer" what they did. */
    private inner class Finger : PersonKey {
        var biometry = Biometry.Ready
        var pair: KeyPair? = null
        val asked = CopyOnWriteArrayList<Confirm>()
        var answer: (Confirm) -> Unit = {}
        val shown = CopyOnWriteArrayList<Confirm>()
        var reading: suspend (Confirm) -> Unit = {}
        override suspend fun show(what: Confirm) {
            shown += what
            reading(what)
        }
        override fun able() = biometry
        override fun publicKeyX963() = pair?.let { x963Of(it.public as ECPublicKey) }
        override fun make() { pair = pair() }
        override suspend fun sign(data: ByteArray, what: Confirm): ByteArray {
            asked += what
            answer(what)
            return signed(pair ?: throw KeyGone(), data)
        }
        override fun forget() { pair = null }
    }

    private class MapPrefs : Prefs {
        val map = ConcurrentHashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun set(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }

    private class Device(val jwk: Jwk, @Volatile var kind: String, val strong: Boolean, val enc: JsonElement, @Volatile var name: String, @Volatile var state: String) {
        @Volatile var approval: Envelope? = null
        @Volatile var revocation: Envelope? = null
        @Volatile var approvedBy: String? = null
    }

    private val mac = Keys()
    private val macSigner = EnvelopeSigner(mac, mac)
    private val macSealer = Sealer(mac, macSigner.kid)
    private fun record(s: EnvelopeSigner, k: Sealer) = Json.encodeToJsonElement(Envelope.serializer(), s.record("device.enc", buildJsonObject { put("enc", Json.encodeToJsonElement(Jwk.serializer(), k.enc)) }, nowMillis()))

    private val contentId = Base64Url.encode(mac.random(12))
    private val contentKey = mac.random(32)

    /** The Mac's content key, given to the phone. */
    private fun grant(): JsonElement {
        val to = EnvelopeSigner(phone, phone).kid
        val eph = mac.ephemeral(phone.encPublicKeyX963())
        val epk = jwkOf(eph.publicX963)
        val info = listOf("aitrack-grant-v1", "landing-page\n$contentId", macSigner.kid, to, epk.x, epk.y).joinToString("\n")
        val n = mac.random(12)
        val box = Box(epk, Base64Url.encode(n), Base64Url.encode(mac.aesGcmSeal(Hkdf.key(eph.shared, info), n, info.encodeToByteArray(), contentKey)))
        return Json.encodeToJsonElement(Envelope.serializer(), macSigner.record("key.grant", buildJsonObject {
            put("project", "landing-page"); put("key", contentId); put("to", to); put("box", Json.encodeToJsonElement(Box.serializer(), box))
        }, nowMillis()))
    }

    @Volatile private var chats = """[{"id":"claude-a","name":"Claude A","access":"edit","can":["access.set"]},{"id":"codex-a","name":"Codex A","access":"full"},{"id":"codex-b","name":"Codex B","runs":"manual"},{"id":"claude-b","name":"Claude B","runs":"elsewhere"}]"""

    /** The Mac's board: closed and signed by it. */
    private fun board(): JsonObject = closed("board", 1, Json.parseToJsonElement("""{"v":1,"waiting":[],"tasks":[{"id":"T-05","title":"x","status":"blocked","can":["task.answer","task.reply"]}],"chats":$chats}"""))

    /** A request that waits on the Mac, and how often its document was written; null: it never was. */
    private fun prepared(more: String = "", id: String = "0123456789abcdef") = """[{"id":"$id","at":"2026-01-15T08:20:00.000Z","action":"dispatch","by":{"chat":"claude-a","name":"Claude A","project":"Landing page"},"project":"Landing page","auto":"on"$more}]"""
    @Volatile private var requests: Pair<Long, String>? = null
    private fun puts(seq: Long, list: String, by: String = macSigner.kid) {
        requests = seq to list
        hub.stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"${requestsName(by)}"}"""))
    }

    private fun closed(name: String, seq: Long, body: JsonElement): JsonObject {
        val n = Base64Url.encode(mac.random(12))
        val header = listOf("aitrack-seal-v1", "landing-page", "doc:$name", macSigner.kid, contentId, n).joinToString("\n")
        val plain = buildJsonObject { put("at", nowMillis()); put("seq", seq); put("body", body) }.toString().encodeToByteArray()
        val c = Base64Url.encode(mac.aesGcmSeal(contentKey, Base64Url.decode(n), header.encodeToByteArray(), plain))
        return buildJsonObject { put("v", 1); put("kid", macSigner.kid); put("key", contentId); put("n", n); put("c", c); put("sig", signatureText(mac.sign("$header\n$c".encodeToByteArray()))) }
    }

    private val hub = object : Transport {
        val devices = ConcurrentHashMap<String, Device>()
        val stream = Channel<HubEvent>(Channel.UNLIMITED)
        private val results = ConcurrentHashMap<String, JsonObject>()
        /** Which key signed each command, and what the computer did. */
        val commands = CopyOnWriteArrayList<Pair<String, JsonObject>>()
        val done = CopyOnWriteArrayList<JsonObject>()
        val signedAt = CopyOnWriteArrayList<Long>()
        val lasts = CopyOnWriteArrayList<Long>()
        /** What it lists, the ones a computer still has something in, and for which hub each removal was signed. */
        val projects = CopyOnWriteArrayList(listOf("landing-page"))
        val shared = CopyOnWriteArrayList(listOf("landing-page"))
        val removals = CopyOnWriteArrayList<String>()
        /** It says that a device is out, and keeps the signature to itself. */
        @Volatile var forgetsRevocations = false
        /** It keeps commands to itself, and says the last one's id for them. */
        @Volatile var dropsAsLast = false
        /** What it says to a command after it has handed it on, or has not. */
        @Volatile var afterwards: (() -> HttpAnswer)? = null
        /** It says that it does not know the commands it was given. */
        @Volatile var denies = false
        /** What it says to a request after it has done it; null: the usual. */
        @Volatile var lies: (String) -> HttpAnswer? = { null }
        /** What the computer says to a change of an access instead of doing it. */
        @Volatile var afterAll: JsonObject? = null
        /** The images put here, and what is done while one is on its way. */
        val files = CopyOnWriteArrayList<String>()
        var uploading: () -> Unit = {}
        /** The manager's messages as the computer keeps them: whether the key that signed was strong. */
        val counted = CopyOnWriteArrayList<Pair<String, Boolean>>()
        /** The keys the computer noted as strong when the person let them in there. */
        val notedStrong = CopyOnWriteArrayList<String>()

        fun add(jwk: Jwk, kind: String, strong: Boolean, enc: JsonElement, name: String, state: String) { devices[deviceId(jwk)] = Device(jwk, kind, strong, enc, name, state) }
        fun approveAtComputer(code: String) {
            val d = devices.values.single { deviceCode(it.jwk) == code }
            d.state = "active"
            d.approvedBy = macSigner.kid
            d.approval = macSigner.sign("device.trust", "*", buildJsonObject {
                put("device", buildJsonObject {
                    put("kid", deviceId(d.jwk)); put("name", d.name); put("kind", d.kind); put("jwk", Json.encodeToJsonElement(Jwk.serializer(), d.jwk))
                    if (d.strong) put("strong", true)
                })
            }, nowMillis())
            if (d.strong) notedStrong += deviceId(d.jwk)
            stream.trySend(HubEvent("device", "{}"))
        }

        /** Taken out by a device's signature, or only by the hub's own word. */
        fun takesOut(kid: String, by: EnvelopeSigner?) {
            val d = devices.getValue(kid)
            d.state = "revoked"
            d.revocation = by?.sign("device.revoke", "*", buildJsonObject { put("kid", kid) }, nowMillis())
            stream.trySend(HubEvent("device", "{}"))
        }

        private fun ok(o: JsonObject) = HttpAnswer(200, o.toString())
        private fun no(status: Int, why: String) = HttpAnswer(status, """{"error":"$why"}""")
        private fun text(o: JsonObject, name: String) = o.getValue(name).jsonPrimitive.content

        /** The envelope in a request, its signer active and its signature right, and what it says. */
        private fun opened(body: String?): Triple<Envelope, Device, JsonObject>? {
            val e = Json.decodeFromJsonElement(Envelope.serializer(), Json.parseToJsonElement(body!!).jsonObject.getValue("envelope"))
            val d = devices[e.kid]?.takeIf { it.state == "active" } ?: return null
            val p = macSealer.peek(e) ?: return null
            if (macSealer.verify(e, { d.jwk }, text(p, "aud"), listOf(text(p, "typ")), nowMillis()).error != null) return null
            assertTrue(p.getValue("exp").jsonPrimitive.content.toLong() > nowMillis())
            return Triple(e, d, p)
        }

        /** packages/server/src/cloud/node.ts and tasks.ts: from the note, not from what the command says. */
        private fun computerDoes(from: String, command: JsonObject): JsonObject {
            if (text(command, "action") == "access.set") {
                if (from !in notedStrong) return buildJsonObject { put("ok", false); put("code", "strong"); put("detail", "x") }
                afterAll?.let { return it }
            }
            if (text(command, "action") == DECIDE) {
                if (from !in notedStrong) return buildJsonObject { put("ok", false); put("code", "strong"); put("detail", "x") }
                afterAll?.let { return it }
                // Gone from the document before the answer goes.
                puts(requests!!.first + 1, "[]")
            }
            val answersARight = text(command, "action") == "task.answer" && command.getValue("args").jsonObject["choice"] != null
            if (answersARight && from !in notedStrong) return buildJsonObject { put("ok", false); put("code", "strong"); put("detail", "this gives the chat a right") }
            if (text(command, "action") in setOf("manager.message", "manager.edit")) counted += text(command.getValue("args").jsonObject, "text") to (from in notedStrong)
            done += command
            return buildJsonObject { put("ok", true); put("detail", "done") }
        }

        override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer =
            does(method, url, token, body).let { lies("$method " + url.substringAfter("/v1/")) ?: it }

        private fun does(method: String, url: String, token: String?, body: String?): HttpAnswer {
            val path = "$method " + url.substringAfter("/v1/")
            if (path == "POST devices") {
                val o = Json.parseToJsonElement(body!!).jsonObject
                val jwk = Json.decodeFromJsonElement(Jwk.serializer(), o.getValue("jwk"))
                val strong = o["strong"]?.jsonPrimitive?.booleanOrNull == true
                if (macSealer.encKeyOf(Json.decodeFromJsonElement(Envelope.serializer(), o.getValue("enc")), jwk, nowMillis()) == null) return no(400, "enc")
                if (devices[deviceId(jwk)]?.state == "revoked") return no(403, "revoked")
                if (!devices.containsKey(deviceId(jwk))) add(jwk, "app", strong, o.getValue("enc"), text(o, "name"), "pending")
                return ok(buildJsonObject { put("kid", deviceId(jwk)); put("state", devices.getValue(deviceId(jwk)).state) })
            }
            if (path == "POST auth/challenge") {
                val kid = text(Json.parseToJsonElement(body!!).jsonObject, "kid")
                return if (devices[kid]?.state == "active") ok(buildJsonObject { put("challenge", "c-$kid") }) else no(403, "not active")
            }
            if (path == "POST auth/session") {
                val (e, _, p) = opened(body) ?: return no(401, "signature")
                assertEquals("auth", text(p, "typ"))
                return ok(buildJsonObject { put("token", e.kid) })
            }
            val me = token?.takeIf { devices[it]?.state == "active" } ?: return no(401, "sign in")
            if (path.startsWith("POST ")) {
                val (e, signer, p) = opened(body) ?: return no(400, "signature")
                if (e.kid != me) return no(403, "sign with this device's own key")
                val b = p.getValue("body").jsonObject
                val changes = signer.kind == "node" || signer.strong
                when (path) {
                    "POST commands" -> {
                        val box = Json.decodeFromJsonElement(Box.serializer(), b.getValue("box"))
                        val command = macSealer.unbox("command", me, box)!!.jsonObject
                        commands += me to command
                        signedAt += p.getValue("iat").jsonPrimitive.content.toLong()
                        lasts += p.getValue("exp").jsonPrimitive.content.toLong() - signedAt.last()
                        if (dropsAsLast) return afterwards?.invoke() ?: ok(buildJsonObject { put("jti", results.keys.single()) })
                        val jti = text(p, "jti")
                        val enc = macSealer.encKeyOf(Json.decodeFromJsonElement(Envelope.serializer(), signer.enc), signer.jwk, nowMillis())!!
                        val back = macSealer.box("result:$jti", me, enc, computerDoes(me, command))
                        val record = macSigner.record("result", buildJsonObject { put("cmd", jti); put("box", Json.encodeToJsonElement(Box.serializer(), back)) }, nowMillis())
                        val said = buildJsonObject { put("jti", jti); put("record", Json.encodeToJsonElement(Envelope.serializer(), record)) }
                        results[jti] = said
                        // Only the stream of the key that asked hears it; the second key has none.
                        if (!signer.strong) stream.trySend(HubEvent("result", said.toString()))
                        return afterwards?.invoke() ?: ok(buildJsonObject { put("jti", jti) })
                    }
                    "POST devices/approve" -> {
                        if (!changes) return no(403, "needs a computer or a strong key")
                        val d = b.getValue("device").jsonObject
                        val waits = devices.getValue(text(d, "kid"))
                        if (waits.kind != text(d, "kind") || waits.strong != (d["strong"]?.jsonPrimitive?.booleanOrNull == true)) return no(409, "strength")
                        waits.state = "active"
                        waits.approval = e
                        waits.approvedBy = me
                    }
                    "POST devices/revoke" -> {
                        if (!changes && text(b, "kid") != me) return no(403, "needs a computer or a strong key")
                        // As the hub does it (store.go): with those it let in, but not the one that signs.
                        val kid = text(b, "kid")
                        val out = goesWith(kid, me, devices.mapValues { it.value.approvedBy }) + kid
                        if (devices.none { (k, d) -> k !in out && d.state == "active" && (d.kind == "node" || d.strong) }) return no(409, "no device that can approve others would be left")
                        if (!forgetsRevocations) devices.getValue(kid).revocation = e
                        val taken = out.filter { devices.getValue(it).state == "active" }
                        for (k in taken) devices.getValue(k).state = "revoked"
                        return ok(buildJsonObject { put("kid", kid); put("revoked", buildJsonArray { for (k in taken) add(k) }) })
                    }
                    "POST projects/remove" -> {
                        removals += text(p, "aud")
                        if (!changes) return no(403, "needs a computer or a strong key")
                        if (text(p, "typ") != "project.remove") return no(400, "wrong type")
                        val id = text(b, "project")
                        if (id !in projects) return no(404, "unknown project")
                        if (id in shared) return no(409, "a computer still shares this project")
                        projects -= id
                    }
                    else -> return no(404, path)
                }
                return ok(buildJsonObject { put("ok", true) })
            }
            if (path.startsWith("PUT projects/landing-page/files/")) {
                uploading()
                files += path.substringAfterLast('/')
                return ok(buildJsonObject { put("ok", true) })
            }
            return when {
                path == "GET devices" -> ok(buildJsonObject {
                    put("devices", buildJsonArray {
                        for (d in devices.values) add(buildJsonObject {
                            put("name", d.name); put("kind", d.kind); put("state", d.state); put("strong", d.strong); d.approvedBy?.let { put("approvedBy", it) }
                            put("jwk", Json.encodeToJsonElement(Jwk.serializer(), d.jwk)); put("enc", d.enc)
                            d.approval?.let { put("approval", Json.encodeToJsonElement(Envelope.serializer(), it)) }
                            d.revocation?.let { put("revocation", Json.encodeToJsonElement(Envelope.serializer(), it)) }
                        })
                    })
                })
                path == "GET projects" -> ok(buildJsonObject { put("projects", buildJsonArray { for (id in projects) add(buildJsonObject { put("id", id); put("name", "x") }) }) })
                path.startsWith("GET projects/") && path.endsWith("/leases/lead") && "landing-page" !in path -> ok(buildJsonObject { put("holder", "") })
                path == "GET projects/landing-page/keys" -> ok(buildJsonObject { put("grants", buildJsonArray { add(grant()) }) })
                path == "GET projects/landing-page/docs/board" -> ok(buildJsonObject { put("rev", 1); put("body", board()) })
                path.startsWith("GET projects/landing-page/docs/$REQUESTS") -> requests?.takeIf { path.endsWith(requestsName(macSigner.kid)) }?.let { (seq, list) ->
                    ok(buildJsonObject { put("rev", seq); put("body", closed(requestsName(macSigner.kid), seq, Json.parseToJsonElement("""{"v":1,"requests":$list,"fill":"--"}"""))) })
                } ?: ok(buildJsonObject { put("rev", 0) })
                path == "GET projects/landing-page/leases/lead" -> ok(buildJsonObject { put("holder", macSigner.kid) })
                path.startsWith("GET commands/") && denies -> no(404, "unknown command")
                path.startsWith("GET commands/") -> ok(buildJsonObject { results[path.substringAfterLast('/')]?.let { put("result", it) } })
                else -> no(404, path)
            }
        }

        override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) {
            onEvent(HubEvent("hello", "{}"))
            for (e in stream) onEvent(e)
        }
    }

    private val phone = Keys()
    private val finger = Finger()
    private val prefs = MapPrefs()
    private val models = mutableListOf<AppModel>()
    private fun app() = AppModel(phone, phone, prefs, hub, patience = 5_000, person = finger).also { models += it }

    @AfterTest
    fun end() = models.forEach { it.close() }

    private fun AppModel.wait(what: String, check: (UiState) -> Boolean): UiState = runBlocking {
        try {
            withTimeout(15_000) { state.first(check) }
        } catch (e: Exception) {
            throw AssertionError("not reached: $what; it is ${state.value}", e)
        }
    }

    private fun paired(): AppModel {
        hub.add(macSigner.jwk, "node", false, record(macSigner, macSealer), "Mac mini", "active")
        return app().also {
            hub.add(EnvelopeSigner(phone, phone).jwk, "app", false, record(EnvelopeSigner(phone, phone), Sealer(phone, EnvelopeSigner(phone, phone).kid)), "Phone", "active")
            hub.devices.getValue(EnvelopeSigner(phone, phone).kid).approvedBy = macSigner.kid
            it.register("https://hub.test", "Phone", macSigner.code)
            it.wait("live") { s -> s.link == Link.Live && s.devices.size == 2 }
        }
    }

    private fun withKey(): AppModel = paired().also { app ->
        assertTrue(runBlocking { app.setUpStrong("Phone (fingerprint)") })
        hub.let { h -> runBlocking { withTimeout(5_000) { while (h.devices.size < 3) delay(20) } } }
        hub.approveAtComputer(app.state.value.strong!!.code)
        app.wait("the key is on") { it.strong?.on == true }
        finger.asked.clear()
    }

    private val right = Waiting(id = "w_0123456789012345678901", task = "T-05", kind = WaitingKind.Approval, agent = "claude-a", since = 0, question = "May it?", detail = "npm publish", choices = listOf(Choice("Yes", false, false), Choice("No", false, false)), text = true, strong = true, need = Need.Command)

    private suspend fun AppModel.answers(w: Waiting, choice: Int? = null, text: String? = null) = answer("landing-page", w, choice, text)

    @Test
    fun whatWasDoneWithTheKeyIsInTheStateAtOnce() = runBlocking<Unit> {
        assertEquals(StrongView.Stage.Off, app().state.value.strong?.stage, "from the start")
        val app = paired()
        // Over and over: when the state only followed a little later, it was too late now and then.
        for (i in 1..150) {
            assertTrue(app.setUpStrong("Phone (fingerprint)"))
            val made = app.state.value.strong!!
            assertEquals(StrongView.Stage.Waiting, made.stage, "made, time $i")
            assertEquals(deviceCode(jwkOf(finger.publicKeyX963()!!)), made.code)
            assertTrue(app.turnOffStrong(hereOnly = true))
            assertEquals(StrongView.Stage.Off, app.state.value.strong!!.stage, "deleted, time $i")
        }
    }

    @Test
    fun aKeyThatWasDeletedMeanwhileDoesNotComeBack() = runBlocking<Unit> {
        var meanwhile = {}
        fun strong() = Strong(finger, phone, prefs, 1) { signer, sealer ->
            meanwhile.also { meanwhile = {} }()
            Hub("https://hub.test", "hub.test", signer, sealer, hub)
        }
        strong().setUp("Phone (fingerprint)")
        // The app starts again and registers the key. Right then the person cancels and makes another one.
        val s = strong()
        meanwhile = { s.forget(); finger.make() }
        runCatching { s.register() }
        val now = jwkOf(finger.publicKeyX963()!!)
        assertEquals(deviceId(now), s.kid)
        s.look()
        assertEquals(deviceCode(now), s.view.value.code)
    }

    @Test
    fun aSecondKeyIsLetInWithItsOwnCode() {
        val app = paired()
        assertEquals(StrongView(StrongView.Stage.Off, Biometry.Ready), app.state.value.strong)
        assertTrue(runBlocking { app.setUpStrong("Phone (fingerprint)") })
        assertEquals(listOf<Confirm>(Confirm.SetUp), finger.asked.toList(), "asked once, to make it")
        val waiting = app.wait("registered") { it.strong?.stage == StrongView.Stage.Waiting && hub.devices.size == 3 }.strong!!
        assertNotEquals(app.state.value.code, waiting.code)
        val listed = hub.devices.values.single { deviceCode(it.jwk) == waiting.code }
        assertTrue(listed.strong && listed.kind == "app" && listed.state == "pending" && listed.name == "Phone (fingerprint)")
        hub.approveAtComputer(waiting.code)
        val s = app.wait("on") { it.strong?.on == true && it.devices.size == 3 }
        assertEquals(1, finger.asked.size, "waiting for the computer asks for no finger")
        assertEquals(setOf("Phone", "Phone (fingerprint)"), s.devices.filter { it.own }.map { it.name }.toSet())
        // It is on after the app started anew, too.
        app.close()
        assertTrue(app().state.value.let { app -> StrongView.Stage.On == Strong(finger, phone, prefs, 1) { _, _ -> error("no hub") }.view.value.stage && app.stage == UiState.Stage.Ready })
    }

    @Test
    fun withoutAFingerNothingIsMade() {
        finger.answer = { throw NoticeException(Say.NotConfirmed) }
        val app = paired()
        assertFalse(runBlocking { app.setUpStrong("x") })
        assertEquals(Say.NotConfirmed, app.wait("told") { it.notice != null }.notice!!.say)
        assertEquals(StrongView.Stage.Off, app.state.value.strong!!.stage)
        assertNull(finger.pair)
        assertEquals(2, hub.devices.size)
        for (b in listOf(Biometry.None, Biometry.NotSetUp)) {
            finger.biometry = b
            assertFalse(runBlocking { app.setUpStrong("x") })
            app.wait("says what the phone cannot do") { it.strong?.able == b }
        }
        assertEquals(1, finger.asked.size, "a phone that cannot is not asked")
    }

    @Test
    fun aRightNeedsTheFingerAndTheComputerRefusesTheOtherKey() = runBlocking {
        val app = paired()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        // Without the second key it goes with the everyday one, and the computer refuses it.
        assertFalse(app.answers(right, choice = 0))
        assertEquals(Say.Strong, app.wait("refused") { it.notice != null }.notice!!.say)
        assertEquals(EnvelopeSigner(phone, phone).kid, hub.commands.single().first)
        assertTrue(hub.done.isEmpty())
        // Words give no right.
        app.dismissNotice()
        assertTrue(app.answers(right, text = "use another package"))
        assertEquals(1, hub.done.size)
        assertTrue(finger.asked.isEmpty())
    }

    @Test
    fun aRightIsGivenWithTheFingerOnly() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        val strong = deviceId(PersonSigner(finger, phone).jwk)
        // Not confirmed: nothing leaves the phone.
        finger.answer = { if (it is Confirm.Answer) throw NoticeException(Say.NotConfirmed) }
        assertFalse(app.answers(right, choice = 0))
        assertEquals(Say.NotConfirmed, app.wait("told") { it.notice != null }.notice!!.say)
        assertTrue(hub.commands.isEmpty())
        assertTrue(app.state.value.busy.isEmpty())
        finger.answer = {}
        finger.asked.clear()
        assertTrue(app.answers(right, choice = 0))
        assertEquals(listOf<Confirm>(Confirm.Answer("landing-page", "Claude A", "T-05", Need.Command, "May it?", "npm publish", "Yes")), finger.asked.toList(), "signed in already: asked once, with what is shown")
        assertEquals(strong, hub.commands.single().first)
        assertNull(app.state.value.notice, "that nothing was sent is not said of the one that was")
        // Each one asks again.
        assertTrue(app.answers(right.copy(id = "w_0123456789012345678902"), choice = 1))
        assertEquals("No", (finger.asked.last() as Confirm.Answer).option)
        assertEquals(2, finger.asked.size)
        // What is done every day does not.
        assertTrue(app.reply("landing-page", "T-05", "go on"))
        assertTrue(app.answers(right.copy(strong = false), text = "yes"))
        assertEquals(2, finger.asked.size)
        assertEquals(EnvelopeSigner(phone, phone).kid, hub.commands.last().first)
    }

    @Test
    fun anAccessIsChangedWithTheFingerOnly() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        val strong = deviceId(PersonSigner(finger, phone).jwk)
        suspend fun set(chat: String, to: Access) = app.also { it.dismissNotice() }.setAccess("landing-page", chat, to)
        // Not confirmed: nothing leaves the phone.
        finger.answer = { if (it is Confirm.Access) throw NoticeException(Say.NotConfirmed) }
        assertFalse(set("claude-a", Access.Full))
        assertEquals(Say.NotConfirmed, app.state.value.notice!!.say)
        assertTrue(hub.commands.isEmpty())
        finger.answer = {}
        finger.asked.clear()
        finger.shown.clear()
        assertTrue(set("claude-a", Access.Full))
        val said = Confirm.Access("landing-page", "Claude A · claude-a", Access.Edit, Access.Full)
        assertEquals(listOf<Confirm>(said), finger.asked.toList())
        assertEquals(listOf<Confirm>(said), finger.shown.toList(), "it is there to be read before the finger")
        val (by, command) = hub.commands.single()
        assertEquals(strong, by)
        assertEquals("access.set", command.getValue("action").jsonPrimitive.content)
        assertEquals(TaskArgs.access("claude-a", Access.Full), command.getValue("args"))
        val notice = app.state.value.notice!!
        assertEquals(listOf(Say.AccessSet, "access.set", "Claude A · claude-a"), listOf(notice.say, notice.of!!.action, notice.of!!.task))
        assertTrue(app.state.value.busy.isEmpty())
        // Off there, without effect, or not there: nobody is asked, and nothing goes.
        for ((chat, say) in listOf("codex-a" to Say.Refused, "codex-b" to Say.Refused, "claude-b" to Say.Refused, "nobody" to Say.ChatGone)) {
            assertFalse(set(chat, Access.ReadOnly))
            assertEquals(say, app.state.value.notice!!.say, chat)
        }
        assertEquals(1, finger.asked.size)
        assertEquals(1, hub.commands.size)
        // It went from the project meanwhile: not "settled already", which would pass for done.
        hub.afterAll = buildJsonObject { put("ok", false); put("code", "gone"); put("detail", "x") }
        assertFalse(set("claude-a", Access.ReadOnly))
        assertEquals(Say.ChatGone, app.state.value.notice!!.say)
    }

    private fun AppModel.one(what: String) = wait(what) { it.projects.singleOrNull()?.requests?.size == 1 }.projects.single().requests.single()

    @Test
    fun aRequestIsDecidedWithTheFingerOnly() = runBlocking {
        requests = 1L to prepared(""","can":["request.decide"]""")
        val app = withKey()
        val r = app.one("the request")
        assertEquals(listOf(RequestAction.Dispatch, macSigner.kid, "Mac mini", null), listOf(r.action, r.from, r.computer, r.not))
        suspend fun decide(x: ChatRequest, yes: Boolean) = app.also { it.dismissNotice() }.decide("landing-page", x, yes)
        // Not confirmed: nothing leaves the phone, and it goes on waiting.
        finger.answer = { if (it is Confirm.Request) throw NoticeException(Say.NotConfirmed) }
        assertFalse(decide(r, true))
        assertEquals(Say.NotConfirmed, app.state.value.notice!!.say)
        assertTrue(hub.commands.isEmpty())
        finger.answer = {}
        finger.asked.clear()
        finger.shown.clear()
        assertTrue(decide(r, true))
        val said = Confirm.Request("Landing page", r, approve = true)
        assertEquals(listOf<Confirm>(said), finger.asked.toList())
        assertEquals(listOf<Confirm>(said), finger.shown.toList(), "it is there to be read before the finger")
        val (by, command) = hub.commands.single()
        assertEquals(deviceId(PersonSigner(finger, phone).jwk), by)
        assertEquals(DECIDE, command.getValue("action").jsonPrimitive.content)
        assertEquals(Json.parseToJsonElement("""{"approve":true,"shown":${prepared().removeSurrounding("[", "]")}}"""), command.getValue("args"), "what was shown, and nothing of what may be done with it")
        assertEquals(listOf(Say.RequestApproved, APPROVE, "Landing page"), app.state.value.notice!!.let { listOf(it.say, it.of!!.action, it.of!!.project) })
        app.wait("it is gone") { it.projects.single().requests.isEmpty() && it.answered.isEmpty() && it.busy.isEmpty() }
        // Once more from a screen that is behind: nobody is asked.
        assertFalse(decide(r, true))
        assertEquals(Say.RequestGone, app.state.value.notice!!.say)
        assertEquals(1, finger.asked.size)

        puts(10, prepared(""","can":["request.decide"]""", "1123456789abcdef"))
        assertTrue(decide(app.one("another"), false))
        assertEquals(Say.RequestDeclined, app.state.value.notice!!.say)
        assertEquals("false", hub.commands.last().second.getValue("args").jsonObject.getValue("approve").jsonPrimitive.content)
        app.wait("it is gone too") { it.projects.single().requests.isEmpty() }
        // Decided at the computer while the person had their finger on it.
        puts(20, prepared(""","can":["request.decide"]""", "2123456789abcdef"))
        hub.afterAll = buildJsonObject { put("ok", false); put("code", "gone"); put("detail", "x") }
        assertFalse(decide(app.one("a third"), true))
        assertEquals(Say.RequestGone, app.state.value.notice!!.say)
    }

    /** From the hub's word to what is told: a new request once, and it goes when it is decided, here or on the computer. */
    @Test
    fun aRequestIsToldUntilItIsDecided() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        val told = Told(prefs)
        fun next() = told.next(app.state.value, false)
        next()
        fun key(id: String) = "landing-page/req/${macSigner.kid}/$id"
        puts(1, prepared(""","can":["request.decide"]"""))
        val r = app.one("the request")
        assertEquals(listOf(key(r.id)), next().new.map { it.key })
        assertEquals(emptyList(), next().new)
        assertTrue(app.decide("landing-page", r, true))
        assertEquals(setOf(key(r.id)), next().settled)
        app.wait("it is gone") { it.projects.single().requests.isEmpty() && it.answered.isEmpty() }
        assertEquals(emptyList<Asked>() to emptySet(), next().let { it.new to it.settled })

        puts(10, prepared(""","can":["request.decide"]""", "1123456789abcdef"))
        assertEquals(listOf(key(app.one("another").id)), next().new.map { it.key })
        puts(11, "[]")
        app.wait("decided at the computer") { it.projects.single().requests.isEmpty() }
        assertEquals(setOf(key("1123456789abcdef")), next().settled)
    }

    @Test
    fun aRequestThatIsNotOfferedHereIsNotSent() = runBlocking {
        requests = 5L to prepared()
        val app = withKey()
        val r = app.one("a request that the computer keeps to itself")
        assertEquals(Undecided.Computer, r.not)
        assertFalse(app.decide("landing-page", r, true))
        assertEquals(Say.Refused, app.state.value.notice!!.say)
        // What the phone was shown is what counts, not what a screen made of it.
        assertFalse(app.decide("landing-page", r.copy(not = null), true))
        assertEquals(Say.RequestGone, app.state.value.notice!!.say)
        assertTrue(finger.asked.isEmpty() && hub.commands.isEmpty())
        // The hub puts an old document back: what is known stays.
        puts(6, "[]")
        app.wait("decided at the computer") { it.projects.single().requests.isEmpty() }
        puts(5, prepared(""","can":["request.decide"]"""))
        puts(7, prepared(""","can":["request.decide"]""", "3123456789abcdef"))
        assertEquals("3123456789abcdef", app.one("the next one").id)
    }

    @Test
    fun withoutTheFingerKeyNothingIsDecided() = runBlocking {
        requests = 1L to prepared(""","can":["request.decide"]""")
        val app = paired()
        val r = app.one("the request")
        for (yes in listOf(true, false)) {
            assertFalse(app.decide("landing-page", r, yes))
            assertEquals(Say.NoFingerKey, app.state.value.notice!!.say)
        }
        assertTrue(hub.commands.isEmpty(), "not with the everyday key either")
        assertTrue(prefs.map.none { "dispatch" in it.value }, "what waits is not kept on the phone")
    }

    @Test
    fun withoutTheFingerKeyNoAccessIsChanged() = runBlocking {
        val app = paired()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        assertFalse(app.setAccess("landing-page", "claude-a", Access.ReadOnly))
        assertEquals(Say.NoFingerKey, app.state.value.notice!!.say)
        assertTrue(hub.commands.isEmpty(), "not with the everyday key either")
    }

    private val everyday get() = EnvelopeSigner(phone, phone).kid
    private fun photo() = Attached.New(ByteArrayOutputStream().also { ImageIO.write(BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB), "jpg", it) }.toByteArray())

    @Test
    fun aMessageCountsAsTheKeyThePersonChose() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        assertTrue(app.write("landing-page", "merge T-05", finger = true))
        assertEquals(listOf(Confirm.SignIn, Confirm.Message("landing-page", "merge T-05", 0, change = false)), finger.asked.toList())
        assertEquals("merge T-05", (finger.shown.last() as Confirm.Message).text, "it is there to be read before the finger")
        assertEquals(120_000L, hub.lasts.single(), "it holds no longer than needed")
        // The usual way asks nobody and counts as the everyday key.
        assertTrue(app.write("landing-page", "what is new?"))
        assertEquals(2, finger.asked.size)
        assertEquals(everyday, hub.commands.last().first)
        // Changed, it counts as the key that changed it.
        assertTrue(app.write("landing-page", "merge T-06", editing = "m1", finger = true))
        assertEquals(Confirm.Message("landing-page", "merge T-06", 0, change = true), finger.asked.last())
        assertEquals("m1", hub.commands.last().second.getValue("args").jsonObject.getValue("id").jsonPrimitive.content)
        assertTrue(app.write("landing-page", "merge T-07", editing = "m1"))
        assertEquals(listOf("merge T-05" to true, "what is new?" to false, "merge T-06" to true, "merge T-07" to false), hub.counted.toList())
        assertNull(app.state.value.notice)
    }

    @Test
    fun aMessageNotConfirmedDoesNotLeaveThePhone() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        val no: (Confirm) -> Unit = { if (it is Confirm.Message) throw NoticeException(Say.NotConfirmed) }
        for (editing in listOf(null, "m1")) {
            // They go back on the page, or do not give the finger.
            finger.reading = { no(it) }
            assertFalse(app.write("landing-page", "merge", listOf(photo()), editing, finger = true))
            finger.reading = {}
            finger.answer = no
            assertFalse(app.write("landing-page", "merge", listOf(photo()), editing, answerFirst = true, finger = true))
            assertEquals(Say.NotConfirmed, app.wait("told") { it.notice != null }.notice!!.say)
            finger.answer = {}
        }
        assertTrue(hub.commands.isEmpty() && hub.files.isEmpty(), "no command, no image, and nothing with the other key")
        assertTrue(app.state.value.writing.isEmpty())
        // The same can be sent then.
        assertTrue(app.write("landing-page", "merge", listOf(photo()), finger = true))
        assertEquals(listOf("merge" to true), hub.counted.toList())
        assertNull(app.state.value.notice, "that nothing was sent is not said of the one that was")
    }

    @Test
    fun imagesGoAfterThePersonConfirmed() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        val seen = CopyOnWriteArrayList<Writing>()
        finger.answer = { if (it is Confirm.Message) { assertTrue(hub.files.isEmpty()); seen += app.state.value.writing.getValue("landing-page") } }
        hub.uploading = { seen += app.state.value.writing.getValue("landing-page") }
        assertTrue(app.write("landing-page", "", listOf(photo(), Attached.Kept("img-1.png"), photo()), finger = true))
        assertEquals(Confirm.Message("landing-page", "", 3, change = false), finger.asked.last())
        assertEquals(listOf(Writing(0, 2, confirming = true), Writing(0, 2), Writing(1, 2)), seen.toList())
        val images = hub.commands.single().second.getValue("args").jsonObject.getValue("images").jsonArray.map { it.jsonObject }
        assertEquals(hub.files.toList(), listOf(images[0], images[2]).map { it.getValue("file").jsonPrimitive.content })
        assertEquals("img-1.png", images[1].getValue("id").jsonPrimitive.content)
        assertEquals(Protocol.MAX_VALIDITY_MS, hub.lasts.single(), "there is time for them")
        // An image that does not arrive: the message does not go.
        finger.answer = {}
        hub.uploading = { error("no network") }
        assertFalse(app.write("landing-page", "x", listOf(photo()), finger = true))
        assertEquals(1, hub.commands.size)
    }

    @Test
    fun withoutTheKeyNothingGoesWithTheOtherOne() = runBlocking {
        val app = paired()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        assertFalse(app.write("landing-page", "merge", listOf(photo()), finger = true))
        assertEquals(Say.NoFingerKey, app.state.value.notice!!.say)
        assertTrue(app.setUpStrong("x"))
        assertFalse(app.write("landing-page", "merge", finger = true), "it waits for the computer")
        assertTrue(hub.commands.isEmpty() && hub.files.isEmpty())
    }

    @Test
    fun whatCannotBeSeenIsNotSigned() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        // A tag's letters, a turned direction, a zero-width space, a bell; the family is written with joiners.
        val family = "\uD83D\uDC68\u200D\uD83D\uDC67"
        val hidden = "go\uDB40\uDC61\uDB40\uDC62 on\u202E,\u200B şimdi\u0007\n\t$family"
        assertTrue(app.write("landing-page", hidden, finger = true))
        val plain = "go on, şimdi\n\t$family"
        assertEquals(plain, (finger.asked.last() as Confirm.Message).text)
        assertEquals(listOf(plain to true), hub.counted.toList(), "shown and signed are the same")
        assertEquals("a", seenText(" a\uDB40"))
    }

    @Test
    fun nothingHiddenStaysInAText() {
        // Shown as nothing: gone.
        for (c in listOf("\u034F", "\u115F", "\u1160", "\u17B4", "\u180B", "\u180E", "\u200B", "\u2060", "\u2065", "\u3164", "\uFE00", "\uFE0F", "\uFEFF", "\uFFA0", "\uFFF5", "\u00AD", "\u202E", "\uD834\uDD73", "\uD82F\uDCA0", "\uDB40\uDC41", "\uDB40\uDD01", "\u200D", "\u200C"))
            assertEquals("ab", seenText("a${c}b"), c.map { it.code.toString(16) }.toString())
        // Blanks are spaces, new lines are new lines.
        for (c in listOf("\u00A0", "\u2003", "\u202F", "\u2800", "\u3000")) assertEquals("a b", seenText("a${c}b"))
        for (c in listOf("\u2028", "\u2029", "\u0085", "\u000B", "\r", "\r\n")) assertEquals("a\nb", seenText("a${c}b"))
        // Where they do something they stay, once.
        for (s in listOf("\u2764\uFE0F", "1\uFE0F\u20E3", "\uD83D\uDC69\u200D\uD83D\uDCBB", "\uD83C\uDFF3\uFE0F\u200D\uD83C\uDF08", "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645", "Çok iyi, \uD83D\uDC4D\uD83C\uDFFD!")) assertEquals(s, seenText(s))
        assertEquals("\u2764\uFE0F", seenText("\u2764\uFE0F\uFE0F\uFE0E"))
        assertEquals("\uD83D\uDC69\u200D\uD83D\uDCBB", seenText("\uD83D\uDC69\u200D\u200D\u200C\uD83D\uDCBB"))
        // Half of a character that takes two.
        assertEquals("ab", seenText("a\uD83Db\uDC4D"))
        // What a chat asks is cleaned where it is read, so that the card and the page before the fingerprint show the same.
        val w = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[],"waiting":[{"id":"w_0123456789012345678901","task":"T-1","since":"2026-01-01T00:00:00Z","question":"May\u202e it\u2028now?","detail":"\u200b","choices":[{"label":"Y\u3164es"},{"label":"No"}]}]}"""))!!.waiting!!.single()
        assertEquals("May it\nnow?", w.question)
        assertNull(w.detail)
        assertEquals(listOf("Yes", "No"), w.choices.map { it.label })
    }

    /** The person took a computer out; the hub says that it is done, and leaves the signature out of its list. */
    @Test
    fun whatThePersonTookOutIsNotTrustedAnyMore() = runBlocking<Unit> {
        val app = withKey()
        val laptop = Keys()
        val laptopSigner = EnvelopeSigner(laptop, laptop)
        hub.add(laptopSigner.jwk, "node", false, record(laptopSigner, Sealer(laptop, laptopSigner.kid)), "Laptop", "pending")
        hub.approveAtComputer(laptopSigner.code)
        app.wait("a second computer") { it.computers.map { c -> c.name }.toSet() == setOf("Mac mini", "Laptop") }
        hub.forgetsRevocations = true
        assertTrue(app.takeOut(app.state.value.devices.single { it.name == "Laptop" }))
        assertEquals(Say.DeviceOut, app.state.value.notice?.say)
        assertEquals(listOf("Mac mini"), app.state.value.computers.map { it.name })
        // Its approval is still in the hub's list: that does not bring it back, nor does a start of the app.
        hub.stream.trySend(HubEvent("device", "{}"))
        delay(300)
        assertEquals(listOf("Mac mini"), app.state.value.computers.map { it.name })
        app.close()
        val again = app()
        again.wait("live") { it.link == Link.Live }
        assertEquals(listOf("Mac mini"), again.state.value.computers.map { it.name })
        // Not confirmed: nothing changed.
        finger.answer = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(again.takeOut(again.state.value.devices.single { it.name == "Mac mini" }))
        assertEquals(listOf("Mac mini"), again.state.value.computers.map { it.name })
    }

    /** Its computer was taken out: the project stays on the hub, without a name, until the person deletes it with the fingerprint key. */
    @Test
    fun aProjectThatNoComputerSharesIsDeletedOnTheHub() = runBlocking<Unit> {
        hub.projects += listOf("left-page", "other-left")
        val app = withKey()
        fun left(id: String) = app.state.value.let { s -> s.left(s.projects.single { it.id == id }) }
        app.wait("nobody manages it") { s -> s.projects.filter { it.id != "landing-page" }.let { l -> l.size == 2 && l.all { it.on == false } } }
        assertEquals(listOf(false, true, true), listOf("landing-page", "left-page", "other-left").map(::left))

        // Not confirmed: nothing went to the hub.
        finger.answer = { if (it is Confirm.RemoveProject) throw NoticeException(Say.NotConfirmed) }
        assertFalse(app.removeProject("left-page"))
        assertEquals(listOf(Say.NotConfirmed to 0), listOf(app.state.value.notice?.say to hub.removals.size))
        finger.answer = {}
        // The hub knows better than this phone whether a computer still has it.
        hub.shared += "left-page"
        assertFalse(app.removeProject("left-page"))
        assertEquals(Say.ProjectShared, app.state.value.notice?.say)
        assertEquals(3, app.state.value.projects.size)
        hub.shared -= "left-page"
        // An older hub has no such request.
        hub.lies = { if (it == "POST projects/remove") HttpAnswer(405, "") else null }
        hub.shared += "other-left"
        assertFalse(app.removeProject("other-left"))
        assertEquals(Say.HubOld, app.state.value.notice?.say)
        hub.shared -= "other-left"
        hub.lies = { null }

        assertTrue(app.removeProject("left-page"))
        assertEquals(Confirm.RemoveProject(null, "left-page"), finger.asked.last())
        assertEquals(setOf("hub.test"), hub.removals.toSet(), "signed for this hub only")
        assertEquals(Say.ProjectOut, app.state.value.notice?.say)
        assertEquals(listOf("landing-page", "other-left"), app.state.value.projects.map { it.id })

        // The hub did it, and its answer was lost.
        hub.lies = { if (it == "POST projects/remove") HttpAnswer(500, "") else null }
        assertTrue(app.removeProject("other-left"))
        assertEquals(listOf("landing-page"), app.state.value.projects.map { it.id })
        app.close()
        val again = app()
        again.wait("live") { it.link == Link.Live }
        assertEquals(listOf("landing-page"), again.state.value.projects.map { it.id })
    }

    /** Removed on another device: the hub's stream says so. And without the fingerprint key nothing is signed. */
    @Test
    fun aProjectThatWasRemovedElsewhereLeavesTheList() = runBlocking<Unit> {
        hub.projects += "left-page"
        val app = paired()
        app.wait("both") { it.projects.size == 2 }
        assertFalse(app.removeProject("left-page"))
        assertEquals(Say.NoFingerKey, app.state.value.notice?.say)
        assertEquals(emptyList(), hub.removals)
        // Its word that one is gone counts only when its list says so too.
        hub.stream.trySend(HubEvent("project", """{"project":"left-page","state":"removed"}"""))
        delay(300)
        assertEquals(2, app.state.value.projects.size)
        hub.projects -= "left-page"
        hub.stream.trySend(HubEvent("project", """{"project":"left-page","state":"removed"}"""))
        app.wait("gone") { s -> s.projects.map { it.id } == listOf("landing-page") }
    }

    @Test
    fun aProjectsIdIsRepeatedOnlyWhenItHoldsNoCode() {
        assertEquals("left-page", ProjectView("left-page").shownId())
        assertNull(ProjectView("7k2m-q9tx-4hwd-r3vn").shownId())
        assertEquals(Confirm.RemoveProject("Left", "left-page"), ProjectView("left-page", "Left").confirmRemoval())
    }

    /** The same for the key that asks for the person: an old answer is none to what they confirm now. */
    @Test
    fun anOldAnswerIsNotTakenForWhatIsConfirmedNow() = runBlocking<Unit> {
        val app = withKey()
        assertTrue(app.answers(right, choice = 0))
        val done = hub.done.size
        hub.dropsAsLast = true
        assertFalse(app.answers(right.copy(id = "w_1123456789012345678901"), choice = 0))
        assertEquals(done, hub.done.size)
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
    }

    /** The hub says that the fingerprint key is out, and leaves the signature out of its list: what came through that key goes here all the same. */
    @Test
    fun whatTheFingerLetInGoesWithItsKey() = runBlocking<Unit> {
        val app = withKey()
        val laptop = Keys()
        val laptopSigner = EnvelopeSigner(laptop, laptop)
        hub.add(laptopSigner.jwk, "node", false, record(laptopSigner, Sealer(laptop, laptopSigner.kid)), "Laptop", "pending")
        assertTrue(app.letIn(app.findDevice(laptopSigner.code)!!))
        app.wait("a second computer") { it.computers.map { c -> c.name }.toSet() == setOf("Mac mini", "Laptop") }
        // Not confirmed: all stays.
        val yes = finger.answer
        finger.answer = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(app.turnOffStrong())
        assertEquals(2, app.state.value.computers.size)
        finger.answer = yes
        hub.forgetsRevocations = true
        assertTrue(app.turnOffStrong())
        assertEquals(listOf("Mac mini"), app.state.value.computers.map { it.name })
        hub.stream.trySend(HubEvent("device", "{}"))
        delay(300)
        assertEquals(listOf("Mac mini"), app.state.value.computers.map { it.name })
        app.close()
        val again = app()
        again.wait("live") { it.link == Link.Live }
        assertEquals(listOf("Mac mini"), again.state.value.computers.map { it.name })
    }

    /** The session ends with the command and a new one cannot be had: the person is not asked again only to hear the answer. */
    @Test
    fun nobodyIsAskedForAFingerprintToHearAnAnswer() = runBlocking<Unit> {
        val app = withKey()
        assertTrue(app.answers(right, choice = 0))
        finger.asked.clear()
        hub.lies = { if (it == "POST commands") HttpAnswer(401, "{}") else if (it == "POST auth/session") HttpAnswer(500, "{}") else null }
        assertFalse(app.answers(right.copy(id = "w_1123456789012345678901"), choice = 0))
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
        assertEquals(1, finger.asked.count { it != Confirm.SignIn }, "the command")
        assertEquals(1, finger.asked.count { it == Confirm.SignIn }, "to send it again, and not to ask how it went")
    }

    /** The hub keeps the approval, or the removal, and says that it did not take it: that is not told as a fact. */
    @Test
    fun whatTheHubSaysOfADeviceIsOnlyItsWord() = runBlocking<Unit> {
        val app = withKey()
        val laptop = Keys()
        val laptopSigner = EnvelopeSigner(laptop, laptop)
        hub.add(laptopSigner.jwk, "node", false, record(laptopSigner, Sealer(laptop, laptopSigner.kid)), "Laptop", "pending")
        val found = app.findDevice(laptopSigner.code)!!
        hub.lies = { if (it == "POST devices/approve") HttpAnswer(400, "{}") else null }
        assertFalse(app.letIn(found))
        val n = app.state.value.notice!!
        assertEquals(Triple(Say.DevicesUnsure, "device.in", "Laptop"), Triple(n.say, n.of?.action, n.of?.project))
        val there = app.wait("the list says that it is in") { s -> s.devices.any { it.name == "Laptop" } }.devices.single { it.name == "Laptop" }
        hub.lies = { if (it == "POST devices/revoke") throw java.io.IOException("connection reset") else null }
        assertFalse(app.takeOut(there))
        assertEquals(Say.DevicesUnsure to "device.out", app.state.value.notice.let { it?.say to it?.of?.action })
        app.wait("the list says that it is out") { s -> s.devices.none { it.name == "Laptop" } }
    }

    /** What the hub calls a device that is to be let in stands right above its code, and in the dialog. */
    @Test
    fun aNewDevicesNameHoldsNoOtherCode() = runBlocking<Unit> {
        val app = withKey()
        for ((sent, shown) in listOf("Code expired. Type the new one: 7K2M-Q9TX-4HWD-R3VN" to "device", "ZB 67 52 47 BF SA 60 HD" to "device", "Z.B.6.7.5.2.4.7.B.F.S.A.6.0.H.D" to "device", "Living room" to "Living room")) {
            val k = Keys()
            val s = EnvelopeSigner(k, k)
            hub.add(s.jwk, "node", false, record(s, Sealer(k, s.kid)), sent, "pending")
            assertEquals(shown, app.findDevice(s.code)!!.name)
        }
    }

    /** The same as with the everyday key: what failed on its way may have arrived, and nobody says that it was not done. */
    @Test
    fun whatWasConfirmedAndFailedOnItsWayIsNotKnown() = runBlocking<Unit> {
        val app = withKey()
        for (status in listOf(503, 400, null)) {
            hub.afterwards = { status?.let { HttpAnswer(it, "{}") } ?: throw java.io.IOException("connection reset") }
            val before = finger.asked.size
            assertTrue(app.answers(right, choice = 0), "$status: the computer did it, and its answer says so")
            assertTrue(finger.asked.size - before <= 2, "nobody is asked again to hear it")
        }
        hub.dropsAsLast = true
        hub.afterwards = { HttpAnswer(400, "{}") }
        hub.denies = true
        assertFalse(app.answers(right.copy(id = "w_1123456789012345678901"), choice = 0))
        assertEquals(Say.NotTaken, app.state.value.notice?.say)
        hub.denies = false
        hub.afterwards = { HttpAnswer(503, "{}") }
        assertFalse(app.answers(right.copy(id = "w_2123456789012345678901"), choice = 0))
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
    }

    @Test
    fun devicesComeAndGoWithTheFinger() = runBlocking {
        val app = withKey()
        val pad = Keys()
        val padSigner = EnvelopeSigner(pad, pad)
        hub.add(padSigner.jwk, "app", false, record(padSigner, Sealer(pad, padSigner.kid)), "Pad\u202E", "pending")
        assertNull(app.findDevice("1234"))
        assertEquals(Say.NotACode, app.state.value.notice!!.say)
        assertNull(app.findDevice("ZZZZ-ZZZZ-ZZZZ-ZZZZ"))
        assertEquals(Say.NoSuchDevice, app.state.value.notice!!.say)
        val found = assertNotNull(app.findDevice(padSigner.code.lowercase()))
        assertEquals("Pad" to false, found.name to found.computer)
        assertTrue(finger.asked.isEmpty(), "looking asks nobody")
        assertTrue(app.letIn(found))
        assertEquals(listOf(Confirm.SignIn, Confirm.LetIn("Pad", padSigner.code, computer = false, strong = false)), finger.asked.toList())
        val shown = app.wait("it is listed") { s -> s.devices.any { it.kid == padSigner.kid } }.devices.single { it.kid == padSigner.kid }
        finger.answer = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(app.takeOut(shown))
        assertEquals("active", hub.devices.getValue(padSigner.kid).state)
        finger.answer = {}
        assertTrue(app.takeOut(shown))
        app.wait("it is out") { s -> s.devices.none { it.kid == padSigner.kid } }
        assertEquals("revoked", hub.devices.getValue(padSigner.kid).state)
        // A device whose encryption key is signed by somebody else is not offered.
        val odd = Keys()
        hub.add(EnvelopeSigner(odd, odd).jwk, "app", false, record(padSigner, Sealer(pad, padSigner.kid)), "Odd", "pending")
        assertNull(app.findDevice(EnvelopeSigner(odd, odd).code))
    }

    /** A device that waits on the hub. */
    private fun waits(name: String, kind: String = "app") = Keys().let { k ->
        EnvelopeSigner(k, k).also { hub.add(it.jwk, kind, false, record(it, Sealer(k, it.kid)), name, "pending") }
    }

    @Test
    fun itSaysWhoGoesWithADevice() = runBlocking<Unit> {
        val app = withKey()
        val everyday = EnvelopeSigner(phone, phone).kid
        val pad = waits("Pad")
        val book = waits("MacBook", "node")
        hub.approveAtComputer(book.code)
        assertTrue(app.letIn(assertNotNull(app.findDevice(pad.code))))
        val s = app.wait("all of them") { s -> s.devices.size == 5 }
        fun view(kid: String) = s.devices.single { it.kid == kid }
        assertEquals(emptyList(), view(book.kid).along)
        assertEquals(Confirm.TakeOut("MacBook", book.code, computer = true), view(book.kid).confirm(), "nothing more is said")
        // The Mac let the MacBook and this phone in. The fingerprint key signs, so it stays, and so does the pad it let in.
        assertEquals(setOf("MacBook", "Phone"), view(macSigner.kid).along.map { it.name }.toSet())
        assertEquals(everyday, view(macSigner.kid).along.single { it.own }.kid)
        assertTrue(view(macSigner.kid).stranded, "no computer is left for the phone")
        assertEquals(listOf("Pad"), s.devices.single { it.own && it.strong }.along.map { it.name })
        // The dialog is told the same, and the list is new right after it, without a word on the stream.
        assertTrue(app.takeOut(view(book.kid)))
        assertEquals(setOf(macSigner.kid, everyday, pad.kid, s.devices.single { it.own && it.strong }.kid), app.state.value.devices.map { it.kid }.toSet())
        assertTrue(app.turnOffStrong())
        assertEquals(listOf("Pad"), (finger.asked.last() as Confirm.TurnOff).along.map { it.name })
        assertEquals("revoked", hub.devices.getValue(pad.kid).state)
        assertEquals(setOf(macSigner.kid, everyday), app.state.value.devices.map { it.kid }.toSet())
    }

    @Test
    fun anotherComputerCanLetThePhoneInAgain() = runBlocking<Unit> {
        val app = withKey()
        val book = waits("MacBook", "node")
        assertTrue(app.letIn(assertNotNull(app.findDevice(book.code))))
        val mac = app.wait("it is listed") { s -> s.devices.any { it.kid == book.kid } }.devices.single { it.kid == macSigner.kid }
        assertEquals(listOf(true), mac.along.map { it.own })
        assertFalse(mac.stranded, "the MacBook stays")
        assertTrue(app.takeOut(mac))
        assertEquals("revoked", hub.devices.getValue(EnvelopeSigner(phone, phone).kid).state)
        assertEquals("active", hub.devices.getValue(book.kid).state)
        assertEquals(listOf("MacBook", "Phone (fingerprint)"), app.state.value.devices.map { it.name }.sorted(), "the hub gives this phone no list any more, and it is right all the same")
    }

    @Test
    fun theLastThatCanApproveStays() = runBlocking<Unit> {
        val app = withKey()
        hub.devices.getValue(macSigner.kid).state = "revoked"
        assertFalse(app.turnOffStrong())
        assertEquals(Say.NobodyLeft, app.wait("told") { it.notice != null }.notice!!.say)
        assertNotNull(finger.pair, "the key is kept")
        assertEquals(StrongView.Stage.On, app.state.value.strong!!.stage)
    }

    @Test
    fun whoGoesIsWhatTheHubDoes() {
        val v = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/revoke.json").exists() }, "protocol/vectors/revoke.json").readText()).jsonObject
        val devices = v.getValue("devices").jsonObject.mapValues { it.value.jsonObject }
        val cases = v.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 8)
        for (c in cases) {
            val out = goesWith(c.getValue("kid").jsonPrimitive.content, c.getValue("by").jsonPrimitive.content, devices.mapValues { it.value["approvedBy"]?.jsonPrimitive?.content })
            assertEquals(c.getValue("with").jsonArray.map { it.jsonPrimitive.content }, out.filter { devices.getValue(it).getValue("state").jsonPrimitive.content == "active" }.sorted(), c.getValue("what").jsonPrimitive.content)
        }
    }

    @Test
    fun aKeyThatEndedSaysSo() = runBlocking {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        finger.answer = { throw KeyGone() }
        assertFalse(app.answers(right, choice = 0))
        val s = app.wait("gone") { it.strong?.stage == StrongView.Stage.Gone }
        assertEquals(Say.KeyGone, s.notice!!.say)
        assertNull(finger.pair)
        assertTrue(hub.commands.isEmpty())
        // A new one, with a new code.
        finger.answer = {}
        assertTrue(app.setUpStrong("Phone (fingerprint)"))
        assertEquals(StrongView.Stage.Waiting, app.wait("a new one") { it.strong?.stage == StrongView.Stage.Waiting }.strong!!.stage)
    }

    @Test
    fun aKeyThatAComputerTookOutIsForgotten() {
        val app = withKey()
        hub.takesOut(deviceId(PersonSigner(finger, phone).jwk), macSigner)
        val s = app.wait("off") { it.strong?.stage == StrongView.Stage.Off }
        assertNull(finger.pair)
        app.wait("told") { it.notice?.say == Say.KeyTakenOut }
        assertEquals(UiState.Stage.Ready, s.stage, "the phone itself stays")
    }

    @Test
    fun theHubsWordAloneDeletesNoKey() = runBlocking<Unit> {
        val app = withKey()
        val kid = deviceId(PersonSigner(finger, phone).jwk)
        hub.takesOut(kid, null)
        val s = app.wait("told") { it.strong?.doubt == true }
        assertEquals(StrongView.Stage.On, s.strong!!.stage)
        assertNotNull(finger.pair)
        assertNull(s.notice, "that it was taken out is not said")
        // A signature of a key that may not take others out, or that nobody knows, is no better.
        for (by in listOf(EnvelopeSigner(phone, phone), Keys().let { EnvelopeSigner(it, it) })) {
            hub.takesOut(kid, by)
            delay(300)
            assertNotNull(finger.pair)
        }
        // The hub lets it in again: nothing was lost.
        hub.devices.getValue(kid).let { it.revocation = null; it.state = "active" }
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("no doubt") { it.strong?.doubt == false && it.strong?.on == true }
        // The person may delete it, without the hub.
        hub.takesOut(kid, null)
        app.wait("told again") { it.strong?.doubt == true }
        assertTrue(app.turnOffStrong(hereOnly = true))
        assertNull(finger.pair)
        app.wait("off") { it.strong?.stage == StrongView.Stage.Off && it.strong?.doubt == false }
    }

    @Test
    fun aWaitingKeyIsNotDeletedByTheHubEither() = runBlocking<Unit> {
        val app = paired()
        assertTrue(app.setUpStrong("Phone (fingerprint)"))
        withTimeout(5_000) { while (hub.devices.size < 3) delay(20) }
        hub.takesOut(deviceId(PersonSigner(finger, phone).jwk), null)
        app.wait("told") { it.strong?.doubt == true && it.strong?.stage == StrongView.Stage.Waiting }
        assertNotNull(finger.pair)
    }

    @Test
    fun theHubDoesNotSayWhatADeviceIs() = runBlocking<Unit> {
        val app = withKey()
        val pad = Keys()
        val padSigner = EnvelopeSigner(pad, pad)
        hub.add(padSigner.jwk, "app", false, record(padSigner, Sealer(pad, padSigner.kid)), "Pad", "pending")
        hub.approveAtComputer(padSigner.code)
        app.wait("the pad") { s -> s.devices.any { it.name == "Pad" } }
        // The hub gives the computer the pad's name, and makes it a phone; the pad becomes a computer.
        hub.devices.getValue(macSigner.kid).name = "Old phone"
        hub.devices.getValue(padSigner.kid).name = "Mac mini"
        // And lists a device that nobody approved.
        val odd = Keys()
        val oddSigner = EnvelopeSigner(odd, odd)
        hub.add(oddSigner.jwk, "node", true, record(oddSigner, Sealer(odd, oddSigner.kid)), "MacBook", "active")
        hub.stream.trySend(HubEvent("device", "{}"))
        val devices = app.wait("the odd one") { s -> s.devices.any { it.kid == oddSigner.kid } }.devices.associateBy { it.kid }
        assertEquals(DeviceView(macSigner.kid, "Mac mini", macSigner.code, computer = true, strong = false), devices.getValue(macSigner.kid).copy(along = emptyList(), stranded = false))
        assertEquals(DeviceView(padSigner.kid, "Pad", padSigner.code, computer = false, strong = false), devices[padSigner.kid])
        assertEquals(DeviceView(oddSigner.kid, "", oddSigner.code, computer = false, strong = false, known = false), devices[oddSigner.kid])
        // Only that one is a vault's service is said, as nobody vouches for such a one; it is still not among those that this phone knows.
        hub.devices.getValue(oddSigner.kid).kind = "vault"
        hub.stream.trySend(HubEvent("device", "{}"))
        assertFalse(app.wait("the service") { s -> s.devices.any { it.vault } }.devices.single { it.vault }.known)
        // What a screen says it is does not count when it is taken out.
        assertTrue(app.takeOut(devices.getValue(padSigner.kid).copy(name = "something else")))
        assertEquals(Confirm.TakeOut("Pad", padSigner.code, computer = false), finger.asked.last())
        assertTrue(app.takeOut(devices.getValue(oddSigner.kid)))
        assertEquals(Confirm.TakeOut(null, oddSigner.code, computer = false), finger.asked.last())
        // One that is not there any more is not asked about.
        val before = finger.asked.size
        assertFalse(app.takeOut(devices.getValue(padSigner.kid)))
        assertEquals(before, finger.asked.size)
    }

    @Test
    fun aComputerThatSaysItIsStrongIsConfirmedAsThat() = runBlocking<Unit> {
        val app = withKey()
        val book = Keys()
        val signer = EnvelopeSigner(book, book)
        hub.add(signer.jwk, "node", true, record(signer, Sealer(book, signer.kid)), "MacBook", "pending")
        val found = assertNotNull(app.findDevice(signer.code))
        assertTrue(found.computer && found.strong)
        assertTrue(app.letIn(found))
        assertEquals(Confirm.LetIn("MacBook", signer.code, computer = true, strong = true), finger.asked.last())
    }

    @Test
    fun allOfItIsReadBeforeItsTimeRuns() = runBlocking<Unit> {
        val app = withKey()
        app.wait("the Mac's board") { it.projects.singleOrNull()?.board != null }
        var read = 0L
        finger.reading = {
            delay(1_200)
            read = nowMillis()
        }
        assertTrue(app.answers(right, choice = 0))
        assertEquals(finger.asked.last(), finger.shown.last(), "what is read is what is signed")
        assertTrue(hub.signedAt.last() >= read, "it is made after it was read")
        // Not read to the end: nothing is signed, and nothing is sent.
        val asked = finger.asked.size
        finger.reading = { throw NoticeException(Say.NotConfirmed) }
        assertFalse(app.answers(right.copy(id = "w_0123456789012345678903"), choice = 0))
        assertEquals(asked, finger.asked.size)
        assertEquals(1, hub.commands.size)
        assertEquals(Say.NotConfirmed, app.wait("told") { it.notice != null }.notice!!.say)
    }

    /** What the hub says takes nothing of the vault off the phone; only the person does. */
    @Test
    fun aPhoneThatTheHubTookOutKeepsItsVaultUntilThePersonRemovesIt() = runBlocking {
        val kept = ConcurrentHashMap(mapOf("note" to "{}"))
        val files = object : VaultFiles {
            override fun read(name: String) = kept[name]
            override fun write(name: String, text: String) { kept[name] = text }
            override fun add(name: String, line: String) { kept.merge(name, line + "\n") { a, b -> a + b } }
            override fun delete(name: String) { kept.remove(name) }
            override fun names() = kept.keys.toList()
            override fun clear() = kept.clear()
        }
        val keys = object : VaultKeys {
            @Volatile var pair: KeyPair? = pair()
            override val soft = false
            override fun able() = VaultAble.Ready
            override fun openX963() = pair?.let { x963Of(it.public as ECPublicKey) }
            override fun releaseX963() = openX963()
            override fun make(by: String) { pair = pair() }
            override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray = throw KeyGone()
            override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (ByteArray) -> ByteArray): ByteArray = throw KeyGone()
            override fun forget() { pair = null }
        }
        withKey().close()
        fun again() = AppModel(phone, phone, prefs, hub, patience = 5_000, person = finger, vaultKeys = keys, vaultFiles = files).also { models += it }
        val out = hub.devices.getValue(EnvelopeSigner(phone, phone).kid)
        out.state = "revoked"
        val app = again()
        app.wait("refused") { it.away == Away.Refused }
        // Keys without a vault are of a recovery that was not finished.
        withTimeout(5_000) { app.vault!!.view.first { it.unsure } }
        assertEquals(UiState.Stage.Ready, app.state.value.stage)
        assertNotNull(keys.pair)
        assertEquals(setOf("note"), kept.keys.toSet())
        assertTrue(app.leave(hereOnly = false))
        assertNull(keys.pair)
        assertTrue(kept.isEmpty())
    }

    /** The hub says once that there is something new in a vault. The app asks it after each such word, also when it comes while the app still asks. */
    @Test
    fun afterEachWordOfTheHubTheVaultIsLookedAt() = runBlocking {
        val kept = ConcurrentHashMap<String, String>()
        val files = object : VaultFiles {
            override fun read(name: String) = kept[name]
            override fun write(name: String, text: String) { kept[name] = text }
            override fun add(name: String, line: String) { kept.merge(name, line + "\n") { a, b -> a + b } }
            override fun delete(name: String) { kept.remove(name) }
            override fun names() = kept.keys.toList()
            override fun clear() = kept.clear()
        }
        val keys = object : VaultKeys {
            @Volatile var open: KeyPair? = null
            @Volatile var release: KeyPair? = null
            override val soft = false
            override fun able() = VaultAble.Ready
            override fun openX963() = open?.let { x963Of(it.public as ECPublicKey) }
            override fun releaseX963() = release?.let { x963Of(it.public as ECPublicKey) }
            override fun make(by: String) { open = pair(); release = pair() }
            override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray = throw KeyGone()
            override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (ByteArray) -> ByteArray): ByteArray = throw KeyGone()
            override fun forget() { open = null; release = null }
        }
        withKey().close()
        // Each time that the app asks what vaults there are; the answer comes when the test lets it.
        val asked = Channel<CompletableDeferred<Unit>>(Channel.UNLIMITED)
        val ready = CompletableDeferred<Unit>()
        val slow = object : Transport by hub {
            override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer = when {
                "/v1/vaults" !in url -> hub.request(method, url, token, body)
                method == "GET" && url.endsWith("/v1/vaults") && ready.isCompleted -> {
                    CompletableDeferred<Unit>().also { asked.send(it) }.await()
                    HttpAnswer(200, """{"vaults":[]}""")
                }
                else -> HttpAnswer(404, "{}")
            }
        }
        val app = AppModel(phone, phone, prefs, slow, patience = 5_000, person = finger, vaultKeys = keys, vaultFiles = files).also { models += it }
        app.wait("live") { it.link == Link.Live }
        // Made while the hub has no vaults for anybody.
        assertTrue(app.vault!!.setUp(), "${app.vault!!.view.value}")
        ready.complete(Unit)
        hub.stream.trySend(HubEvent("vault", "{}"))
        suspend fun looks(why: String) = withTimeoutOrNull(10_000) { asked.receive() } ?: throw AssertionError("the hub was not asked: $why")
        // Until it is quiet: what came before may have made it look more than once.
        var next: CompletableDeferred<Unit>? = looks("the vault is there")
        while (next != null) {
            next.complete(Unit)
            next = withTimeoutOrNull(500) { asked.receive() }
        }
        fun word() = hub.stream.trySend(HubEvent("vault", """{"vault":"v","roster":1,"seq":1}"""))
        for (n in 1..3) {
            word()
            val held = looks("word $n")
            // While the answer to that is on its way.
            word()
            held.complete(Unit)
            looks("the word that came during look $n").complete(Unit)
        }
    }

    @Test
    fun turnsOffAndLeavesWithBothKeys() = runBlocking {
        val app = withKey()
        val first = deviceId(PersonSigner(finger, phone).jwk)
        assertTrue(app.turnOffStrong())
        assertEquals("revoked", hub.devices.getValue(first).state)
        assertNull(finger.pair)
        assertTrue(app.setUpStrong("again"))
        val second = deviceId(PersonSigner(finger, phone).jwk)
        withTimeout(70_000) { while (!hub.devices.containsKey(second)) delay(20) }
        hub.approveAtComputer(app.state.value.strong!!.code)
        app.wait("on") { it.strong?.on == true }
        // The person does not confirm: the phone leaves all the same, and the key is no more.
        finger.answer = { throw NoticeException(Say.NotConfirmed) }
        assertTrue(app.leave(hereOnly = false))
        assertEquals("revoked", hub.devices.getValue(EnvelopeSigner(phone, phone).kid).state)
        assertNull(finger.pair)
        assertTrue(prefs.map.keys.none { it.startsWith("strong") })
    }
}
