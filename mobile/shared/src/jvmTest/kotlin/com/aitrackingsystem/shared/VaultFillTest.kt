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
    fun onlyExactlyTheSameSite() {
        for (a in listOf("https://shop.example.com", "HTTPS://Shop.Example.com/login?x=1", " https://shop.example.com/ ", "https://shop.example.com#a")) assertTrue(at(a).isFor(site("shop.example.com")), a)
        for (h in listOf("www.shop.example.com", "example.com", "shop.example.co", "shop-example.com", "shop.example.com.evil.example", "evilshop.example.com", "xn--shp-hoa.example.com", "shop.example.com.")) assertFalse(at("https://shop.example.com").isFor(site(h)), h)
        // Not openly, not with a port or a name in it, no number, and nothing that a browser may read as another place.
        for (a in listOf("http://shop.example.com", "shop.example.com", "https://shop.example.com:8443", "https://me@shop.example.com", "https://evil.example@shop.example.com", "https://shop.example.com\\.evil.example", "https://", "https://10.0.0.1", "android://$key@shop.example.com"))
            assertFalse(at(a).isFor(site("shop.example.com")), a)
        assertFalse(at("https://10.0.0.1").isFor(site("10.0.0.1")))
        assertTrue(at("https://a.example.com", "https://shop.example.com").isFor(site("shop.example.com")))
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
