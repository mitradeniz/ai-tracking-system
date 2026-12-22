package com.aitrackingsystem.shared

import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.File
import java.io.IOException
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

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
    private fun point(name: String) = x963Of(Json.decodeFromJsonElement(Jwk.serializer(), phone.getValue(name)))

    private inner class Signer : DeviceSigner {
        override val requiresPerson = false
        override fun publicKeyX963() = point("jwk")
        override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(private(text(phone, "d"))); update(data); sign() }
    }

    private inner class Crypto : JcaCrypto() {
        override fun encPublicKeyX963() = point("enc")
        override fun agree(peerX963: ByteArray) = agreeWith(private(text(phone, "encD")), peerX963, null)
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
        val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
        @Volatile var stream = Channel<HubEvent>(Channel.UNLIMITED)

        fun down() {
            up = false
            stream.close(IOException("gone"))
            stream = Channel(Channel.UNLIMITED)
        }

        private fun ok(o: JsonElement) = HttpAnswer(200, o.toString())
        override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer {
            if (!up) throw IOException("no hub")
            val path = "$method " + url.substringAfter("/v1/")
            calls += path
            if (path == "POST devices/revoke") revocation = Json.decodeFromJsonElement(Envelope.serializer(), Json.parseToJsonElement(body!!).jsonObject.getValue("envelope"))
            return when {
                state == "revoked" && path in setOf("POST devices", "POST auth/challenge", "POST devices/revoke") -> HttpAnswer(403, """{"error":"this key was revoked: make a new one"}""")
                path == "POST devices" -> ok(buildJsonObject { put("kid", text(phone, "kid")); put("state", state) })
                // Its sessions ended with it.
                state == "revoked" -> HttpAnswer(401, """{"error":"sign in"}""")
                state == "pending" && path == "POST auth/challenge" -> HttpAnswer(403, """{"error":"not an active device"}""")
                path == "POST auth/challenge" -> ok(buildJsonObject { put("challenge", "c") })
                path == "POST auth/session" -> ok(buildJsonObject { put("token", "t") })
                path == "POST devices/revoke" -> ok(buildJsonObject { put("state", "revoked") }).also { state = "revoked" }
                path == "GET devices" -> ok(buildJsonObject {
                    put("devices", buildJsonArray {
                        add(buildJsonObject { put("name", "Mac mini"); put("kind", "node"); put("state", "active"); put("jwk", mac.getValue("jwk")); put("enc", v.getValue("record")) })
                    })
                })
                path == "GET projects" -> ok(Json.parseToJsonElement("""{"projects":[{"id":"landing-page","name":"x"}]}"""))
                path == "GET projects/landing-page/docs/board" -> ok(buildJsonObject { put("rev", 1); put("body", v.getValue("doc")) })
                path == "GET projects/landing-page/keys" -> ok(buildJsonObject { putJsonArray("grants") { add(v.getValue("grant")) } })
                path == "GET projects/landing-page/leases/lead" -> ok(buildJsonObject { if (holder.isNotEmpty()) put("holder", holder) })
                else -> HttpAnswer(404, """{"error":"not found"}""")
            }
        }

        override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) {
            for (e in stream) onEvent(e)
        }
    }

    private val hub = FakeHub()
    private val prefs = MapPrefs()
    private val cache = MapPrefs()
    private val models = mutableListOf<AppModel>()
    private fun app() = AppModel(Signer(), Crypto(), prefs, hub, cache).also { models += it }

    @AfterTest
    fun end() = models.forEach { it.close() }

    private fun AppModel.wait(what: String, check: (UiState) -> Boolean): UiState = runBlocking {
        try {
            withTimeout(15_000) { state.first(check) }
        } catch (e: Exception) {
            throw AssertionError("not reached: $what; it is ${state.value}", e)
        }
    }

    private fun paired() = app().also {
        it.register("https://hub.test", "Phone", macCode)
        it.wait("live with the board") { s -> s.link == Link.Live && s.projects.singleOrNull()?.board != null }
    }

    @Test
    fun pairsWithTheRightCodeOnly() {
        val app = app()
        app.register("http://hub.test", "Phone", macCode)
        assertEquals(Say.HttpsOnly, app.state.value.notice?.say)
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
        assertEquals(listOf(ComputerView("Mac mini", macCode)), ready.computers)
        assertNull(ready.away)
    }

    @Test
    fun saysWhenTheHubIsGoneAndComesBackByItself() {
        val app = paired()
        assertNotNull(app.state.value.seen)
        hub.down()
        val lost = app.wait("lost") { it.away == Away.Hub }
        assertEquals("T-01", lost.projects.single().board?.tasks?.first()?.id, "the last board stays")
        app.send("landing-page", "stop.all")
        assertEquals(Say.NotSent, app.state.value.notice?.say)
        hub.up = true
        app.wait("live again, without being asked") { it.link == Link.Live }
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
        app.send("landing-page", "stop.all")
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

    @Test
    fun whoWaitsForThePerson() {
        fun doc(waiting: JsonElement?) = BoardDoc(waiting = waiting)
        assertNull(doc(null).needsPerson, "an old computer does not say")
        assertEquals(emptySet(), doc(buildJsonArray {}).needsPerson)
        val two = Json.parseToJsonElement("""[{"id":"a","task":"T-4"},{"id":"b","task":"T-4"},{"id":"c"},7,{"task":3},{"task":"T-6"}]""")
        assertEquals(setOf("T-4", "T-6"), doc(two).needsPerson)
        assertNull(doc(JsonPrimitive("x")).needsPerson)
    }
}
