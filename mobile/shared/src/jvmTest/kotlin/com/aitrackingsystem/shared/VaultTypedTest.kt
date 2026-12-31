package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Which fields of a form are watched for keeping, and what of them is kept. */
class VaultTypedTest {
    private fun f(id: String, vararg hints: String, secret: Boolean = false, seen: Boolean = true, web: Boolean = true, own: Boolean = web, named: String = "") =
        FormField(id, if (web) "https" to "shop.example.com" else null, own, hints.toSet(), secret, seen, false, named)
    private fun keeps(vararg all: FormField<String>, page: Boolean = all.any { it.site != null }) = keepsOf(all.toList(), page)
    private fun FormKeeps<String>.ids() = accounts to secrets.map { it.id }

    /** What is kept of these fields, when this was typed into them. */
    private fun typed(vararg all: Pair<FormField<String>, String>): Pair<String, String?>? {
        val texts = all.associate { (f, text) -> f.id to text }
        return keeps(*all.map { it.first }.toTypedArray())?.let { it.account(texts::get) to it.password(texts::get) }
    }

    @Test
    fun aSignInIsWatchedWhereverThePersonIsInIt() {
        assertEquals(listOf("name") to listOf("pw"), keeps(f("name"), f("pw", secret = true))!!.ids())
        assertEquals(listOf("mail", "more") to listOf("pw"), keeps(f("mail", "email"), f("more"), f("pw", secret = true))!!.ids())
        assertEquals(listOf("tel", "city") to listOf("pw"), keeps(f("tel", named = "gsm\ntelefon"), f("city"), f("pw", secret = true))!!.ids())
        assertEquals(emptyList<String>() to listOf("pw"), keeps(f("pw", secret = true))!!.ids())
        // An app may say only by a hint that it is one; a page has to hide it.
        assertEquals(listOf("name") to listOf("pw"), keeps(f("name", "username", web = false), f("pw", "newpassword", web = false))!!.ids())
        assertNull(keeps(f("pw", "current-password")))
        // One that nobody can see is none.
        assertEquals(listOf("pw"), keeps(f("trap", secret = true, seen = false), f("name"), f("pw", secret = true))!!.ids().second)
    }

    @Test
    fun theFirstOfTwoStepsIsWatchedForTheAccountOnly() {
        for (first in listOf(f("name", "username"), f("mail", "email"), f("mail", named = "txtuserName".lowercase()), f("mail", named = "e-posta adresi veya telefon numarası")))
            assertEquals(listOf(first.id) to emptyList(), keeps(first)!!.ids())
        for (no in listOf(f("q", "search", named = "search users"), f("city"), f("name", "username", own = false))) assertNull(keeps(no), no.id)
    }

    @Test
    fun codesAndCardsAreNeverKept() {
        for (code in listOf(f("c", "one-time-code", secret = true), f("c", secret = true, named = "smscode"), f("c", secret = true, named = named(listOf(null, "", "Kod", "GÜVENLİK KODU"))), f("c", secret = true, named = "doğrulama kodu"), f("c", secret = true, named = "one_time_code"), f("c", secret = true, named = "tek kullanımlık şifre"))) {
            assertNull(keeps(f("name", "username"), code), code.named)
            // Beside a password it is neither that nor the account.
            assertEquals("me" to "pw-1", typed(f("name", "username") to "me", f("pw", secret = true) to "pw-1", code to "123456"))
        }
        for (card in listOf(f("n", "cc-number"), f("n", named = "cardnumber"), f("n", named = "credit_card_number"), f("n", named = "kart no"), f("n", secret = true, named = "cvv"), f("n", "cc-csc", secret = true))) {
            assertNull(keeps(card), card.named)
            assertNull(keeps(f("name", "username"), f("pw", secret = true), card), "the whole form is left alone")
        }
        // Nor is a code filled in for.
        assertNull(wantsOf(listOf(f("name", "username"), f("c", secret = true, named = "smscode").copy(focused = true)), true))
    }

    @Test
    fun onlyWhatTheBrowserVouchesFor() {
        assertNull(keeps(f("name"), f("pw", secret = true, own = false)))
        assertNull(keeps(f("name", "username", web = false), f("pw", secret = true, web = false), page = true), "the browser's own dialog")
        assertEquals(emptyList<String>() to listOf("pw"), keeps(f("name", "username", own = false), f("pw", secret = true))!!.ids())
    }

    @Test
    fun ofSeveralPasswordsTheNewOneIsKept() {
        fun pw(id: String, vararg hints: String) = f(id, *hints, secret = true)
        val me = f("mail", "email") to "me@example.com"
        assertEquals("me@example.com" to "new-1", typed(me, pw("a", "new-password") to "new-1", pw("b", "new-password") to "new-1"))
        assertEquals("me@example.com" to "new-1", typed(me, pw("a") to "new-1", pw("b") to "new-1"))
        assertEquals("" to "new-1", typed(pw("old") to "old-1", pw("a") to "new-1", pw("b") to "new-1"))
        assertEquals("" to "new-1", typed(pw("a") to "new-1", pw("b") to "new-1", pw("old") to "old-1"))
        assertEquals("" to "new-1", typed(pw("old") to "old-1", pw("a") to "new-1"))
        assertEquals("" to "new-1", typed(pw("a", "new-password") to "new-1", pw("old", "current-password") to "old-1"))
        assertEquals("" to "old-1", typed(pw("old", "current-password") to "old-1", pw("a", "new-password") to ""))
        // Not the same twice, three that differ, more than three: nothing is guessed.
        assertEquals("" to null, typed(pw("a", "new-password") to "new-1", pw("b", "new-password") to "new-2"))
        assertEquals("" to null, typed(pw("a") to "1", pw("b") to "2", pw("c") to "3"))
        assertNull(typed(pw("a") to "1", pw("b") to "1", pw("c") to "1", pw("d") to "1"))
        assertEquals("" to null, typed(pw("a") to ""))
        assertEquals("" to null, typed(pw("a") to "one\ntwo"), "a password is one line")
    }

    @Test
    fun theAccountIsWhatThePersonSees() {
        val pw = f("pw", secret = true) to "pw-1"
        // The likeliest field that has something in it.
        assertEquals("anna" to "pw-1", typed(f("name", "username") to "", f("mail", "email") to " anna ", pw))
        // A page where a password is changed names the account for password managers, where nobody sees it.
        assertEquals("anna" to "pw-1", typed(f("hidden", "username", seen = false) to "anna", pw))
        assertEquals("" to "pw-1", typed(f("hidden", "email", seen = false) to "anna", pw))
        for (odd in listOf("an\u202ena", "an\u200bna", "a\nb", "a".repeat(201))) assertEquals("" to "pw-1", typed(f("name", "username") to odd, pw))
    }

    @Test
    fun anEarlierPageOfTheSameSiteGoesWithIt() {
        fun site(host: String, app: String = "com.android.chrome") = FillPlace.Site(host, app)
        val here = site("login.example.com")
        for (yes in listOf(here, site("www.example.com"), site("example.com"))) assertTrue(here.goesWith(yes), yes.name)
        for (no in listOf(site("example.org"), site("www.example.com", "org.mozilla.firefox"), FillPlace.App("com.android.chrome", setOf("x")))) assertFalse(here.goesWith(no), no.name)
        assertFalse(site("a.github.io").goesWith(site("b.github.io")))
        val app = FillPlace.App("com.example.shop", setOf("x"))
        assertTrue(app.goesWith(app))
        assertFalse(app.goesWith(FillPlace.App("com.example.shop", setOf("y"))))
    }

    @Test
    fun theItemOfTheSameAccountIsTheLikeliest() {
        fun entry(id: String, account: String) = VaultEntry(id, listOf(VaultSide("v-$id", "me", 0, VaultText(id, account), mapOf(SecretKind.Password to "p"))), false, null, emptyList(), false)
        val all = listOf(entry("a", "me@example.com"), entry("b", "work@example.com"))
        assertEquals("b", assertNotNull(all.likely("Work@example.com ")).item)
        for (none in listOf("", "new@example.com")) assertNull(all.likely(none))
        assertEquals("a", all.take(1).likely("")?.item)
        assertNull(listOf(entry("a", "me"), entry("b", "me")).likely("me"), "two could be meant")
        assertFalse("pw-1" in "${Typed(FillPlace.Site("shop.example.com", ""), "me", "pw-1")}")
    }
}
