package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What an item's card allows, on the examples of the service's own tests (crates/service/src/card.rs), and which questions a phone shows. */
class VaultAskTest {
    private val rules = ChatRules(listOf("api.example.com"), listOf("GET", "DELETE"), listOf("/v1/", "/me"), "Authorization")

    /** As the service takes an address apart (Target::read). */
    private fun target(method: String, url: String): AskTarget? {
        val rest = url.removePrefix("https://").takeIf { it != url } ?: return null
        val host = rest.substringBefore('/')
        return AskTarget.of(method, host, rest.substring(host.length).ifEmpty { "/" })
    }

    @Test
    fun allowsWhatItNamesAndNothingNearIt() {
        val c = rules.copy(once = listOf("/v1/pay/"))
        fun t(m: String, u: String) = target(m, u)?.let(c::allows) == true
        for ((m, u) in listOf("GET" to "https://api.example.com/v1/things", "GET" to "https://api.example.com/v1/things?a=1&b=%20x", "GET" to "https://api.example.com/me", "DELETE" to "https://api.example.com/v1/x")) assertTrue(t(m, u), u)
        for ((m, u) in listOf(
            "POST" to "https://api.example.com/v1/things", "get" to "https://api.example.com/v1/things", "GET" to "http://api.example.com/v1/things", "GET" to "https://api.example.com.evil.com/v1/x",
            "GET" to "https://evil.com/v1/x", "GET" to "https://api.example.com:444/v1/x", "GET" to "https://me@api.example.com/v1/x", "GET" to "https://API.example.com/v1/x", "GET" to "https://api.example.com/v1",
            "GET" to "https://api.example.com/v2/x", "GET" to "https://api.example.com/me/x", "GET" to "https://api.example.com/v1/../admin", "GET" to "https://api.example.com/v1/%2e%2e/admin", "GET" to "https://api.example.com/v1/%2E./admin",
            "GET" to "https://api.example.com/v1/%252e%252e/admin", "GET" to "https://api.example.com/v1//admin", "GET" to "https://api.example.com/v1/x%2fy", "GET" to "https://api.example.com/v1/x\\y", "GET" to "https://api.example.com/v1/x#y",
            "GET" to "https://api.example.com/v1/x y", "GET" to "https://api.example.com/v1/x\r\nHost: evil", "GET" to "https://api.example.com/v1/x%0d%0ay", "GET" to "https://api.example.com/v1/x?a=%0a", "GET" to "https://api.example.com/v1/;x",
            "GET" to "https://api.example.com/v1/ş", "GET" to "https://api.example.com?x/v1/", "GET" to "https://api.example.com/v1/%",
        )) assertFalse(t(m, u), u)
        fun one(m: String, u: String) = c.oneByOne(target(m, u)!!)
        assertTrue(one("DELETE", "https://api.example.com/v1/x") && one("GET", "https://api.example.com/v1/pay/1") && !one("GET", "https://api.example.com/v1/x"))
    }

    /** "One at a time" is a limit: another way to write the same path must not lead around it. */
    @Test
    fun whatIsApprovedOneByOneIsSoHoweverItIsWritten() {
        val c = rules.copy(once = listOf("/v1/pay/", "/v1/keys", "/v1/a@b/"))
        for (path in listOf("/v1/pay/1", "/v1/%70ay/1", "/v1/p%61y/1", "/v1/PAY/1", "/v1/pay", "/v1/keys", "/v1/keys/", "/v1/Keys", "/v1/keys/1", "/v1/a%40b/1")) assertTrue(target("GET", "https://api.example.com$path?x=1")?.let(c::oneByOne) != false, path)
        for (path in listOf("/v1/payments", "/v1/keyring", "/v1/x")) assertFalse(c.oneByOne(target("GET", "https://api.example.com$path")!!), path)
        assertTrue(rules.copy(once = listOf("/")).oneByOne(target("GET", "https://api.example.com/v1/x")!!))
        // The phone shows what is sent: no letter is hidden behind "%".
        assertNull(target("GET", "https://api.example.com/v1/%64elete-all"))
        assertNotNull(target("GET", "https://api.example.com/v1/%C3%BC%20x"))
    }

    @Test
    fun rulesThatAreNotPlainAreNone() {
        assertNull(rules.wrong)
        for ((bad, field) in listOf(
            rules.copy(hosts = emptyList()) to ChatRules.Field.Hosts, rules.copy(hosts = listOf("*.example.com")) to ChatRules.Field.Hosts, rules.copy(hosts = listOf("127.0.0.1")) to ChatRules.Field.Hosts,
            rules.copy(hosts = listOf("localhost")) to ChatRules.Field.Hosts, rules.copy(hosts = listOf("a.0x7f")) to ChatRules.Field.Hosts, rules.copy(hosts = List(21) { "a$it.example.com" }) to ChatRules.Field.Hosts,
            rules.copy(hosts = listOf("-a.example.com")) to ChatRules.Field.Hosts, rules.copy(hosts = listOf("a..example.com")) to ChatRules.Field.Hosts, rules.copy(methods = listOf("CONNECT")) to ChatRules.Field.Methods,
            rules.copy(paths = listOf("v1")) to ChatRules.Field.Paths, rules.copy(paths = listOf("/a/../b")) to ChatRules.Field.Paths, rules.copy(header = "Host") to ChatRules.Field.Header, rules.copy(header = "X: y") to ChatRules.Field.Header,
            rules.copy(header = "") to ChatRules.Field.Header, rules.copy(prefix = "Bearer\r\n") to ChatRules.Field.Prefix, rules.copy(prefix = "x".repeat(33)) to ChatRules.Field.Prefix, rules.copy(once = listOf("x")) to ChatRules.Field.Once,
        )) {
            assertEquals(field, bad.wrong, "$bad")
            assertNull(ChatRules.of(bad.json()), "$bad")
        }
        for (r in listOf(rules, rules.copy(prefix = "Bearer ", once = listOf("/v1/pay/")))) assertEquals(r, ChatRules.of(r.json()))
        // It may be a limit that a newer version set.
        assertNull(ChatRules.of(JsonObject(rules.json() + ("limit" to JsonPrimitive(3)))))
    }

    private val vault = "v_" + "A".repeat(22)
    private val service = "d_" + "A".repeat(22)
    private val now = 1_800_000_000_000L
    private val good = """{"v":1,"vault":"$vault","roster":3,"item":"${"0".repeat(32)}","ver":"${"A".repeat(43)}","part":"${"1".repeat(32)}","use":"api","host":"api.example.com","method":"POST","path":"/v1/things?a=1",
        "scope":{"count":3,"seconds":600},"by":{"project":"landing-page","chat":"writer","task":"LP-3"},"why":"For\u202e the\nlist","epk":{"kty":"EC","crv":"P-256","x":"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY","y":"T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU"},
        "at":${now - 1000},"until":${now + 3_600_000},"body":{"type":"application/json","text":"{\"a\":1}"}}"""

    private fun read(over: Map<String, String?> = emptyMap(), at: Long = now): VaultQuestion? {
        val o = JsonObject((Json.parseToJsonElement(good).jsonObject + over.filterValues { it != null }.mapValues { Json.parseToJsonElement(it.value!!) }) - over.filterValues { it == null }.keys)
        return VaultQuestion.of(Base64Url.encode(o.toString().encodeToByteArray()), vault, service, at)
    }

    @Test
    fun showsOnlyAQuestionThatItUnderstandsWholly() {
        val q = assertNotNull(read())
        assertEquals(AskTarget("POST", "api.example.com", "/v1/things?a=1"), q.target)
        assertEquals(AskScope(3, 600), q.scope)
        assertEquals("{\"a\":1}", q.body!!.text)
        // The chat's words, without what turns them around.
        assertEquals("For the list", q.why)
        assertNull(read(mapOf("body" to null))!!.body)
        for (bad in listOf(
            "v" to "2", "use" to "\"fill\"", "use" to null, "vault" to "\"v_${"B".repeat(22)}\"", "limit" to "1", "host" to "\"API.example.com\"", "host" to "\"api.example.com/\"", "method" to "\"TRACE\"", "path" to "\"/v1/%2e%2e/x\"",
            "scope" to """{"count":21,"seconds":60}""", "scope" to """{"count":1,"seconds":901}""", "scope" to """{"count":0,"seconds":60}""", "scope" to """{"count":1}""", "scope" to """{"count":1,"seconds":60,"paths":[]}""",
            "by" to """{"project":"a","chat":"b"}""", "why" to null, "why" to "5", "epk" to "{}", "until" to "$now", "until" to "${now + 13 * 3_600_000L}", "at" to "${now + 120_000}", "body" to "5", "body" to """{"type":"json","text":""}""",
            "body" to """{"type":"text/plain","text":"${"x".repeat(8193)}"}""", "body" to """{"type":"text/plain\r\nX: y","text":"x"}""", "item" to "\"x\"", "ver" to "\"x\"", "part" to "null", "method" to "\"GET\"", "roster" to "0",
        )) assertNull(read(mapOf(bad)), "$bad")
        assertNull(read(at = now + 3_600_000), "over")
        // A name twice could be read in two ways.
        assertNull(VaultQuestion.of(Base64Url.encode(good.replace("\"v\":1,", "\"v\":1,\"host\":\"evil.example.com\",").encodeToByteArray()), vault, service, now))
        assertNull(VaultQuestion.of("x", vault, service, now))
    }

    @Test
    fun theIdIsTheHashOfWhatIsShown() {
        val (a, b) = read()!! to read(mapOf("path" to "\"/v1/things?a=2\""))!!
        assertEquals(43, a.req.length)
        assertTrue(a.req != b.req)
        assertEquals(a.req, read()!!.req)
    }

    /** The body is a part of what is approved: nothing in it is left out, or turns the rest around. */
    @Test
    fun aBodyIsShownLetterForLetter() {
        assertEquals("{\"ş\": \"İ 🙂\"}\n  x", exactText("{\"ş\": \"İ 🙂\"}\n  x"))
        assertEquals("a⟨U+202E⟩b⟨U+200B⟩⟨U+000D⟩\n⟨U+0000⟩⟨U+00A0⟩⟨U+E0041⟩⟨U+FEFF⟩⟨U+D800⟩", exactText("a\u202Eb\u200B\r\n\u0000\u00A0\uDB40\uDC41\uFEFF\uD800"))
    }

    /** What would hide a part of a body, or put it into another order, does not. */
    @Test
    fun nothingOfABodyIsPushedAwayOrTurnedAround() {
        assertEquals("a⟨U+000A ×3000⟩\nb", exactText("a" + "\n".repeat(3000) + "b"))
        assertEquals("a⟨U+000A ×4, U+0020 ×40, U+0009 ×1⟩\nb", exactText("a\n\n\n\n" + " ".repeat(40) + "\tb"))
        assertEquals("a⟨U+0020 ×25⟩b", exactText("a" + " ".repeat(25) + "b"))
        // As a body is written to be read.
        val body = "{\n" + " ".repeat(24) + "\"a\": 1,\n\n  \"b\": 2\n}"
        assertEquals(body, exactText(body))
        // Numbers after a letter that is written from the right would change places: the line is held in its order.
        assertEquals("1\n\u202D[\"\u05D0\", 100, 5]\n2", exactText("1\n[\"\u05D0\", 100, 5]\n2"))
        assertEquals("e\u0301\u0301\u0301⟨U+0301⟩⟨U+0301⟩x", exactText("e" + "\u0301".repeat(5) + "x"))
        assertEquals("e\u0301\u0301\u0301x", fewMarks("e" + "\u0301".repeat(500) + "x"))
    }
}
