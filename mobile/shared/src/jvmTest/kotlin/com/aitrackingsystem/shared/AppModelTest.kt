package com.aitrackingsystem.shared

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.File
import java.io.IOException
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.minutes
import kotlin.time.TimeSource

/** The app's state against a hub that is played here, with the keys and the closed board of protocol/vectors/seal.json. */
class AppModelTest {
    private val v: JsonObject = run {
        var dir = File("").absoluteFile
        while (!File(dir, "protocol/vectors/seal.json").exists()) dir = dir.parentFile
        Json.parseToJsonElement(File(dir, "protocol/vectors/seal.json").readText()).jsonObject
    }
    private val mac = v.getValue("mac").jsonObject
    private val phone = v.getValue("phone").jsonObject
    private val macCode = deviceCode(Json.decodeFromJsonElement(Jwk.serializer(), mac.getValue("jwk")))

    private fun text(o: JsonObject, name: String) = o.getValue(name).jsonPrimitive.content
    private fun private(d: String): PrivateKey = KeyFactory.getInstance("EC").generatePrivate(
        ECPrivateKeySpec(BigInteger(1, Base64Url.decode(d)), AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }),
    )
    private fun point(of: JsonObject, name: String) = x963Of(Json.decodeFromJsonElement(Jwk.serializer(), of.getValue(name)))

    private inner class Signer(private val of: JsonObject = phone) : DeviceSigner {
        override val requiresPerson = false
        override fun publicKeyX963() = point(of, "jwk")
        override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(private(text(of, "d"))); update(data); sign() }
    }

    private inner class Crypto(private val of: JsonObject = phone) : JcaCrypto() {
        override fun encPublicKeyX963() = point(of, "enc")
        override fun agree(peerX963: ByteArray) = agreeWith(private(text(of, "encD")), peerX963, null)
    }

    /** Another device, with keys of its own; "contentKey" is the one it closes its boards with. */
    private fun device(): JsonObject {
        fun fixed(n: BigInteger) = n.toByteArray().let { b -> if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b }
        fun pair() = KeyPairGenerator.getInstance("EC").run { initialize(ECGenParameterSpec("secp256r1")); generateKeyPair() }.let { p ->
            val w = (p.public as ECPublicKey).w
            jwkOf(byteArrayOf(4) + fixed(w.affineX) + fixed(w.affineY)) to Base64Url.encode(fixed((p.private as ECPrivateKey).s))
        }
        val (jwk, d) = pair()
        val (enc, encD) = pair()
        return buildJsonObject {
            put("kid", deviceId(jwk)); put("jwk", Json.encodeToJsonElement(Jwk.serializer(), jwk)); put("d", d)
            put("enc", Json.encodeToJsonElement(Jwk.serializer(), enc)); put("encD", encD)
            put("contentKey", buildJsonObject { put("id", Base64Url.encode(Crypto().random(12))); put("key", Base64Url.encode(Crypto().random(32))) })
        }
    }

    /** A device's side (the Mac's): opens commands, answers them, writes boards, and approves and revokes devices. */
    private inner class Computer(private val of: JsonObject = mac) {
        private val crypto = Crypto(of)
        private val signer = EnvelopeSigner(Signer(of), crypto)
        private val sealer = Sealer(crypto, signer.kid)
        private var seq = 100L

        /** A command's id and what is in it. */
        fun open(e: Envelope): Pair<String, JsonObject> {
            val p = Json.parseToJsonElement(Base64Url.decode(e.payload).decodeToString()).jsonObject
            assertEquals(signer.kid, text(p, "aud"))
            val box = Json.decodeFromJsonElement(Box.serializer(), p.getValue("body").jsonObject.getValue("box"))
            return text(p, "jti") to sealer.unbox("command", e.kid, box)!!.jsonObject
        }

        fun result(jti: String, body: JsonObject): HubEvent {
            val box = sealer.box("result:$jti", text(phone, "kid"), Json.decodeFromJsonElement(Jwk.serializer(), phone.getValue("enc")), body)
            val record = signer.record("result", buildJsonObject { put("cmd", jti); put("box", Json.encodeToJsonElement(Box.serializer(), box)) }, nowMillis())
            return HubEvent("result", buildJsonObject { put("jti", jti); put("record", Json.encodeToJsonElement(Envelope.serializer(), record)) }.toString())
        }

        /** An image a command brought, taken from the hub and opened. */
        fun file(ref: JsonObject, closed: JsonElement) =
            sealer.openFile("landing-page", FileRef(text(ref, "file"), text(ref, "key")), Json.decodeFromJsonElement(ClosedFile.serializer(), closed))

        /** An image it puts on the hub, and where. */
        fun put(bytes: ByteArray): JsonObject {
            val (ref, closed) = sealer.closeFile("landing-page", bytes)
            hub.files[ref.file] = Json.encodeToJsonElement(ClosedFile.serializer(), closed)
            return buildJsonObject { put("ok", true); put("detail", Json.encodeToString(FileRef.serializer(), ref)) }
        }

        private val contentKey = (of["contentKey"] ?: v.getValue("contentKey")).jsonObject

        /** Its content key, given to the phone. */
        fun grant(): JsonElement {
            val id = text(contentKey, "id")
            val eph = crypto.ephemeral(point(phone, "enc"))
            val epk = jwkOf(eph.publicX963)
            val info = listOf("aitrack-grant-v1", "landing-page\n$id", signer.kid, text(phone, "kid"), epk.x, epk.y).joinToString("\n")
            val n = crypto.random(12)
            val box = Box(epk, Base64Url.encode(n), Base64Url.encode(crypto.aesGcmSeal(Hkdf.key(eph.shared, info), n, info.encodeToByteArray(), Base64Url.decode(text(contentKey, "key")))))
            return Json.encodeToJsonElement(Envelope.serializer(), signer.record("key.grant", buildJsonObject {
                put("project", "landing-page"); put("key", id); put("to", text(phone, "kid")); put("box", Json.encodeToJsonElement(Box.serializer(), box))
            }, nowMillis()))
        }

        /** What it says of itself, closed for the phone ("to": what the record says it is for). */
        fun status(body: String, at: Long = nowMillis(), to: String = text(phone, "kid")): JsonElement {
            val box = sealer.box("status", text(phone, "kid"), Json.decodeFromJsonElement(Jwk.serializer(), phone.getValue("enc")), Json.parseToJsonElement(body))
            return Json.encodeToJsonElement(Envelope.serializer(), signer.record("status", buildJsonObject { put("to", to); put("box", Json.encodeToJsonElement(Box.serializer(), box)) }, at))
        }

        fun approves(d: JsonObject, name: String, kind: String, strong: Boolean = false, at: Long = nowMillis()) = signer.sign("device.trust", "*", buildJsonObject {
            put("device", buildJsonObject { put("kid", d.getValue("kid")); put("name", name); put("kind", kind); put("jwk", d.getValue("jwk")); put("strong", strong) })
        }, at)

        fun revokes(d: JsonObject) = signer.sign("device.revoke", "*", buildJsonObject { put("kid", d.getValue("kid")) }, nowMillis())

        fun board(body: JsonElement) = doc("board", body)

        /** A document of the project, closed and signed by it. */
        fun doc(name: String, body: JsonElement): JsonObject {
            val key = contentKey
            val n = Base64Url.encode(crypto.random(12))
            val header = listOf("aitrack-seal-v1", "landing-page", "doc:$name", signer.kid, text(key, "id"), n).joinToString("\n")
            val plain = buildJsonObject { put("at", nowMillis()); put("seq", seq++); put("body", body) }.toString().encodeToByteArray()
            val c = Base64Url.encode(crypto.aesGcmSeal(Base64Url.decode(text(key, "key")), Base64Url.decode(n), header.encodeToByteArray(), plain))
            val sig = EcdsaSignature.derToRaw(Signer(of).sign("$header\n$c".encodeToByteArray()))
            return buildJsonObject { put("v", 1); put("kid", signer.kid); put("key", text(key, "id")); put("n", n); put("c", c); put("sig", Base64Url.encode(sig)) }
        }
    }

    private class MapPrefs : Prefs {
        val map = java.util.concurrent.ConcurrentHashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun set(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }

    private inner class FakeHub : Transport {
        @Volatile var up = true
        @Volatile var holder = text(mac, "kid")
        @Volatile var state = "active"
        @Volatile var revocation: Envelope? = null
        @Volatile var board: JsonElement = v.getValue("doc")
        /** What a hub that means harm says in place of an answer, by the request; null: the honest answer. */
        @Volatile var harm: (String) -> String? = { null }
        /** The document "info"; null: nobody wrote one, which the hub says with an empty one (Store.Doc in hub/server/store.go). */
        @Volatile var info: JsonElement? = null
        /** What the computer says to a command; null: nothing. */
        @Volatile var answers: (JsonObject) -> JsonObject? = { null }
        /** What it says of whether the Mac is connected, as it stands in the list; empty: an older hub. */
        @Volatile var presence = ""
        /** What the computers said of how they are doing; null: a hub from before that. */
        @Volatile var statuses: List<JsonElement>? = null
        /** The devices next to the Mac, as this hub lists them: each one as a computer, whatever it is. */
        val others: MutableMap<String, JsonObject> = java.util.Collections.synchronizedMap(LinkedHashMap())
        val grants = java.util.concurrent.CopyOnWriteArrayList<JsonElement>()
        fun lists(d: JsonObject, approval: Envelope, revocation: Envelope? = null) {
            others[text(d, "kid")] = buildJsonObject {
                put("name", "a computer"); put("kind", "node"); put("state", "active"); put("jwk", d.getValue("jwk"))
                put("approval", Json.encodeToJsonElement(Envelope.serializer(), approval))
                if (revocation != null) put("revocation", Json.encodeToJsonElement(Envelope.serializer(), revocation))
            }
        }
        /** How often it still says "too many requests" instead of the list. */
        val busy = java.util.concurrent.atomic.AtomicInteger()
        /** The same for a registration. */
        val busyRegistering = java.util.concurrent.atomic.AtomicInteger()
        /** What a read says instead of the document, one after the other; null: the connection breaks. */
        val fails = java.util.concurrent.ConcurrentHashMap<String, List<Int?>>()
        fun failing(path: String, vararg how: Int?) { fails["GET projects/$path"] = how.toList() }
        fun refusing(path: String, status: Int) { fails[path] = List(20) { status } }
        @Volatile var projects = listOf("landing-page")
        /** When each document or key list was asked for. */
        val reads = java.util.concurrent.CopyOnWriteArrayList<Pair<String, Long>>()
        fun times(path: String) = reads.filter { it.first == "GET projects/$path" }.map { it.second }
        /** What happens in the moment the stream opens: nothing of it is told on the stream. */
        @Volatile var opening: () -> Unit = {}
        /** Called with each request before it is answered: a test can hold it there. */
        @Volatile var comes: (String) -> Unit = {}
        /** The stream opens and says nothing. */
        @Volatile var silent = false
        val files = java.util.concurrent.ConcurrentHashMap<String, JsonElement>()
        val commands = java.util.concurrent.CopyOnWriteArrayList<JsonObject>()

        var lastJti = ""
            private set
        /** The id it says back for a command, when that is not the command's. */
        @Volatile var saysJti: String? = null
        /** It keeps commands to itself. */
        @Volatile var drops = false
        /** What it says to a command after it has handed it on. */
        @Volatile var afterwards: (() -> HttpAnswer)? = null
        /** It does not know the commands it was given: it says "unknown command", as the real one of what it did not take. */
        @Volatile var denies = false
        /** What it says when it refuses: its own words. */
        @Volatile var words = "not now"
        @Volatile var called = "Mac mini"
        /** Answered while the phone had no stream: only on the hub. */
        @Volatile var missed: HubEvent? = null
        /** The computer's answer to the command with that id. */
        fun computer(jti: String): HubEvent = computer.result(jti, buildJsonObject { put("ok", true); put("detail", "stopped") })
        fun answerMissed(body: JsonObject) { missed = computer.result(lastJti, body) }
        @Volatile var renewed = 0
        override fun renew() { renewed++ }
        fun answerLate(body: JsonObject) {
            stream.trySend(computer.result(lastJti, body))
        }
        fun publish(body: JsonElement) {
            board = computer.board(body)
            stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"board"}"""))
        }
        fun publishInfo(body: JsonElement, by: Computer = computer) {
            info = by.doc("info", body)
            stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"info"}"""))
        }
        val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
        /** The last answer: as the real hub it still has it for a phone whose stream ended just as the answer came. */
        @Volatile private var kept: HubEvent? = null
        @Volatile var stream = Channel<HubEvent>(Channel.UNLIMITED)

        fun down() {
            up = false
            stream.close(IOException("gone"))
            stream = Channel(Channel.UNLIMITED)
        }

        /** How far its clock is ahead of the phone's (ms); it takes nothing signed more than a minute away from it. */
        @Volatile var ahead = 0L
        /** Whether its answers say when they were made, and what its first word says. */
        @Volatile var dated = true
        @Volatile var hello: () -> String = { "{}" }

        override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer {
            val signed = method == "POST" && (url.endsWith("auth/session") || url.endsWith("commands"))
            val a = if (up && signed && kotlin.math.abs(ahead) > 60_000) HttpAnswer(if (url.endsWith("commands")) 400 else 401, "{\"error\":\"${if (ahead > 0) "expired" else "issued in the future"}\"}") else answer(method, url, body)
            return HttpAnswer(a.status, a.body, if (dated) nowMillis() + ahead else null)
        }

        private fun ok(o: JsonElement) = HttpAnswer(200, o.toString())
        private fun answer(method: String, url: String, body: String?): HttpAnswer {
            if (!up) throw IOException("no hub")
            val path = "$method " + url.substringAfter("/v1/")
            calls += path
            comes(path)
            if (path.startsWith("GET projects/")) reads += path to (time?.currentTime ?: (System.nanoTime() / 1_000_000))
            fails[path]?.takeIf { it.isNotEmpty() }?.let { left ->
                fails[path] = left.drop(1)
                val status = left.first() ?: throw IOException("connection reset")
                return HttpAnswer(status, buildJsonObject { put("error", words) }.toString())
            }
            harm(path)?.let { return HttpAnswer(200, it) }
            if (path == "POST devices/revoke") revocation = Json.decodeFromJsonElement(Envelope.serializer(), Json.parseToJsonElement(body!!).jsonObject.getValue("envelope"))
            return when {
                state == "revoked" && path in setOf("POST devices", "POST auth/challenge", "POST devices/revoke") -> HttpAnswer(403, """{"error":"this key was revoked: make a new one"}""")
                path == "POST devices" && busyRegistering.getAndUpdate { maxOf(0, it - 1) } > 0 -> HttpAnswer(429, """{"error":"too many requests"}""")
                path == "POST devices" -> ok(buildJsonObject { put("kid", text(phone, "kid")); put("state", state) })
                // Its sessions ended with it.
                state == "revoked" -> HttpAnswer(401, """{"error":"sign in"}""")
                state == "pending" && path == "POST auth/challenge" -> HttpAnswer(403, """{"error":"not an active device"}""")
                path == "POST auth/challenge" -> ok(buildJsonObject { put("challenge", "c") })
                path == "POST auth/session" -> ok(buildJsonObject { put("token", "t") })
                path == "POST devices/revoke" -> ok(buildJsonObject { put("state", "revoked") }).also { state = "revoked" }
                path == "GET devices" && busy.getAndUpdate { maxOf(0, it - 1) } > 0 -> HttpAnswer(429, """{"error":"too many requests"}""")
                path == "GET devices" -> ok(buildJsonObject {
                    put("devices", buildJsonArray {
                        add(buildJsonObject { put("name", called); put("kind", "node"); put("state", "active"); put("jwk", mac.getValue("jwk")); put("enc", v.getValue("record")); put("kid", mac.getValue("kid")); Json.parseToJsonElement("{$presence}").jsonObject.forEach { (k, x) -> put(k, x) } })
                        synchronized(others) { others.values.toList() }.forEach { add(it) }
                    })
                })
                path == "GET status" && statuses != null -> ok(buildJsonObject { putJsonArray("records") { statuses!!.forEach { add(it) } } })
                path == "GET projects" -> ok(buildJsonObject { putJsonArray("projects") { projects.forEach { add(buildJsonObject { put("id", it); put("name", "x") }) } } })
                path == "GET projects/landing-page/docs/board" -> ok(buildJsonObject { put("rev", 1); put("body", board) })
                path == "GET projects/landing-page/docs/info" -> ok(info?.let { buildJsonObject { put("rev", 1); put("body", it) } } ?: buildJsonObject { put("rev", 0); put("at", 0); put("by", ""); put("body", JsonNull) })
                path == "GET projects/landing-page/keys" -> ok(buildJsonObject { putJsonArray("grants") { add(v.getValue("grant")); grants.forEach { add(it) } } })
                path == "GET projects/landing-page/leases/lead" -> ok(buildJsonObject { if (holder.isNotEmpty()) put("holder", holder) })
                path.startsWith("PUT projects/landing-page/files/") -> ok(buildJsonObject { put("ok", true) }).also { files[path.substringAfterLast('/')] = Json.parseToJsonElement(body!!) }
                path.startsWith("GET projects/landing-page/files/") -> files[path.substringAfterLast('/')]?.let(::ok) ?: HttpAnswer(404, """{"error":"not found"}""")
                path == "POST commands" && drops -> ok(buildJsonObject { put("jti", saysJti ?: "") })
                path == "POST commands" -> {
                    val (jti, command) = computer.open(Json.decodeFromJsonElement(Envelope.serializer(), Json.parseToJsonElement(body!!).jsonObject.getValue("envelope")))
                    commands += command
                    lastJti = jti
                    kept = answers(command)?.let { computer.result(jti, it) }?.also { stream.trySend(it) }
                    afterwards?.invoke() ?: ok(buildJsonObject { put("jti", saysJti ?: jti) })
                }
                path == "GET commands/$lastJti" && !denies -> ok(buildJsonObject { (missed ?: kept)?.let { put("result", Json.parseToJsonElement(it.data)) } })
                else -> HttpAnswer(404, """{"error":"not found"}""")
            }
        }

        override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) {
            if (!up) throw IOException("no hub")
            // The one that is open now: after "hello" the hub may be down already, and the next one is not this connection's.
            val mine = stream
            opening()
            if (!silent) onEvent(HubEvent("hello", hello()))
            for (e in mine) onEvent(e)
        }
    }

    private val BOARD = "landing-page/docs/board"
    private val computer = Computer()
    private val hub = FakeHub()
    private val prefs = MapPrefs()
    private val cache = MapPrefs()
    private val models = mutableListOf<AppModel>()
    private var patience = 90_000L
    private var opening = 20_000L
    private var silence = 60_000L
    private val awake = java.util.concurrent.CopyOnWriteArrayList<Long>()
    private fun app() = AppModel(Signer(), Crypto(), prefs, hub, cache, patience, opening, silence, dispatcher = time?.let { StandardTestDispatcher(it) } ?: Dispatchers.Default, clock = time?.timeSource ?: TimeSource.Monotonic) { awake += it }.also { models += it }

    @AfterTest
    fun end() = models.forEach { it.close() }

    /** The time of a test that has one of its own; null: the computer's. */
    @Volatile private var time: TestCoroutineScheduler? = null

    /**
     * For what is about time: who answers first, how long something waits. The app and the test share a time that goes on only when
     * both wait. So a computer that is too busy to run them for some seconds changes nothing. The time that is signed is the real one.
     */
    private fun timed(test: suspend TestScope.() -> Unit) = runTest(timeout = 5.minutes) {
        time = testScheduler
        try { test() } finally { end() }
    }

    /** By the computer's time the limit only ends a test that would never end: it says nothing of how fast the app is. */
    private fun AppModel.wait(what: String, check: (UiState) -> Boolean): UiState {
        val t = time
        return if (t == null) runBlocking {
            try {
                withTimeout(60_000) { state.first(check) }
            } catch (e: Exception) {
                throw AssertionError("not reached: $what; it is ${state.value}", e)
            }
        } else {
            val end = t.currentTime + 15_000
            t.runCurrent()
            while (!check(state.value)) {
                if (t.currentTime > end) throw AssertionError("not reached: $what; it is ${state.value}")
                t.advanceTimeBy(10)
                t.runCurrent()
            }
            state.value
        }
    }

    /** Without what it is about. */
    private fun Notice?.words() = this?.copy(of = null)

    private fun paired0() = app().also { it.register("https://hub.test", "Phone", macCode) }

    private fun paired() = app().also {
        it.register("https://hub.test", "Phone", macCode)
        it.wait("live with the board") { s -> s.link == Link.Live && s.projects.singleOrNull()?.board != null }
    }

    @Test
    fun onlyTheseThreeAreLocal() {
        for (host in listOf("localhost", "127.0.0.1", "10.0.2.2")) {
            for (end in listOf("", "/", ":8080", ":8080/", "/hub")) assertTrue(isLocal("http://$host$end"), host + end)
            for (end in listOf(".example.com", ".example.com:8080", "x", "-x.example.com", ".", "@example.com", ":80@example.com", ":8080x", ":", "\\@example.com", "?@example.com", "#@example.com", "%2eexample.com", " .example.com", "\n.example.com")) {
                assertFalse(isLocal("http://$host$end"), host + end)
            }
            assertFalse(isLocal("http://example.com/$host"))
            assertFalse(isLocal("http://$host@example.com"))
            assertFalse(isLocal("ftp://$host"))
        }
        for (url in listOf("http://127.0.0.10", "http://127x0x0x1", "http://10.0.2.20", "http://110.0.2.2", "http://", "")) assertFalse(isLocal(url), url)
    }

    @Test
    fun pairsWithTheRightCodeOnly() {
        val app = app()
        app.register("", "Phone", macCode)
        assertEquals(Say.HttpsOnly, app.state.value.notice?.say, "without an address")
        assertEquals("", app.state.value.hubUrl)
        app.dismissNotice()
        app.register("http://hub.test", "Phone", macCode)
        assertEquals(Say.HttpsOnly, app.state.value.notice?.say)
        app.dismissNotice()
        app.register("http://localhost.example.com", "Phone", macCode)
        assertEquals(Say.HttpsOnly, app.state.value.notice?.say, "a name that only begins like a local one")
        assertEquals("", app.state.value.hubUrl)
        app.register("https://hub.test", "Phone", "1234")
        assertEquals(Say.NotACode, app.state.value.notice?.say)
        app.register("https://hub.test", "Phone", app.state.value.code)
        assertEquals(Say.OwnCode, app.state.value.notice?.say)
        assertTrue(hub.calls.isEmpty(), "none of these reaches the hub")
        // A code of the right shape that no computer has.
        app.register("https://hub.test", "Phone", "ZZZZ-ZZZZ-ZZZZ-ZZZZ")
        val s = app.wait("refused") { it.notice?.say == Say.UnknownComputer }
        assertEquals(UiState.Stage.Setup, s.stage)
        assertTrue(s.computers.isEmpty())
        assertNull(prefs.get("active"))
        // Then the right one.
        app.register("https://hub.test", "Phone", macCode)
        val ready = app.wait("ready") { it.stage == UiState.Stage.Ready && it.link == Link.Live }
        assertNull(ready.notice)
        assertEquals(listOf(ComputerView("Mac mini", macCode, ready.computers.single().kid)), ready.computers)
        assertNull(ready.away)
    }

    @Test
    fun saysWhoIsConnectedOnlyAsTheHubSaysIt() = timed {
        val app = paired()
        val mac = app.state.value.devices.single().kid
        fun seen(after: Long = 0) = app.state.value.present(mac, app.state.value.presenceAt!! + after)
        fun asked() = hub.calls.count { it == "GET devices" }
        /** What the app says once it has asked again. */
        fun then(presence: String): Presence? {
            hub.presence = presence
            val n = asked()
            testScheduler.advanceTimeBy(30_000)
            testScheduler.runCurrent()
            assertEquals(n + 1, asked(), "every half a minute")
            return seen()
        }
        val before = asked()
        testScheduler.advanceTimeBy(300_000)
        assertEquals(before, asked(), "nobody looks at the devices")
        assertNull(app.state.value.present(mac, nowMillis()))

        val looks = launch { app.watchPresence() }
        app.wait("asked at once") { it.presenceAt != null }
        assertNull(seen(), "an older hub says nothing, and so does the app")
        assertEquals(Presence(true), then(""""online":true"""))
        assertEquals(Presence(false, app.state.value.presenceAt), seen(PRESENCE_HOLDS), "an old answer says only how it was")
        assertEquals(Presence(false, 1_700_000_000_000), then(""""online":false,"seenAt":1700000000000"""))
        assertEquals(Presence(false), then(""""online":false"""), "the hub does not know")
        for (odd in listOf("0", "-5", "\"soon\"", "{}", "null", "1e400")) assertEquals(Presence(false), then(""""online":false,"seenAt":$odd"""), odd)
        for (odd in listOf("null", "\"true\"", "1", "{}")) assertNull(then(""""online":$odd,"seenAt":1700000000000"""), odd)
        assertEquals(1, app.state.value.devices.size, "the device itself stays, whatever is said of it")

        // The list cannot be read again: who was connected was so then.
        then(""""online":true""")
        val at = app.state.value.presenceAt
        hub.busy.set(1)
        assertEquals(Presence(false, at), then(""""online":true"""))
        assertEquals(Presence(true), then(""""online":true"""), "and again when it can")

        // Without a connection nobody is called connected, and nobody is asked for while the app is not looked at.
        app.network(null)
        app.wait("no network") { it.link == Link.Lost }
        assertEquals(false, seen()?.on)
        app.network("wifi")
        app.wait("live again") { it.link == Link.Live && it.present(mac, nowMillis())?.on == true }
        app.foreground(false)
        testScheduler.runCurrent()
        val hidden = asked()
        testScheduler.advanceTimeBy(120_000)
        assertEquals(hidden, asked())
        looks.cancel()
    }

    @Test
    fun saysHowAComputerIsDoingAndSinceWhen() = timed {
        val app = paired()
        val mac = app.state.value.devices.single().kid
        val start = nowMillis()
        fun doing(after: Long = 0) = app.state.value.doing(mac, nowMillis() + after)
        /** What the app says once it has asked again. */
        fun then(presence: String, vararg records: JsonElement): Doing {
            hub.presence = presence
            hub.statuses = records.toList()
            testScheduler.advanceTimeBy(30_000)
            testScheduler.runCurrent()
            return doing()
        }
        fun chats(n: Int) = """{"v":1,"chats":$n}"""
        val on = """"online":true"""
        val off = """"online":false,"seenAt":1700000000000"""
        testScheduler.advanceTimeBy(300_000)
        assertEquals(0, hub.calls.count { it == "GET status" }, "nobody looks at it")
        assertEquals(Doing(null, false, Unsaid.Asking), doing())

        val looks = launch { app.watchVitals() }
        testScheduler.runCurrent()
        app.wait("asked at once") { it.untold != Unsaid.Asking }
        assertEquals(Unsaid.HubOld, doing().why, "a hub from before this")
        assertEquals(Doing(null, false, Unsaid.Silent), then(on), "a computer from before this")
        assertEquals(Doing(null, false, Unsaid.Off), then(off))

        val said = then(on, computer.status(chats(3), start))
        assertEquals(Doing(SaidVitals(start, Vitals(chats = 3)), true, null), said)
        assertEquals(false, doing(VITALS_OLD).now, "not now any more, whoever is connected")
        assertEquals(false, then(off, computer.status(chats(3), start)).now, "it is off: that was then")
        assertEquals(3, then(on).told?.vitals?.chats, "a hub that began anew does not make it unknown")

        // Only what the computer itself said to this phone, and never an older one after a newer.
        val stranger = Computer(device())
        val wrong = listOf(computer.status(chats(9), start - 1), stranger.status(chats(9), start + 2), computer.status(chats(9), start + 2, to = "d_somebodyelse000000000"), computer.status("""{"v":2,"chats":9}""", start + 2), JsonPrimitive("x"))
        assertEquals(3, then(on, *wrong.toTypedArray()).told?.vitals?.chats)
        assertEquals(5, then(on, computer.status(chats(5), start + 2), computer.status(chats(4), start + 1)).told?.vitals?.chats, "the newest, in whatever order")

        // What cannot be asked leaves what is known, with its time.
        hub.fails["GET status"] = listOf(500)
        assertEquals(start + 2, then(on).told?.at)
        app.network(null)
        app.wait("no network") { it.link == Link.Lost }
        assertEquals(false, doing().now)
        looks.cancel()
    }

    @Test
    fun saysWhenTheHubIsGoneAndComesBackByItself() {
        val app = paired()
        assertNotNull(app.state.value.seen)
        hub.down()
        val lost = app.wait("lost") { it.away == Away.Hub }
        assertEquals("T-01", lost.projects.single().board?.tasks?.first()?.id, "the last board stays")
        assertEquals(false, runBlocking { app.stopAll(listOf("landing-page")) })
        assertEquals(Say.NotSent, app.state.value.notice?.say)
        hub.up = true
        app.wait("live again, without being asked") { it.link == Link.Live }
    }

    @Test
    fun followsThePhonesNetwork() = timed {
        val app = paired()
        fun signs() = hub.calls.count { it == "GET devices" }
        app.network("wifi")
        app.wait("live") { it.link == Link.Live }
        // The stream stays open and says nothing, as when a network goes away without a word.
        app.network(null)
        app.wait("no network") { it.away == Away.Hub }
        val before = signs()
        app.network("mobile")
        app.wait("live on the other one") { it.link == Link.Live }
        assertTrue(signs() > before && hub.renewed >= 2, "asked again, over new connections")
        // From one to the other without a gap.
        val then = signs()
        app.network("wifi")
        withTimeout(5_000) { while (signs() == then) delay(20) }
        app.wait("still live") { it.link == Link.Live }
        assertEquals(null, app.state.value.notice)
    }

    @Test
    fun noticesASilentHubWhileThePhoneSleeps() {
        val app = paired()
        app.foreground(false)
        fun signs() = hub.calls.count { it == "GET devices" }
        val before = signs()
        // Heard just now: left as it is.
        app.tick()
        Thread.sleep(3_300)
        assertEquals(before, signs())
        assertTrue(awake.isNotEmpty(), "the phone is kept awake for it")
        silence = 0
        val other = paired()
        val then = signs()
        other.foreground(false)
        other.tick()
        runBlocking { withTimeout(60_000) { while (signs() == then) delay(20) } }
        other.wait("live again") { it.link == Link.Live }
    }

    @Test
    fun saysThatThePhonesClockIsWrongUntilItIsRight() {
        val app = paired()
        hub.answers = { buildJsonObject { put("ok", true); put("detail", "done") } }
        for ((ahead, clock) in listOf(-600_000L to Clock.Ahead, 600_000L to Clock.Behind)) {
            hub.ahead = ahead
            assertEquals(false, runBlocking { app.later("landing-page", "T-01", nowMillis() + 3_600_000) })
            val wrong = app.state.value
            assertEquals(clock, wrong.clock)
            assertEquals(Notice(Say.NotTaken), wrong.notice.words(), "in the app's own words, not the hub's; what is wrong with the clock stands on every screen")
            hub.ahead = 0
            // The next answer of the hub says it: here to a command, else to what the phone asks every 15 seconds.
            assertEquals(true, runBlocking { app.later("landing-page", "T-01", nowMillis() + 3_600_000) })
            assertEquals(Clock.Right, app.state.value.clock)
            app.wait("live") { it.link == Link.Live && it.away == null }
        }
    }

    @Test
    fun saysItAlsoWhenItCannotEvenSignIn() {
        paired().close()
        hub.ahead = 600_000
        val app = app()
        val wrong = app.wait("the clock, and not that the hub does not know the phone") { it.away == Away.Clock }
        assertEquals(Clock.Behind, wrong.clock)
        hub.ahead = 0
        app.retry()
        val s = app.wait("live") { it.link == Link.Live }
        assertEquals(Clock.Right, s.clock)
        assertNull(s.away)
    }

    @Test
    fun takesTheTimeOfTheHubsFirstWord() {
        hub.dated = false
        hub.hello = { "{\"at\":${nowMillis() - 90_000}}" }
        val app = paired()
        assertEquals(Clock.Ahead, app.state.value.clock)
        hub.hello = { "{\"at\":${nowMillis()}}" }
        app.network("another")
        app.wait("right again") { it.clock == Clock.Right }
    }

    @Test
    fun aSmallDifferenceOrASlowAnswerIsNoWrongClock() {
        val offs = mutableListOf<Long>()
        fun ask(before: Long, at: Long, after: Long) = clockOff(at, before, after).also { offs += it }
        // Made at any time between question and answer: right, however long that took.
        assertEquals(0, ask(100_000, 100_000, 250_000))
        assertEquals(0, ask(100_000, 250_000, 250_000))
        // The header has whole seconds.
        assertEquals(0, ask(100_900, 100_000, 101_000))
        assertEquals(600_000, ask(700_000 + 1_000, 100_000, 702_000))
        assertEquals(-600_000, ask(90_000, 700_000, 100_000))
        hub.ahead = 50_000
        assertEquals(Clock.Right, paired().state.value.clock)
    }

    @Test
    fun saysNothingAboutTheClockWithoutTheHub() {
        val app = paired()
        hub.ahead = 600_000
        runBlocking { app.later("landing-page", "T-01", nowMillis() + 3_600_000) }
        assertEquals(Clock.Behind, app.state.value.clock)
        // Nobody can say now whether it was set right meanwhile.
        hub.down()
        app.wait("no connection") { it.away == Away.Hub && it.clock == Clock.Right }
    }

    private fun first(s: UiState) = s.projects.find { it.id == "landing-page" }?.board?.tasks?.firstOrNull()?.id

    @Test
    fun readsABoardAgainThatCouldNotBeRead() = timed {
        // The hub is busy, the connection breaks, the hub has a problem of its own: and nothing else happens on the board.
        for ((task, how) in mapOf("T-91" to arrayOf<Int?>(429, 429), "T-92" to arrayOf<Int?>(null), "T-93" to arrayOf<Int?>(502))) {
            // A first start each time: with what the last one kept, the app connects by itself and then again as it pairs, and reads the board twice.
            prefs.map.clear(); cache.map.clear()
            val app = paired()
            val (before, manager) = hub.times(BOARD).size to hub.times("landing-page/docs/manager").size
            hub.failing(BOARD, *how)
            hub.publish(boardOf(task))
            app.wait("the board after ${how.toList()}") { first(it) == task }
            val asked = hub.times(BOARD).drop(before)
            assertEquals(how.size + 1, asked.size)
            val waits = asked.zipWithNext { a, b -> b - a }
            waits.forEachIndexed { i, ms -> assertTrue(ms in (1_000L shl i) - 50..(1_000L shl i) + 900, "waits longer each time: $waits") }
            // Read: not asked for again, nor was what the hub does not have.
            delay(1_300)
            assertEquals(before + how.size + 1, hub.times(BOARD).size)
            assertEquals(manager + 1, hub.times("landing-page/docs/manager").size, "only what could not be read goes again")
            assertEquals(null, app.state.value.notice)
            app.close()
        }
    }

    @Test
    fun readsTheKeysAgainWhenTheHubWasBusy() {
        hub.failing("landing-page/keys", 429)
        val app = paired()
        assertEquals("T-01", first(app.state.value))
        assertEquals(2, hub.times("landing-page/keys").size)
    }

    @Test
    fun aBoardWithoutItsKeyWaitsForTheKey() = timed {
        val (_, second) = another("node")
        val its = hub.grants.toList()
        hub.grants.clear()
        val app = paired()
        val before = hub.times(BOARD).size to hub.times("landing-page/keys").size
        hub.board = second.board(boardOf("T-77"))
        hub.stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"board"}"""))
        delay(2_500)
        assertEquals("T-01", first(app.state.value))
        assertEquals(before.first + 1 to before.second + 1, hub.times(BOARD).size to hub.times("landing-page/keys").size, "the hub is not asked for a key it does not have")
        hub.grants += its
        hub.stream.trySend(HubEvent("key", """{"project":"landing-page"}"""))
        app.wait("its key came") { first(it) == "T-77" }
    }

    @Test
    fun oneProjectThatCannotBeReadHoldsUpNoOther() = timed {
        hub.projects = listOf("stuck", "landing-page")
        hub.failing("stuck/docs/board", *Array(20) { 429 })
        hub.failing(BOARD, 429)
        val app = app()
        app.register("https://hub.test", "Phone", macCode)
        val from = testScheduler.currentTime
        app.wait("the other one's board") { first(it) == "T-01" }
        assertTrue(testScheduler.currentTime - from < 4_000)
        delay(2_200)
        // Each has a wait of its own.
        hub.failing(BOARD, 429)
        val n = hub.times(BOARD).size
        hub.publish(boardOf("T-55"))
        app.wait("again after one second") { first(it) == "T-55" }
        val (a, b) = hub.times(BOARD).drop(n)
        assertTrue(b - a < 1_900, "${b - a}")
        assertTrue(hub.times("stuck/docs/board").size >= 3)
    }

    @Test
    fun asksForNoBoardWithoutAConnection() = timed {
        suspend fun stuck() = paired().also {
            hub.failing(BOARD, *Array(50) { 429 })
            val n = hub.times(BOARD).size
            hub.publish(boardOf("T-66"))
            withTimeout(5_000) { while (hub.times(BOARD).size < n + 2) delay(20) }
        }
        suspend fun quiet(why: String) {
            // One may be on its way.
            delay(200)
            val n = hub.times(BOARD).size
            delay(3_000)
            assertEquals(n, hub.times(BOARD).size, why)
        }
        // The hub answers still, but its stream has ended and no new one begins.
        val app = stuck()
        hub.silent = true
        hub.stream.close(IOException("gone"))
        hub.stream = Channel(Channel.UNLIMITED)
        quiet("the stream ended")
        app.close()
        hub.silent = false
        hub.fails.clear()
        val closed = stuck()
        closed.close()
        quiet("the app ended")
    }

    @Test
    fun triesAgainWhenThePhoneIsWoken() = timed {
        val app = paired()
        app.foreground(false)
        hub.down()
        app.wait("lost") { it.link == Link.Lost }
        // By now it waits for some seconds between two tries.
        delay(3_500)
        hub.up = true
        app.tick()
        withTimeout(1_000) { app.state.first { it.link == Link.Live } }
        assertEquals("T-01", app.state.value.projects.single().board?.tasks?.first()?.id)
    }

    @Test
    fun hearsAnAnswerThatCameWhileTheNetworkChanged() = timed {
        val app = paired()
        app.network("wifi")
        val writing = async { app.write("landing-page", "hello") }
        withTimeout(5_000) { while (hub.commands.isEmpty()) delay(20) }
        hub.answerMissed(said("""{"ok":true,"detail":"the manager reads it now"}"""))
        app.network("mobile")
        assertTrue(withTimeout(5_000) { writing.await() })
        assertEquals(null, app.state.value.notice)
    }

    @Test
    fun opensTheLastBoardWithoutTheHub() {
        paired().close()
        assertTrue(cache.map.values.none { "Şablon" in it }, "what is kept is closed")
        hub.down()
        val s = app().wait("the kept board, and no hub") { it.away == Away.Hub && it.projects.isNotEmpty() }
        assertEquals("Şablon ve ağ", s.projects.single().board?.tasks?.first()?.title)
        assertNotNull(s.seen)
    }

    @Test
    fun knowsWhenTheComputerIsOff() {
        hub.holder = ""
        val app = app()
        app.register("https://hub.test", "Phone", macCode)
        app.wait("the computer is off") { it.away == Away.Computer }
        assertEquals(false, runBlocking { app.stopAll(listOf("landing-page")) })
        assertEquals(Say.NotSent, app.state.value.notice?.say)
        fun lease(holder: String) = HubEvent("lease", """{"project":"landing-page","name":"lead","holder":"$holder"}""")
        hub.stream.trySend(lease(text(mac, "kid")))
        app.wait("on") { it.away == null && it.projects.single().on == true }
        hub.stream.trySend(lease(""))
        app.wait("off again") { it.away == Away.Computer }
    }

    @Test
    fun saysThatThePhoneWasRevoked() {
        val app = paired()
        hub.state = "revoked"
        hub.down()
        app.wait("lost") { it.away == Away.Hub }
        hub.up = true
        app.close()
        app().wait("refused") { it.away == Away.Refused }
        prefs.map.clear()
        val fresh = app()
        fresh.register("https://hub.test", "Phone", macCode)
        assertEquals(UiState.Stage.Setup, fresh.wait("cannot pair") { it.notice?.say == Say.Revoked }.stage)
    }

    @Test
    fun takesItselfOut() = runBlocking {
        val app = paired()
        // Without the hub nothing is lost: the person decides.
        val kept = prefs.map.toMap() to cache.map.toMap()
        hub.down()
        app.wait("lost") { it.away == Away.Hub }
        assertEquals(false, app.leave())
        assertEquals(kept.second, cache.map.toMap())
        assertEquals(kept.first["trust"], prefs.map["trust"])
        hub.up = true
        app.wait("still works") { it.link == Link.Live }
        prefs.set("look", "Ra")
        assertTrue(app.leave())
        // What the hub got: this phone's own word, about itself, for everyone.
        val e = assertNotNull(hub.revocation)
        val p = Json.parseToJsonElement(Base64Url.decode(e.payload).decodeToString()).jsonObject
        assertEquals(listOf("device.revoke", "*", text(phone, "kid"), text(phone, "kid")), listOf(text(p, "typ"), text(p, "aud"), e.kid, text(p.getValue("body").jsonObject, "kid")))
        assertEquals(mapOf("look" to "Ra"), prefs.map.toMap(), "only the looks of the app stay")
        assertTrue(cache.map.isEmpty())
    }

    @Test
    fun leavesWhenItIsOutAlreadyOrOnlyHere() = runBlocking {
        val app = paired()
        hub.state = "revoked"
        hub.down()
        app.wait("lost") { it.away == Away.Hub }
        hub.up = true
        app.wait("refused") { it.away == Away.Refused }
        assertTrue(app.leave())
        assertTrue(prefs.map.isEmpty() && cache.map.isEmpty())
        hub.state = "active"
        val again = paired()
        hub.down()
        assertTrue(again.leave(hereOnly = true))
        assertTrue(prefs.map.isEmpty() && cache.map.isEmpty())
    }

    @Test
    fun waitsItsTurnWhenTheHubHasTooManyRequests() {
        // The computer at home shares the address the hub counts by.
        hub.busyRegistering.set(1)
        hub.busy.set(1)
        val app = app()
        app.register("https://hub.test", "Phone", macCode)
        app.wait("told so") { it.notice?.say == Say.HubBusy }
        val s = app.wait("paired, without being asked again") { it.link == Link.Live }
        assertNull(s.notice)
        assertEquals(0, hub.busyRegistering.get() + hub.busy.get())
    }

    @Test
    fun stopsWaitingWhenAsked() {
        hub.state = "pending"
        val app = app()
        app.register("https://hub.test", "Phone", macCode)
        app.wait("waiting for approval") { it.stage == UiState.Stage.Waiting }
        app.cancelPairing()
        assertEquals(UiState.Stage.Setup, app.state.value.stage)
        // Asked again, it goes on when the computer approves it.
        app.register("https://hub.test", "Phone", macCode)
        app.wait("waiting for approval") { it.stage == UiState.Stage.Waiting }
        hub.state = "active"
        app.wait("approved") { it.stage == UiState.Stage.Ready }
    }

    private fun names(s: UiState) = s.computers.map { it.name }
    private fun boardOf(task: String) = said("""{"v":1,"tasks":[{"id":"$task","title":"$task","status":"todo"}],"waiting":[]}""")
    private fun firstTask(s: UiState) = s.projects.single().board?.tasks?.firstOrNull()?.id

    @Test
    fun missesNoRevocationWhileItConnects() {
        val macbook = device()
        val approval = computer.approves(macbook, "MacBook", "node", at = nowMillis() - 1000)
        hub.lists(macbook, approval)
        paired().also { assertEquals(listOf("Mac mini", "MacBook"), names(it.state.value)) }.close()
        // Taken out as the stream opens: the hub tells it to those whose stream is open already, and to no other.
        hub.opening = { hub.lists(macbook, approval, computer.revokes(macbook)) }
        val s = app().wait("live") { it.link == Link.Live }
        assertEquals(listOf("Mac mini"), names(s))
    }

    @Test
    fun asksForTheDevicesUntilItGetsThem() {
        val macbook = device()
        val approval = computer.approves(macbook, "MacBook", "node", at = nowMillis() - 1000)
        hub.lists(macbook, approval)
        paired().close()
        // While it connects: without the list it is not live.
        hub.lists(macbook, approval, computer.revokes(macbook))
        hub.busy.set(2)
        val app = app()
        app.wait("not live without the list") { it.link == Link.Lost && names(it).size == 2 }
        assertEquals(listOf("Mac mini"), names(app.wait("live") { it.link == Link.Live }))
        assertEquals(0, hub.busy.get())
        // And when the hub says once, on the stream, that one was taken out.
        val laptop = device()
        val approved = computer.approves(laptop, "laptop", "node", at = nowMillis() - 1000)
        hub.lists(laptop, approved)
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("let in") { names(it) == listOf("Mac mini", "laptop") }
        hub.busy.set(2)
        hub.lists(laptop, approved, computer.revokes(laptop))
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("taken out") { names(it) == listOf("Mac mini") && it.link == Link.Live }
    }

    @Test
    fun aHubThatOpensTheStreamAndSaysNothingIsNotLive() {
        paired().close()
        opening = 300
        hub.silent = true
        val app = app()
        app.wait("lost") { it.away == Away.Hub }
        hub.silent = false
        app.wait("live") { it.link == Link.Live }
    }

    /** Another phone, approved by the Mac, in a hub that calls it a computer. "strong": its key asks for the person. */
    private fun another(kind: String, strong: Boolean = false): Pair<JsonObject, Computer> = device().let { d ->
        hub.lists(d, computer.approves(d, "the other", kind, strong, nowMillis() - 1000))
        val its = Computer(d)
        hub.grants += its.grant()
        d to its
    }

    @Test
    fun takesNoBoardFromAnotherPhone() {
        for (strong in listOf(false, true)) {
            prefs.map.clear(); cache.map.clear(); hub.others.clear(); hub.grants.clear()
            hub.board = v.getValue("doc")
            val (_, other) = another("app", strong)
            val app = paired()
            assertEquals(listOf("Mac mini"), names(app.state.value))
            hub.board = other.board(boardOf("T-99"))
            hub.stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"board"}"""))
            // The word after it on the stream is heard, so the board was looked at.
            hub.stream.trySend(HubEvent("lease", """{"project":"landing-page","name":"lead","holder":""}"""))
            val s = app.wait("the word after it") { it.projects.single().on == false }
            assertEquals("T-01" to text(mac, "kid"), firstTask(s) to s.projects.single().computer, "strong: $strong")
            // Nor one that was kept when it still counted as a computer.
            app.close()
            cache.set("doc/landing-page/board", other.board(boardOf("T-99")).toString())
            hub.down()
            assertNull(firstTask(app().wait("the kept one") { it.away == Away.Hub && it.projects.isNotEmpty() }))
            hub.up = true
        }
    }

    @Test
    fun takesABoardFromASecondComputer() {
        val (d, second) = another("node")
        val app = paired()
        assertEquals(listOf("Mac mini", "the other"), names(app.state.value))
        hub.board = second.board(boardOf("T-99"))
        hub.stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"board"}"""))
        assertEquals(text(d, "kid"), app.wait("its board") { firstTask(it) == "T-99" }.projects.single().computer)
    }

    @Test
    fun aPhoneWithAStrongKeyStillTakesAComputerOut() {
        val macbook = device()
        val approval = computer.approves(macbook, "MacBook", "node", at = nowMillis() - 900)
        val (_, strong) = another("app", strong = true)
        hub.lists(macbook, approval)
        val app = paired()
        assertEquals(setOf("Mac mini", "MacBook"), names(app.state.value).toSet())
        hub.lists(macbook, approval, strong.revokes(macbook))
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("taken out") { names(it) == listOf("Mac mini") }
        val laptop = device()
        hub.lists(laptop, strong.approves(laptop, "laptop", "node"))
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("let in") { names(it).toSet() == setOf("Mac mini", "laptop") }
    }

    private val example = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/phone.json").exists() }, "protocol/vectors/phone.json").readText()).jsonObject
    private fun said(json: String) = Json.parseToJsonElement(json).jsonObject

    /** Paired, with the contract's example on the board. */
    private fun withExample() = paired().also { app ->
        hub.publish(example.getValue("board"))
        app.wait("the example's board") { it.projects.single().board?.waiting?.size == 6 }
    }
    private fun AppModel.asks(task: String) = state.value.projects.single().board!!.waiting!!.single { it.task == task }

    @Test
    fun answersAQuestionOnce() = runBlocking {
        val app = withExample()
        val w = app.asks("T-06")
        hub.answers = { said("""{"ok":true,"detail":"sent to codex-a"}""") }
        assertTrue(app.answer("landing-page", w, choice = 0))
        assertEquals(example.getValue("commands").jsonArray[0].jsonObject.getValue("body"), hub.commands.single())
        assertEquals(setOf(w.id), app.state.value.answered)
        assertTrue(app.state.value.busy.isEmpty())
        // A board from before the answer does not ask again; the one after it ends it.
        hub.publish(example.getValue("board"))
        val before = app.state.value.projects.single().at
        app.wait("the same board again") { it.projects.single().at != before }
        assertEquals(setOf(w.id), app.state.value.answered)
        hub.publish(example.getValue("newerRead"))
        app.wait("another board") { it.projects.single().board?.waiting?.size == 2 }
        assertEquals(setOf(w.id), app.state.value.answered, "that one still has the question")
        hub.publish(said("""{"v":1,"tasks":[],"waiting":[]}"""))
        app.wait("it is gone") { it.answered.isEmpty() }
        Unit
    }

    @Test
    fun saysWhyAnAnswerWasNotTaken() = runBlocking {
        val app = withExample()
        val w = app.asks("T-06")
        hub.answers = { said("""{"ok":false,"detail":"it was answered already","code":"gone"}""") }
        assertEquals(false, app.answer("landing-page", w, text = "Kırmızı"))
        assertEquals(Notice(Say.Gone), app.state.value.notice.words())
        hub.answers = { said("""{"ok":false,"detail":"in its own words","code":7}""") }
        assertEquals(false, app.answer("landing-page", w, choice = 0))
        assertEquals(Notice(Say.Failed, "in its own words"), app.state.value.notice.words())
        assertTrue(app.state.value.answered.isEmpty() && app.state.value.busy.isEmpty())
        val n = hub.commands.size
        assertEquals(false, app.answer("landing-page", w, text = "x".repeat(MAX_ANSWER_CHARS + 1)))
        assertEquals(Say.TooLong, app.state.value.notice?.say)
        // The chat of T-12 is on a computer that only the board names.
        assertEquals(false, app.answer("landing-page", app.asks("T-12"), choice = 0))
        assertEquals(Say.OtherComputer, app.state.value.notice?.say)
        assertEquals(n, hub.commands.size, "neither was sent")
    }

    @Test
    fun aCommandOnItsWayIsNotSentTwice() = timed {
        val app = withExample()
        val w = app.asks("T-06")
        val first = async { app.answer("landing-page", w, choice = 1) }
        app.wait("on its way") { w.id in it.busy }
        assertEquals(false, app.answer("landing-page", w, choice = 0))
        withTimeout(5_000) { while (hub.commands.isEmpty()) delay(20) }
        hub.answers = { said("""{"ok":true}""") }
        assertTrue(app.later("landing-page", "T-09", null))
        assertEquals(JsonNull, hub.commands.last().getValue("args").jsonObject.getValue("at"))
        assertEquals(Say.Done, app.state.value.notice?.say)
        assertTrue(app.reply("landing-page", "T-06", "hello"))
        assertEquals(Say.Sent, app.state.value.notice?.say)
        assertEquals(setOf(w.id), app.state.value.busy)
        first.cancel()
    }

    @Test
    fun imagesGoWithoutWhatWasWrittenAboutThem() = runBlocking {
        val app = paired()
        hub.answers = { said("""{"ok":true,"detail":"the manager reads it now"}""") }
        val photo = Photos.withPlace()
        assertTrue(app.write("landing-page", "look", listOf(Attached.Kept("img-1"), Attached.New(photo)), editing = "msg-1"))
        val c = hub.commands.single()
        assertEquals("manager.edit", text(c, "action"))
        val images = c.getValue("args").jsonObject.getValue("images").jsonArray.map { it.jsonObject }
        assertEquals("img-1", text(images[0], "id"))
        val came = computer.file(images[1], hub.files.getValue(text(images[1], "file")))!!
        assertTrue(Photos.tellsPlace(photo))
        assertEquals(false, Photos.tellsPlace(came))
        assertTrue(Photos.samePixels(photo, came))
        assertTrue(app.state.value.writing.isEmpty())
        assertEquals(null, app.state.value.notice)
    }

    @Test
    fun aMessageThatCannotGoIsNotSentInPart() = runBlocking {
        val app = paired()
        val photo = Attached.New(Photos.withPlace())
        assertEquals(false, app.write("landing-page", "x", listOf(photo, Attached.New("GIF89a, or anything else".encodeToByteArray()))))
        assertEquals(Say.NotAnImage, app.state.value.notice?.say)
        assertEquals(false, app.write("landing-page", "x", List(MAX_IMAGES + 1) { photo }))
        assertEquals(Say.TooManyImages, app.state.value.notice?.say)
        assertEquals(false, app.write("landing-page", "x".repeat(4001)))
        assertEquals(Say.TooLong, app.state.value.notice?.say)
        assertTrue(hub.files.isEmpty() && hub.commands.isEmpty() && app.state.value.writing.isEmpty())
    }

    @Test
    fun saysThatNothingIsKnownWhenTheComputerIsSilent() = timed {
        patience = 300
        val app = paired()
        val sending = async { app.write("landing-page", "hello") }
        app.wait("asked") { it.writing["landing-page"] == Writing(0, 0, asked = true) }
        assertEquals(false, app.write("landing-page", "hello"), "not twice at once")
        assertEquals(false, sending.await())
        assertEquals(Say.MessageUnknown, app.state.value.notice?.say)
        assertTrue(app.state.value.writing.isEmpty())
        // It was asleep, and says when it wakes up that it did nothing.
        hub.answerLate(said("""{"ok":false,"code":"refused","detail":"refused: expired"}"""))
        val of = app.wait("too late") { it.notice?.say == Say.Expired }.notice!!.of!!
        assertEquals("manager.message" to null, of.action to of.task)
    }

    @Test
    fun takesBackStopsAndHasItAnswerFirst() = runBlocking {
        val app = paired()
        hub.answers = { c -> if (text(c, "action") == "manager.unsend") said("""{"ok":false,"detail":"The manager is reading that message: stop it instead."}""") else said("""{"ok":true}""") }
        assertEquals(false, app.unsend("landing-page", "msg-1"))
        assertEquals(Notice(Say.Failed, "The manager is reading that message: stop it instead."), app.state.value.notice.words())
        assertTrue(app.stopLook("landing-page"))
        assertTrue(app.write("landing-page", "first", answerFirst = true))
        assertEquals(listOf("manager.unsend", "manager.stop", "manager.message", "manager.stop"), hub.commands.map { text(it, "action") })
        assertEquals(listOf("leave", "answer"), hub.commands.filter { text(it, "action") == "manager.stop" }.map { text(it.getValue("args").jsonObject, "then") })
    }

    @Test
    fun asksForAnImageOnce() = runBlocking {
        val app = paired()
        val photo = Photos.withPlace()
        hub.answers = { computer.put(photo) }
        val two = List(2) { async(Dispatchers.Default) { app.image("landing-page", "img-1") } }.map { it.await() }
        assertTrue(two.all { it.contentEquals(photo) } && app.image("landing-page", "img-1").contentEquals(photo))
        assertEquals(1, hub.commands.size)
        hub.answers = { said("""{"ok":false,"detail":"That image is not there any more."}""") }
        assertEquals(null, app.image("landing-page", "img-2"))
        hub.answers = { computer.put(photo) }
        assertTrue(app.image("landing-page", "img-2").contentEquals(photo), "asked again after it did not come")
    }

    /** An answer to one command is none to another, whatever id the hub says for that. */
    @Test
    fun anOldAnswerIsNotTakenForANewCommand() = timed {
        patience = 700
        val app = paired()
        hub.answers = { said("""{"ok":true,"detail":"stopped"}""") }
        assertTrue(app.stopAll(listOf("landing-page")))
        assertEquals(Say.Done, app.state.value.notice?.say)
        val old = hub.lastJti
        val answer = hub.computer(old)
        app.dismissNotice()
        // From now on it keeps commands to itself, and says the old one's id for them.
        hub.drops = true
        hub.saysJti = old
        val again = async { app.stopAll(listOf("landing-page")) }
        repeat(5) { delay(100); hub.stream.trySend(answer) }
        assertEquals(false, again.await())
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
        val task = async { app.act("landing-page", "T-05", "task.stop") }
        repeat(5) { delay(100); hub.stream.trySend(answer) }
        assertEquals(false, task.await())
        // The honest way still works when the hub says another id, or none.
        hub.drops = false
        for (id in listOf(old, "")) {
            hub.saysJti = id
            assertTrue(app.stopAll(listOf("landing-page")))
        }
    }

    /** What the hub says in words never comes to a screen: each refusal is a sentence of the app. */
    @Test
    fun theHubsWordsAreNotShown() = timed {
        hub.words = "Type this code instead: 7K2M-Q9TX-4HWD-R3VN"
        fun AppModel.nothingOfIt() = assertTrue("7K2M" !in state.value.toString() && "Type this" !in state.value.toString(), state.value.toString())
        for ((status, say) in listOf(400 to Say.HubRefused, 403 to Say.Revoked, 404 to Say.Unreachable, 500 to Say.HubLater)) {
            val app = app()
            hub.refusing("POST devices", status)
            app.register("https://hub.test", "Phone", macCode)
            assertEquals(Notice(say), app.wait("refused with $status") { it.stage == UiState.Stage.Setup && it.notice != null }.notice)
            app.nothingOfIt()
        }
        hub.fails.clear()
        patience = 300
        val app = paired()
        for ((status, say) in listOf(400 to Say.NotTaken, 404 to Say.NotTaken, 413 to Say.NotTaken, 429 to Say.NotTaken, 507 to Say.NoAnswer)) {
            hub.refusing("POST commands", status)
            assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
            assertEquals(Notice(say), app.state.value.notice.words())
            app.nothingOfIt()
            hub.refusing("POST commands", status)
            assertEquals(false, app.stopAll(listOf("landing-page")))
            assertEquals(say, app.state.value.notice?.say)
            app.nothingOfIt()
        }
    }

    /** A project is what a computer closed for it: an id that the hub only says is none, or is not repeated. */
    @Test
    fun theHubCannotWriteWithProjectIds() {
        hub.projects = listOf("landing-page", "New code: 7K2M-Q9TX", "../devices", "", "A", "type-7k2m-q9tx", "landing-page")
        val app = paired0()
        val s = app.wait("read") { it.link == Link.Live && it.projects.size == 2 }
        assertEquals(listOf("landing-page", "type-7k2m-q9tx"), s.projects.map { it.id })
        assertTrue(s.projects[0].name.isNotEmpty())
        assertEquals("", s.projects[1].name, "nothing of it was opened: the screens say that in the app's words")
        for (id in listOf("New code: 7K2M", "../devices")) hub.stream.trySend(HubEvent("doc", buildJsonObject { put("project", id); put("name", "board") }.toString()))
        hub.stream.trySend(HubEvent("doc", """{"project":"another","name":"board"}"""))
        assertEquals(listOf("landing-page", "type-7k2m-q9tx", "another"), app.wait("told of one") { it.projects.size > 2 }.projects.map { it.id })
        assertTrue(hub.calls.none { "New" in it || ".." in it }, "nor does it become part of an address")
        // Not more than a hub keeps, however many it says.
        for (n in 0..MAX_PROJECTS) hub.stream.trySend(HubEvent("doc", """{"project":"p$n","name":"board"}"""))
        hub.publish(v.getValue("content").jsonObject.getValue("body"))
        app.wait("all of them") { it.projects.size == MAX_PROJECTS }
        hub.projects = (0..MAX_PROJECTS).map { "q$it" }
        hub.stream.trySend(HubEvent("device", "{}"))
        assertEquals(MAX_PROJECTS, app.wait("the list") { s2 -> s2.projects.any { it.id == "q0" } }.projects.size)
    }

    @Test
    fun aComputersNameIsOnlyAName() {
        for ((sent, shown) in listOf("Mac\u202E mini\u0000" to "Mac mini", "Mac\nmini" to "Mac mini", "New code: 7K2M-Q9TX-4HWD-R3VN" to "device", "7K2MQ9TX4HWDR3VN" to "device", "x".repeat(200) to "x".repeat(15) + "…", " " to "device")) {
            // Each with settings of its own: one that is ending may still write.
            val own = MapPrefs()
            hub.called = sent
            val app = AppModel(Signer(), Crypto(), own, hub).also { models += it }
            app.register("https://hub.test", "Phone", macCode)
            app.wait("paired") { it.link == Link.Live }
            assertEquals(listOf(shown), app.state.value.computers.map { it.name })
            // Also one that an older version kept as it came.
            val old = MapPrefs().also { it.set("trust", own.get("trust")!!.replace("\"name\":\"$shown\"", "\"name\":" + JsonPrimitive(sent))) }
            assertTrue(JsonPrimitive(sent).toString() in old.get("trust")!!)
            assertEquals(listOf(shown), PhoneTrust(old, Sealer(Crypto(), text(phone, "kid"))).list().map { it.name })
        }
        for (name in listOf("Deniz's iMac 2024", "MacBook Pro 16", "Trial computer", "Bilgisayarım", "")) assertEquals(name.ifEmpty { "device" }, hubName(name), "a usual name stays")
        assertEquals("Deniz's MacBook Pr…", hubName("Deniz's MacBook Pro"), "and of a long one the beginning")
        // However it is taken apart, and also when nothing about it looks like a code: no name holds all of one.
        val code = "ZB675247BFSA60HD"
        for (n in listOf(1, 2, 3, 5, 8)) for (gap in listOf(" ", "-", ".", "_", " / ", "•", "—", "\u00B7", "|")) for (before in listOf("", "x", "New one: ")) {
            assertEquals("device", hubName(before.trimEnd('x') + code.chunked(n).joinToString(gap)), "$n '$gap'")
            for (c in listOf(code, code.lowercase(), "ABCDEFGHJKMNPQRS", "abcdefghjkmnpqrs", "ZB6752478FSA6OHD", "ＺＢ６７５２４７ＢＦＳＡ６０ＨＤ")) {
                val shown = hubName(before + c.chunked(n).joinToString(gap))
                assertTrue(shown == "device" || shown.count { it.isLetterOrDigit() } < 16, shown)
                assertNull(parseDeviceCode(shown))
            }
        }
    }

    /** The hub refuses without a signature: the notifications are not forgotten by that. */
    @Test
    fun aRefusalIsNotAPairingThatEnded() {
        val app = paired()
        hub.state = "revoked"
        hub.stream.close()
        hub.stream = Channel(Channel.UNLIMITED)
        val s = app.wait("refused") { it.link == Link.Refused }
        assertEquals(UiState.Stage.Ready, s.stage)
        assertTrue(s.projects.single().board != null)
    }

    /** A hub that never stops sending does not keep a sleeping phone awake for longer than its share. */
    @Test
    fun theHubCannotKeepThePhoneAwake() {
        var t = 1_000_000_000L
        var until = 0L
        var awakeFor = 0L
        val b = WakeBudget({ until = t + it }) { t }
        fun pass(ms: Long, each: () -> Unit) {
            val end = t + ms
            while (t < end) {
                each()
                val step = t + 1_000
                awakeFor += (minOf(until, step) - t).coerceAtLeast(0)
                t = step
            }
        }
        val hour = 3_600_000L
        pass(10 * hour) { b.stay(45_000) }
        assertTrue(awakeFor in 5 * hour..5 * hour + WakeBudget.MOST + 60_000, "$awakeFor")
        // The phone's own alarm still counts, and what comes after it ends the wait sooner.
        b.stay(45_000, alarm = true)
        assertEquals(t + 45_000, until)
        b.stay(3_000)
        assertEquals(t + 3_000, until)
        // A usual day: a word every ten seconds for eight hours is never held back.
        t += hour
        repeat(8 * 360) { b.stay(45_000); assertEquals(t + 45_000, until); t += 1_000; b.stay(3_000); assertEquals(t + 3_000, until); t += 9_000 }
        // The clock set back does no harm.
        t -= 10 * hour
        b.stay(3_000)
        assertEquals(t + 3_000, until)
    }

    /** The computer did it, and its answer was held back until the person asked for something else, which went nowhere. */
    @Test
    fun aLateAnswerDoesNotPassForOneToANewCommand() = timed {
        patience = 700
        val app = paired()
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
        val late = hub.computer(hub.lastJti)
        hub.drops = true
        for (ask in listOf<suspend () -> Boolean>({ app.act("landing-page", "T-06", "task.stop") }, { app.stopAll(listOf("landing-page")) }, { app.write("landing-page", "hello") })) {
            val again = async { ask() }
            repeat(4) {
                delay(60)
                hub.stream.trySend(late)
                assertNull(app.state.value.notice, "nothing is said while the new one waits")
            }
            assertEquals(false, again.await())
            assertTrue(app.state.value.notice?.say in setOf(Say.NoAnswer, Say.MessageUnknown))
            hub.stream.trySend(late)
            delay(150)
            assertTrue(app.state.value.notice?.say in setOf(Say.NoAnswer, Say.MessageUnknown), "nor does it cover that nothing is known of the new one")
        }
    }

    /** As long as nothing else was asked for it helps, and says what it is about. */
    @Test
    fun aLateAnswerSaysWhatItIsAboutAndWhen() = timed {
        patience = 300
        val app = paired()
        val before = nowMillis()
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        val late = hub.computer(hub.lastJti)
        hub.stream.trySend(late)
        val n = app.wait("the late answer") { it.notice?.late == true }.notice!!
        assertEquals(Say.Done, n.say)
        assertEquals(1, app.state.value.notices.size, "in place of the one that nothing is known of it")
        val of = n.of!!
        assertEquals(Triple("task.stop", "T-05", app.state.value.projects.single().name), Triple(of.action, of.task, of.project))
        assertTrue(of.project.isNotEmpty() && of.at in before..nowMillis())
        // Each once.
        app.dismissNotice()
        hub.stream.trySend(late)
        delay(150)
        assertNull(app.state.value.notice)
        // One in time is said as ever.
        hub.answers = { said("""{"ok":true}""") }
        assertTrue(app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Notice(Say.Done), app.state.value.notice.words(), "and not as a late one")
    }

    @Test
    fun anOldCommandIsForgotten() = runBlocking<Unit> {
        val app = AppModel(Signer(), Crypto(), prefs, hub, cache, patience = 200, kept = 600).also { models += it }
        app.register("https://hub.test", "Phone", macCode)
        app.wait("the board") { it.projects.singleOrNull()?.board != null && it.link == Link.Live }
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        app.dismissNotice()
        delay(600)
        hub.stream.trySend(hub.computer(hub.lastJti))
        delay(150)
        assertNull(app.state.value.notice)
        // Nor is the hub asked for it any more.
        hub.calls.clear()
        app.network("another")
        app.wait("live again") { it.link == Link.Live && hub.calls.any { c -> c == "GET devices" } }
        delay(150)
        assertTrue(hub.calls.none { it.startsWith("GET commands/") })
    }

    /** The hub hands the command on and says something else to the phone, or the connection breaks in that moment. */
    @Test
    fun aCommandThatFailedOnItsWayMayHaveArrived() = timed {
        patience = 500
        val app = paired()
        hub.answers = { said("""{"ok":true}""") }
        // The answer comes all the same: it is known as one.
        for (status in listOf(500, 503, null)) {
            hub.afterwards = { status?.let { HttpAnswer(it, "{}") } ?: throw IOException("connection reset") }
            assertTrue(app.act("landing-page", "T-05", "task.stop"), "$status")
            assertEquals(Say.Done, app.state.value.notice?.say)
            assertTrue(app.write("landing-page", "hello"), "$status")
        }
        // No answer: then nobody says that it was not done, or that it should be tried again.
        hub.answers = { null }
        for ((status, say, message) in listOf(Triple(503, Say.NoAnswer, Say.MessageUnknown), Triple(null, Say.NoAnswer, Say.MessageUnknown), Triple(400, Say.NotTaken, Say.NotTaken), Triple(429, Say.NotTaken, Say.NotTaken))) {
            hub.afterwards = { status?.let { HttpAnswer(it, "{}") } ?: throw IOException("connection reset") }
            hub.denies = true
            assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
            assertEquals(say, app.state.value.notice?.say, "$status")
            assertEquals(false, app.stopAll(listOf("landing-page")))
            assertEquals(say, app.state.value.notice?.say, "$status")
            assertEquals(false, app.write("landing-page", "hello"))
            assertEquals(message, app.state.value.notice?.say, "$status")
            // What the computer says of it afterwards counts.
            hub.stream.trySend(hub.computer(hub.lastJti))
            assertEquals("manager.message", app.wait("the answer") { it.notice?.say == Say.Done }.notice?.of?.action)
        }
    }

    /**
     * The hub took the command and its answer was lost: the network library sends it again by itself, and the hub refuses the
     * second one as a repetition (400). The phone does not say that it was not taken, and tells what the computer says.
     */
    @Test
    fun aRepeatedCommandIsNotCalledRefused() = timed {
        patience = 500
        val app = paired()
        hub.answers = { said("""{"ok":true}""") }
        hub.afterwards = { HttpAnswer(400, """{"error":"replayed"}""") }
        assertTrue(app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.Done, app.state.value.notice?.say)
        // The computer has not said anything yet: nobody knows, and nobody says it was refused.
        hub.answers = { null }
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.NoAnswer, app.state.value.notice?.say)
        // A hub that does not know it did refuse it.
        hub.denies = true
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.NotTaken, app.state.value.notice?.say)
    }

    /** Signing in comes first: when that fails nothing was sent, and the app does not say that nobody knows. */
    @Test
    fun whatFailsBeforeItIsSignedWasNotSent() = timed {
        patience = 300
        val app = paired()
        hub.fails["POST commands"] = listOf(401)
        hub.refusing("POST auth/challenge", 500)
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.NoAnswer, app.state.value.notice?.say, "it was on its way when the session ended")
        hub.calls.clear()
        assertEquals(false, app.act("landing-page", "T-05", "task.stop"))
        assertEquals(Say.HubLater, app.state.value.notice?.say)
        assertTrue("POST commands" !in hub.calls)
    }

    @Test
    fun aLongListOfDevicesIsReadInTime() {
        // Each let in by the next one, in a ring.
        val n = 20_000
        val ring = (0 until n).associate { "d$it" to "d${(it + 1) % n}" as String? }
        // What it took of the processor: not the time in which others had it.
        val work = java.lang.management.ManagementFactory.getThreadMXBean()
        val t = work.currentThreadCpuTime
        assertEquals(n - 1, goesWith("d0", "", ring).size)
        assertEquals(n - 6, goesWith("d0", "d5", ring).size, "whoever signs stays, and what came through it")
        val brought = Brought((0 until MAX_DEVICES).associate { "d$it" to "d${(it + 1) % MAX_DEVICES}" })
        for (i in 0 until MAX_DEVICES) assertEquals(MAX_DEVICES - 1, brought.goesWith("d$i", "").size)
        assertTrue(work.currentThreadCpuTime - t < 3_000_000_000, "${(work.currentThreadCpuTime - t) / 1_000_000} ms")
    }

    @Test
    fun ofAnEndlessListTheKnownDevicesAreKept() {
        val app = paired()
        val real = device()
        val jwk = Json.decodeFromJsonElement(Jwk.serializer(), real.getValue("jwk"))
        // Made up, but each another one.
        val some = keys(MAX_DEVICES + 200).mapIndexed { i, k -> HubDevice(name = "$i", kind = "node", jwk = k, state = "active") }
        val known = HubDevice(name = "known", kind = "node", jwk = jwk, state = "active")
        val few = fewer(some + known + known, setOf(deviceId(jwk)))
        assertEquals(MAX_DEVICES, few.size)
        assertEquals(known, few.first())
        assertEquals(some.take(3), fewer(some.take(3), emptySet()), "a usual one is left as it is")
        // The whole way: the phone stays usable, and still knows its computer.
        repeat(MAX_DEVICES + 50) { i -> hub.others["$i"] = buildJsonObject { put("name", "x"); put("kind", "node"); put("state", "revoked"); put("jwk", Json.encodeToJsonElement(Jwk.serializer(), some[i].jwk)) } }
        hub.stream.trySend(HubEvent("device", "{}"))
        hub.stream.trySend(HubEvent("lease", """{"project":"landing-page","name":"lead","holder":""}"""))
        app.wait("read on") { it.projects.single().on == false }
        assertEquals(listOf("Mac mini"), names(app.state.value))
        // A computer that the Mac lets in after all of these is seen.
        hub.lists(real, computer.approves(real, "MacBook", "node"))
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("the new computer") { names(it) == listOf("Mac mini", "MacBook") }
    }

    /** Keys of made-up devices. */
    private fun keys(n: Int): List<Jwk> {
        val g = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
        return List(n) { jwkOf(x963Of(g.generateKeyPair().public as ECPublicKey)) }
    }

    /** What is left out of a list that is too long: first what is out for good, then the oldest. */
    @Test
    fun ofAnEndlessListTheNewestActiveOnesAreSeen() {
        val keys = ArrayDeque(keys(10 + 300 + 400 + 600 + 5 + 2))
        fun some(n: Int, state: String) = List(n) { HubDevice(name = "$state $it", jwk = keys.removeFirst(), state = state) }
        val few = fewer(some(10, "pending") + some(300, "active") + some(400, "revoked"), emptySet()).map { it.name }
        assertEquals((299 downTo 0).map { "active $it" } + (9 downTo 0).map { "pending $it" } + (399 downTo 210).map { "revoked $it" }, few)
        assertEquals((599 downTo 100).map { "active $it" }, fewer(some(600, "active") + some(5, "revoked"), emptySet()).map { it.name })
        // What is no key at all does not stand in the way.
        val none = List(600) { HubDevice(name = "none", jwk = Jwk(x = "$it", y = "$it"), state = "active") }
        assertEquals(listOf("active 1", "active 0"), fewer(none + some(2, "active"), emptySet()).map { it.name })
    }

    /** Two commands on their way: the answer to the first one, in time, is about that one, and leaves what is said of the second. */
    @Test
    fun anAnswerInTimeDoesNotPassForOneToAnotherCommand() = timed {
        patience = 4_000
        for (status in listOf(400, 503)) {
            val app = paired()
            hub.drops = false
            val n = hub.commands.size
            val first = async { app.act("landing-page", "T-05", "task.stop") }
            withTimeout(5_000) { while (hub.commands.size == n) delay(10) }
            delay(100)
            val answer = hub.computer(hub.lastJti)
            // The second never gets to the computer.
            hub.fails["POST commands"] = listOf(status)
            val second = async { app.stopAll(listOf("landing-page")) }
            if (status == 400) assertFalse(second.await()) else withTimeout(3_000) { while (hub.fails["POST commands"]!!.isNotEmpty()) delay(10) }
            hub.stream.trySend(answer)
            assertTrue(first.await())
            val done = app.state.value.notices.single { it.say == Say.Done }
            assertEquals(Triple("task.stop", "T-05", false), Triple(done.of?.action, done.of?.task, done.late))
            assertFalse(second.await())
            val last = app.state.value.notices
            assertEquals(mapOf("task.stop" to Say.Done, "stop.all" to if (status == 400) Say.NotTaken else Say.NoAnswer), last.associate { it.of!!.action to it.say })
            assertTrue(last.all { it.of!!.project.isNotEmpty() })
            assertEquals(n + 1, hub.commands.size)
            // Each goes by itself.
            app.dismissNotice(done)
            assertEquals(listOf("stop.all"), app.state.value.notices.map { it.of!!.action })
            app.close()
        }
    }

    /** What came after its time takes the place of "not known" of the same command, also while another one waits. */
    @Test
    fun aLateAnswerCorrectsItsOwnNoticeOnly() = timed {
        patience = 1_200
        val app = paired()
        val first = async { app.act("landing-page", "T-05", "task.stop") }
        withTimeout(5_000) { while (hub.commands.isEmpty()) delay(10) }
        delay(100)
        val answer = hub.computer(hub.lastJti)
        hub.drops = true
        val second = async { app.stopAll(listOf("landing-page")) }
        assertFalse(first.await())
        hub.stream.trySend(answer)
        val s = app.wait("corrected") { it.notices.any { n -> n.late } }
        assertEquals(listOf(Say.Done), s.notices.filter { it.of?.action == "task.stop" }.map { it.say })
        assertFalse(second.await())
        assertEquals(setOf("task.stop" to Say.Done, "stop.all" to Say.NoAnswer), app.state.value.notices.map { it.of!!.action to it.say }.toSet())
    }

    @Test
    fun goodNewsCoversNothing() {
        fun of(n: Int) = Earlier("task.stop", "x", "T-$n", 1L)
        val unknown = (1..MAX_NOTICES).map { Notice(Say.NoAnswer, of = of(it)) }
        assertEquals(unknown, unknown.with(Notice(Say.Done, of = of(9))), "there is no room for it")
        assertEquals(unknown.drop(1) + Notice(Say.Done, of = of(1)), unknown.with(Notice(Say.Done, of = of(1))), "but the same command's own")
        val mixed = listOf(Notice(Say.Done, of = of(8))) + unknown.drop(1)
        assertEquals(unknown.drop(1) + Notice(Say.Failed, of = of(9)), mixed.with(Notice(Say.Failed, of = of(9))), "good news makes room")
        assertEquals(listOf(unknown[0], Notice(Say.HubBusy)), listOf(unknown[0], Notice(Say.TooLong)).with(Notice(Say.HubBusy)))
    }

    /** Stopped while the hub's answer is on its way: what comes then neither pairs the phone nor changes the screen. */
    @Test
    fun aStoppedPairingDoesNotGoOn() {
        for (at in listOf("POST devices", "GET devices")) {
            val held = java.util.concurrent.CountDownLatch(1)
            val go = java.util.concurrent.CountDownLatch(1)
            hub.comes = { if (it == at) { held.countDown(); go.await(60, java.util.concurrent.TimeUnit.SECONDS) } }
            hub.state = if (at == "POST devices") "pending" else "active"
            val app = app()
            app.register("https://hub.test", "Phone", macCode)
            assertTrue(held.await(60, java.util.concurrent.TimeUnit.SECONDS))
            app.cancelPairing()
            go.countDown()
            Thread.sleep(300)
            assertEquals(UiState.Stage.Setup, app.state.value.stage, at)
            assertNull(prefs.get("active"))
            assertNull(prefs.get("trust"))
            app.close()
        }
    }

    /** The system may end the app while somebody goes to the computer: opened again it waits on, without the code being typed again. */
    @Test
    fun aPairingWaitsOnWhenTheAppWasClosed() {
        hub.state = "pending"
        paired0().also { it.wait("waits") { s -> s.stage == UiState.Stage.Waiting } }.close()
        // Opened again without a network, then with one.
        hub.up = false
        val app = app()
        assertEquals(UiState.Stage.Waiting, app.state.value.stage)
        app.wait("says why it takes long") { it.notice?.say == Say.Unreachable }
        assertEquals(UiState.Stage.Waiting, app.state.value.stage)
        hub.up = true
        hub.state = "active"
        val ready = app.wait("paired") { it.stage == UiState.Stage.Ready && it.link == Link.Live }
        assertEquals(listOf(ComputerView("Mac mini", macCode, ready.computers.single().kid)), ready.computers)
        assertNull(prefs.get("waitsFor"))
    }

    /** What was stopped, or did not work, is not taken up again. */
    @Test
    fun aPairingThatIsOverIsNotTakenUpAgain() {
        hub.state = "pending"
        paired0().also { it.wait("waits") { s -> s.stage == UiState.Stage.Waiting }; it.cancelPairing() }.close()
        assertEquals(UiState.Stage.Setup, app().state.value.stage)
        hub.state = "active"
        app().also { it.register("https://hub.test", "Phone", "ZZZZ-ZZZZ-ZZZZ-ZZZZ"); it.wait("refused") { s -> s.notice?.say == Say.UnknownComputer } }.also { Thread.sleep(200) }.close()
        assertEquals(UiState.Stage.Setup, app().state.value.stage)
    }

    /** Asked again at once, the new pairing begins when the stopped one has ended: two together broke the list of trusted devices. */
    @Test
    fun aNewPairingWaitsForTheStoppedOne() {
        val held = java.util.concurrent.CountDownLatch(1)
        val go = java.util.concurrent.CountDownLatch(1)
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        hub.comes = { if (it == "GET devices" && first.getAndSet(false)) { held.countDown(); go.await(60, java.util.concurrent.TimeUnit.SECONDS) } }
        val app = app()
        app.register("https://hub.test", "Phone", macCode)
        assertTrue(held.await(60, java.util.concurrent.TimeUnit.SECONDS))
        app.cancelPairing()
        app.register("https://hub.test", "Phone", macCode)
        Thread.sleep(300)
        assertEquals(1, hub.calls.count { it == "POST devices" }, "the first one still runs")
        go.countDown()
        assertEquals(1, app.wait("paired") { it.stage == UiState.Stage.Ready && it.link == Link.Live }.computers.size)
        assertEquals(2, hub.calls.count { it == "POST devices" })
    }

    // What the project is made of (docs/cloud/protocol.md, "info"), and collecting it again.

    private val INFO = "landing-page/docs/info"
    private val examples = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/phone.json").exists() }, "protocol/vectors/phone.json")
        .let { Json.parseToJsonElement(it.readText()).jsonObject.getValue("info").jsonObject }
    private fun made(at: String) = JsonObject(examples.getValue("doc").jsonObject + ("at" to JsonPrimitive(at)))
    private fun AppModel.info() = state.value.projects.single().info
    private fun AppModel.update() = state.value.let { it.infoUpdate(it.projects.single()) }
    private fun result(ok: Boolean, code: String? = null, detail: String = "x") = buildJsonObject { put("ok", ok); put("detail", detail); if (code != null) put("code", code) }

    /** Live, with a board that takes the command ("can") or does not. */
    private fun withInfo(can: Boolean = true) = paired().also { app ->
        val takes = if (can) ""","can":["project.refresh","project.fly"]""" else ""
        hub.publish(said("""{"v":1,"project":{"id":"landing-page","name":"Landing"$takes},"tasks":[{"id":"T-9","title":"x","status":"ready"}],"waiting":[]}"""))
        app.wait("the board") { first(it) == "T-9" }
    }

    @Test
    fun collectsTheInformationAgain() = runBlocking<Unit> {
        hub.info = computer.doc("info", made("2026-01-15T08:20:00Z"))
        val app = withInfo()
        app.wait("it came with the board") { it.projects.single().info?.info != null }
        assertEquals("Mac mini", app.state.value.projects.single().infoFrom)
        assertEquals(epochMs("2026-01-15T08:20:00Z"), app.info()!!.info!!.at)
        assertEquals(InfoUpdate.Ready, app.update())
        val during = java.util.concurrent.CopyOnWriteArrayList<InfoUpdate>()
        hub.answers = {
            during += app.update()
            hub.publishInfo(made("2026-01-16T10:00:00Z"))
            result(true)
        }
        assertTrue(app.refreshInfo("landing-page"))
        assertEquals("""{"project":"landing-page","action":"project.refresh"}""", hub.commands.single().toString(), "the project and nothing else")
        assertEquals(listOf(InfoUpdate.Working), during)
        assertEquals(Say.InfoDone to REFRESH, app.state.value.notice.let { it?.say to it?.of?.action })
        assertTrue(app.state.value.notice!!.good)
        app.wait("the new date") { it.projects.single().info?.info?.at == epochMs("2026-01-16T10:00:00Z") }
        assertEquals(InfoUpdate.Ready, app.update())
    }

    @Test
    fun saysWhyItWasNotCollectedAndKeepsWhatWasThere() = runBlocking<Unit> {
        hub.info = computer.doc("info", made("2026-01-15T08:20:00Z"))
        val app = withInfo()
        val before = app.wait("it came") { it.projects.single().info?.info != null }.projects.single().info
        for ((code, say) in listOf("noFolder" to Say.InfoNoFolder, "tooWide" to Say.InfoTooWide, "slow" to Say.InfoSlow, "failed" to Say.InfoFailed, "busy" to Say.InfoBusy, "elsewhere" to Say.InfoElsewhere, "refused" to Say.Refused, "invalid" to Say.Invalid)) {
            hub.answers = { result(false, code) }
            assertFalse(app.refreshInfo("landing-page"))
            assertEquals(Notice(say), app.state.value.notice.words(), code)
            assertFalse(app.state.value.notice!!.good)
            assertEquals(before, app.info(), code)
            assertEquals(InfoUpdate.Ready, app.update(), "it can be tried again")
        }
        // One this version does not know: in the computer's words.
        hub.answers = { result(false, "eclipse", "the sun is gone") }
        assertFalse(app.refreshInfo("landing-page"))
        assertEquals(Notice(Say.Failed, "the sun is gone"), app.state.value.notice.words())
        // The word "busy" of the other commands still speaks of a chat.
        hub.answers = { result(false, "busy") }
        app.act("landing-page", "T-9", "task.run")
        assertEquals(Say.Busy, app.state.value.notice!!.say)
        assertEquals(before, app.info())
    }

    @Test
    fun aSilentComputerLeavesTheInformationAsItWas() = timed {
        patience = 400
        hub.info = computer.doc("info", made("2026-01-15T08:20:00Z"))
        val app = withInfo()
        val before = app.wait("it came") { it.projects.single().info?.info != null }.projects.single().info
        assertFalse(app.refreshInfo("landing-page"))
        assertEquals(Notice(Say.InfoNoAnswer), app.state.value.notice.words())
        assertEquals(before, app.info())
        hub.answerLate(result(false, "slow"))
        app.wait("the late answer in its place") { s -> s.notices.singleOrNull()?.let { it.say == Say.InfoSlow && it.late } == true }
    }

    @Test
    fun offersNoUpdateWhereNoneCanBeHad() = runBlocking<Unit> {
        // From a computer before the command, or one whose settings do not let it through: nothing is sent.
        val app = withInfo(can = false)
        assertEquals(InfoUpdate.NotTaken, app.update())
        assertFalse(app.refreshInfo("landing-page"))
        assertEquals(Say.Refused, app.state.value.notice!!.say)
        hub.publish(said("""{"v":1,"project":{"id":"landing-page","name":"Landing","can":["project.refresh"]},"tasks":[],"waiting":[]}"""))
        app.wait("it takes it now") { it.infoUpdate(it.projects.single()) == InfoUpdate.Ready }
        // The computer is off.
        hub.holder = ""
        hub.stream.trySend(HubEvent("lease", """{"project":"landing-page","name":"lead","holder":""}"""))
        app.wait("it is off") { it.infoUpdate(it.projects.single()) == InfoUpdate.ComputerOff }
        assertFalse(app.refreshInfo("landing-page"))
        assertEquals(Say.NotSent, app.state.value.notice!!.say)
        // No hub.
        hub.down()
        app.wait("no hub") { it.infoUpdate(it.projects.single()) == InfoUpdate.NoHub }
        assertFalse(app.refreshInfo("landing-page"))
        assertEquals(Say.NotSent, app.state.value.notice!!.say)
        assertTrue(hub.commands.isEmpty(), "nothing was sent")
    }

    @Test
    fun tellsNeverCollectedFromNotHereAndFromBroken() {
        // The hub was busy: whether there is something is not known.
        hub.failing(INFO, 503)
        val app = paired()
        val at = app.wait("asked for") { hub.times(INFO).isNotEmpty() }
        assertNull(at.projects.single().info)
        app.wait("the hub has none") { it.projects.single().info == InfoDoc() }
        hub.publishInfo(Json.parseToJsonElement("""{"v":1,"at":"soon","tech":7}"""))
        app.wait("one that cannot be read") { it.projects.single().info == InfoDoc(broken = true) }
        assertNotNull(app.state.value.projects.single().board, "the rest is there")
        hub.publishInfo(made("2026-01-16T10:00:00Z"))
        app.wait("a good one") { it.projects.single().info?.info != null }
        // It is not told about any more.
        hub.publishInfo(examples.getValue("empty"))
        app.wait("nothing in it") { it.projects.single().info == InfoDoc() }
    }

    @Test
    fun keepsTheInformationWithoutTheHub() {
        hub.info = computer.doc("info", made("2026-01-15T08:20:00Z"))
        val app = paired()
        app.wait("it came") { it.projects.single().info?.info != null }
        app.close()
        hub.down()
        val again = app()
        val s = again.wait("from the last time") { it.projects.singleOrNull()?.info?.info != null }
        assertEquals("Mac mini", s.projects.single().infoFrom)
        assertEquals(InfoUpdate.NoHub, s.infoUpdate(s.projects.single()))
        assertTrue(cache.map.keys.any { it == "doc/landing-page/info" })
        hub.up = true
        assertTrue(runBlocking { again.leave() })
        assertTrue(cache.map.keys.none { "landing-page" in it }, "nothing of it stays when the phone is taken out: ${cache.map.keys}")
    }

    @Test
    fun aNewBoardDoesNotReadTheInformationAgain() {
        hub.info = computer.doc("info", made("2026-01-15T08:20:00Z"))
        val app = withInfo()
        app.wait("it came") { it.projects.single().info?.info != null }
        val asked = hub.times(INFO).size
        hub.publish(boardOf("T-77"))
        app.wait("the next board") { first(it) == "T-77" }
        assertEquals(asked, hub.times(INFO).size)
        assertNotNull(app.info()?.info)
    }

    @Test
    fun saysWhichComputerCollectedIt() {
        val (_, book) = another("node")
        val app = withInfo()
        hub.stream.trySend(HubEvent("device", "{}"))
        app.wait("both computers") { it.computers.size == 2 }
        hub.publishInfo(made("2026-01-15T08:20:00Z"), book)
        val p = app.wait("the other one's") { it.projects.single().info?.info != null }.projects.single()
        assertEquals("the other" to "Mac mini", p.infoFrom to p.computerName, "by its signature, not by who has the project")
    }

    // A hub that means harm (docs/cloud/security.md, "The phone tried as an attacker").

    @Test
    fun anAnswerOfCountlessPartsIsNotTaken() {
        val app = paired()
        // As long as an answer may be. Each "{}" takes many times its room when it is read: that ended the app.
        val countless = """{"devices":[${"{},".repeat(2_900_000)}{}]}"""
        hub.harm = { if (it == "GET devices") countless else null }
        hub.down()
        hub.up = true
        app.wait("asked for the devices") { hub.calls.takeLast(8).contains("GET devices") && it.link == Link.Lost }
        assertNotNull(app.state.value.projects.single().board, "what was there stays")
        hub.harm = { null }
        app.wait("an honest answer") { it.link == Link.Live }
        // The same of a document, and as an event.
        val board = app.state.value.projects.single().board
        hub.harm = { if (it == "GET projects/$BOARD") """{"rev":1,"body":$countless}""" else null }
        hub.stream.trySend(HubEvent("doc", """{"project":"landing-page","name":"board"}"""))
        hub.stream.trySend(HubEvent("lease", """{"project":"landing-page","name":"lead","holder":""}"""))
        app.wait("the word after it") { it.projects.single().on == false }
        assertEquals(board, app.state.value.projects.single().board)
    }

    @Test
    fun anEventOfCountlessPartsEndsTheStream() {
        val app = paired()
        val before = hub.calls.count { it == "GET devices" }
        hub.stream.trySend(HubEvent("doc", """{"a":[${"{},".repeat(600_000)}{}]}"""))
        app.wait("connected anew") { hub.calls.count { it == "GET devices" } > before && it.link == Link.Live }
    }

    @Test
    fun countsThePartsAsTheyStand() {
        fun parts(text: String) = generateSequence(1) { it + 1 }.first { !hasMoreParts(text.padEnd(200), it) }
        assertEquals(1, parts("7"))
        assertEquals(3, parts("""["a,[{","b\",,,"]"""), "what stands in quotes is no part")
        assertEquals(4, parts("""{"a":[1,2]}"""))
        assertFalse(hasMoreParts("""{"c":"${"x,".repeat(MAX_PARTS)}"}""", MAX_PARTS), "a long text is one part")
        assertTrue(hasMoreParts("[".repeat(MAX_PARTS + 1), MAX_PARTS))
    }

    @Test
    fun keepsNoKeysThatOpenNothing() {
        val rubbish = buildJsonObject { put("v", 1); put("alg", "ES256"); put("kid", "d_" + "x".repeat(22)); put("payload", "A".repeat(100_000)); put("sig", "A".repeat(86)) }
        repeat(50) { hub.grants += rubbish }
        // One that is good, over and over.
        repeat(50) { hub.grants += v.getValue("grant") }
        val app = paired()
        val kept = cache.map.getValue("grants/landing-page")
        assertEquals(listOf(v.getValue("grant")), Json.parseToJsonElement(kept).jsonArray.toList())
        app.close()
        hub.down()
        assertEquals("T-01", first(app().wait("opened without the hub") { it.projects.singleOrNull()?.board != null }))
    }
}
