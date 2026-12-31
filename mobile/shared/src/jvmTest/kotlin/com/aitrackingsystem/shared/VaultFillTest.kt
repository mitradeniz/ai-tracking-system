package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class VaultFillTest {
    private val key = "A".repeat(85) + "Q"
    private val other = "B".repeat(85) + "Q"
    private fun site(host: String) = FillPlace.Site(host, "com.android.chrome")
    private fun at(vararg sites: String) = VaultText("Shop", "me", sites.toList())

    @Test
    fun aSiteIsAllAddressesOfOneDomain() {
        for (a in listOf("https://shop.example.com", "HTTPS://Shop.Example.com/login?x=1", " https://shop.example.com/ ", "https://shop.example.com#a")) assertTrue(at(a).isFor(site("shop.example.com")), a)
        for (h in listOf("shop.example.co", "shop-example.com", "exam-ple.com", "shopexample.com", "shop.example.com.evil.example", "shop.example.com.tr", "xn--exmple-cua.com", "shop.example.com.", "com")) assertFalse(at("https://shop.example.com").isFor(site(h)), h)
        // Either way round, however deep.
        val hosts = listOf("www.shop.example", "shop.example", "login.shop.example", "a.b.login.shop.example").map { it.replace(".example", ".com.tr") }
        for (saved in hosts) for (page in hosts) {
            assertTrue(at("https://$saved/x").isFor(site(page)), "$saved on $page")
            assertEquals(saved.takeIf { it != page }, at("https://$saved/x").near(site(page)))
        }
        // Many share these names, and each has a site of their own.
        for ((a, b) in listOf("a.github.io" to "b.github.io", "a.com.tr" to "b.com.tr", "a.co.uk" to "b.co.uk", "github.io" to "a.github.io", "a.city.kawasaki.jp" to "a.other.kawasaki.jp", "a.b.unknown-ending" to "c.b.unknown-ending")) {
            assertFalse(at("https://$a").isFor(site(b)), "$a on $b")
            assertFalse(at("https://$b").isFor(site(a)), "$b on $a")
            assertTrue(at("https://$a").isFor(site(a)))
        }
        // Not openly, not with a port or a name in it, no number, and nothing that a browser may read as another place.
        for (a in listOf("http://shop.example.com", "shop.example.com", "https://shop.example.com:8443", "https://me@shop.example.com", "https://evil.example@shop.example.com", "https://shop.example.com\\.evil.example", "https://", "https://10.0.0.1", "android://$key@shop.example.com"))
            for (h in listOf("shop.example.com", "www.example.com")) assertFalse(at(a).isFor(site(h)), a)
        assertFalse(at("https://10.0.0.1").isFor(site("10.0.0.1")))
        // With an address for exactly this page there is no other one to look at.
        val two = at("https://a.example.com", "https://shop.example.com")
        assertTrue(two.isFor(site("shop.example.com")))
        assertNull(two.near(site("shop.example.com")))
        assertEquals("a.example.com", two.near(site("www.example.com")))
        assertNull(two.near(FillPlace.App("com.example.shop", emptySet())))
    }

    @Test
    fun exactlyThisAddressComesFirst() {
        fun entry(title: String, site: String) = VaultEntry(title, listOf(VaultSide("v-$title", "me", 0, VaultText(title, "me", listOf(site)), mapOf(SecretKind.Password to "p"))), false, null, emptyList(), false)
        val all = listOf(entry("a", "https://www.example.com"), entry("b", "https://login.example.com"), entry("c", "https://example.com"), entry("d", "https://login.example.com"), entry("e", "https://example.org"))
        assertEquals(listOf("b", "d", "a", "c"), all.isFor(site("login.example.com"), true).map { it.item })
    }

    /** The examples that come with the list (tests/test_psl.txt there, in the public domain), but for a name that the list does not know: that one is nobody's. */
    @Test
    fun domainsAreToldAsTheListSays() {
        for (line in DOMAINS.trim().lines()) {
            val (host, domain) = line.trim().split(' ')
            assertEquals(domain.takeIf { it != "-" }, domainOf(host), host)
        }
        val rules = suffixRules()
        assertTrue(rules.size > 9_000)
        assertTrue(rules.all { Regex("(!|\\*\\.)?[a-z0-9-]+(\\.[a-z0-9-]+)*").matches(it) })
    }

    @Test
    fun onlyTheSameAppFromTheSamePublisher() {
        val shop = VaultText("Shop", apps = listOf("android://$key@com.example.shop"), sites = listOf("https://shop.example.com"))
        fun app(name: String, vararg keys: String) = FillPlace.App(name, keys.map { "android://$it@$name" }.toSet())
        assertTrue(shop.isFor(app("com.example.shop", key)))
        // Signed with another key now, and with this one before.
        assertTrue(shop.isFor(app("com.example.shop", key, other)))
        assertFalse(shop.isFor(app("com.example.shop", other)))
        assertFalse(shop.isFor(app("com.example.shop2", key)))
        assertFalse(shop.isFor(app("com.example.shop")))
        assertFalse(VaultText("Shop").isFor(app("com.example.shop", key)))
    }

    @Test
    fun aPageIsOfOneSiteOrOfNone() {
        assertEquals("shop.example.com", hostOf(setOf("https" to "shop.example.com", "https" to "Shop.example.com")))
        for (s in listOf(setOf("http" to "shop.example.com"), setOf(null to "shop.example.com"), setOf("https" to "shop.example.com", "https" to "evil.example.com"), setOf("https" to "shop.example.com", "http" to "shop.example.com"), setOf("https" to "10.0.0.1"), emptySet()))
            assertNull(hostOf(s), "$s")
    }

    private fun f(id: String, vararg hints: String, secret: Boolean = false, focused: Boolean = false, seen: Boolean = true, web: Boolean = true, own: Boolean = web) =
        FormField(id, if (web) "https" to "shop.example.com" else null, own, hints.toSet(), secret, seen, focused)

    @Test
    fun aSignInIsToldFromOtherForms() {
        fun wants(vararg all: FormField<String>, page: Boolean = all.any { it.site != null }) = wantsOf(all.toList(), page)
        val both = FormWants<String>("name", "pw")
        assertEquals(both, wants(f("name", focused = true), f("pw", secret = true)))
        assertEquals(both, wants(f("name", "username"), f("pw", "current-password", secret = true, focused = true)))
        assertEquals(both, wants(f("name", "email"), f("more"), f("pw", secret = true, focused = true)))
        assertEquals(FormWants(null, "pw"), wants(f("pw", secret = true, focused = true)))
        // One that nobody can see gets nothing, and does not hide the real one.
        assertEquals(both, wants(f("name"), f("trap", secret = true, seen = false), f("pw", secret = true, focused = true)))
        // The first of two steps.
        assertEquals(FormWants("name", null), wants(f("name", "username", focused = true)))
        for (no in listOf(
            arrayOf(f("search", focused = true)),
            arrayOf(f("mail", "email", focused = true)),
            arrayOf(f("search", focused = true), f("name"), f("pw", secret = true)),
            arrayOf(f("name"), f("pw", secret = true)),
            arrayOf(f("old", secret = true, focused = true), f("new", secret = true)),
            arrayOf(f("name", "username", focused = true), f("new", "new-password", secret = true)),
            arrayOf(f("code", "one-time-code", secret = true, focused = true)),
            // A page that would have it stand there for all to read.
            arrayOf(f("pw", "current-password", focused = true)),
        )) assertNull(wants(*no), no.joinToString { it.id })
        // Only the page around the fields has a site: they can be in a frame of somebody else.
        assertNull(wants(f("name", own = false), f("pw", secret = true, focused = true)))
        assertNull(wants(f("name"), f("pw", secret = true, focused = true, own = false)))
        assertNull(wants(f("name", "username", focused = true, own = false)))
        // The browser's own dialog over a page: it does not say for whom it asks.
        assertNull(wants(f("search"), f("name", "username", web = false), f("pw", "password", secret = true, web = false, focused = true)))
        assertNull(wants(f("name", "username", web = false, focused = true), page = true))
        // An app may say only by a hint that it is one.
        assertEquals(both, wants(f("name", "username", web = false), f("pw", "password", web = false, focused = true)))
        // The card before a password is no account.
        assertEquals(FormWants(null, "pw"), wants(f("card", "cc-number"), f("pw", secret = true, focused = true)))
    }
}

private const val DOMAINS = """
    example -
    example.example -
    b.example.example -
    a.b.example.example -
    biz -
    domain.biz domain.biz
    b.domain.biz domain.biz
    a.b.domain.biz domain.biz
    com -
    example.com example.com
    b.example.com example.com
    a.b.example.com example.com
    uk.com -
    example.uk.com example.uk.com
    b.example.uk.com example.uk.com
    a.b.example.uk.com example.uk.com
    test.ac test.ac
    mm -
    c.mm -
    b.c.mm b.c.mm
    a.b.c.mm b.c.mm
    jp -
    test.jp test.jp
    www.test.jp test.jp
    ac.jp -
    test.ac.jp test.ac.jp
    www.test.ac.jp test.ac.jp
    kyoto.jp -
    test.kyoto.jp test.kyoto.jp
    ide.kyoto.jp -
    b.ide.kyoto.jp b.ide.kyoto.jp
    a.b.ide.kyoto.jp b.ide.kyoto.jp
    c.kobe.jp -
    b.c.kobe.jp b.c.kobe.jp
    a.b.c.kobe.jp b.c.kobe.jp
    city.kobe.jp city.kobe.jp
    www.city.kobe.jp city.kobe.jp
    ck -
    test.ck -
    b.test.ck b.test.ck
    a.b.test.ck b.test.ck
    www.ck www.ck
    www.www.ck www.ck
    us -
    test.us test.us
    www.test.us test.us
    ak.us -
    test.ak.us test.ak.us
    www.test.ak.us test.ak.us
    k12.ak.us -
    test.k12.ak.us test.k12.ak.us
    www.test.k12.ak.us test.k12.ak.us
    xn--85x722f.com.cn xn--85x722f.com.cn
    xn--85x722f.xn--55qx5d.cn xn--85x722f.xn--55qx5d.cn
    www.xn--85x722f.xn--55qx5d.cn xn--85x722f.xn--55qx5d.cn
    shishi.xn--55qx5d.cn shishi.xn--55qx5d.cn
    xn--55qx5d.cn -
    xn--85x722f.xn--fiqs8s xn--85x722f.xn--fiqs8s
    www.xn--85x722f.xn--fiqs8s xn--85x722f.xn--fiqs8s
    shishi.xn--fiqs8s shishi.xn--fiqs8s
    xn--fiqs8s -
"""
