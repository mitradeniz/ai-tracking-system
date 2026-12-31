package com.aitrackingsystem.shared

// Filling in on the phone (docs/cloud/vault.md): which item belongs to a page or an app, and which fields of a form are meant.

/** Where something is to be filled in. "app": the package of the browser, or of the app itself. */
sealed interface FillPlace {
    val app: String

    /** What the person reads of it. */
    val name: String

    /** A page, by the name of its site as a browser says it that is known not to make it up. */
    data class Site(val host: String, override val app: String) : FillPlace { override val name get() = host }

    /** An app, by the keys that its package is or was signed with, each as in [appIn]; the one of now last. */
    data class App(override val app: String, val ids: Set<String>) : FillPlace { override val name get() = app }
}

/** The site for which an address of an item counts: https, with no port and no name in it. Null: nothing is filled in for it. */
internal fun siteIn(address: String): String? = FILLED.matchEntire(address.trim())?.groupValues?.get(1)?.lowercase()?.takeIf(::isHost)
private val FILLED = Regex("https://([A-Za-z0-9.-]+)(?:[/?#].*)?", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

/**
 * Whether it is for this place. A page: of exactly its site, or of another one of the same domain ([near]). An app: package and signing key are the
 * same; one that somebody else signed is another.
 */
fun VaultText.isFor(place: FillPlace): Boolean = when (place) {
    is FillPlace.Site -> isExactly(place) || near(place) != null
    is FillPlace.App -> apps.any { a -> appIn(a)?.let { it in place.ids } == true }
}

private fun VaultText.isExactly(place: FillPlace.Site) = sites.any { siteIn(it) == place.host }

/**
 * The item's own address when it is not this page's, but one of the same domain, as "www.shop.example" is for "login.shop.example": then the person
 * has to see both. Null: it is for exactly this place, or not for it at all.
 */
fun VaultText.near(place: FillPlace): String? {
    if (place !is FillPlace.Site || isExactly(place)) return null
    val domain = domainOf(place.host) ?: return null
    return sites.firstNotNullOfOrNull { a -> siteIn(a)?.takeIf { domainOf(it) == domain } }
}

/**
 * The items for this place, those for exactly it first. One that two phones changed at once is not there until the person chose, and never the
 * trial of the recovery.
 */
fun List<VaultEntry>.isFor(place: FillPlace, password: Boolean): List<VaultEntry> =
    filter { e -> !e.conflict && !e.trial && e.text.isFor(place) && if (password) SecretKind.Password in e.sides.single().parts else e.text.account.isNotEmpty() }
        .sortedBy { it.text.near(place) != null }

/** What goes into the form. "password" is null when the form asks for the account only. */
class Filled(val account: String, val password: String?) { override fun toString() = "Filled" }

/**
 * A field of a form, as the system tells of it. "site": scheme and host of the page it is on; null: it is the app's own. "own": the browser said the
 * site of this very field, not only of the page around it. "hints": what the form itself says it is for, in small letters. "secret": what is typed
 * there is not shown. "named": what else the form calls it, in small letters. "seen": it is on the screen and takes text.
 */
data class FormField<T>(val id: T, val site: Pair<String?, String>? = null, val own: Boolean = false, val hints: Set<String> = emptySet(), val secret: Boolean = false, val seen: Boolean = true, val focused: Boolean = false, val named: String = "")

/** The fields to fill in; one of them at least. */
data class FormWants<T>(val account: T?, val password: T?)

private val ACCOUNTS = setOf("username", "emailaddress", "email")
private val PASSWORDS = setOf("password", "current-password")

/** For something else, whatever it looks like: a new password, a code of the moment, a card. */
private fun String.isElse() = this in setOf("new-password", "newpassword", "newusername", "one-time-code", "smsotpcode", "emailotpcode", "2faappotpcode", "search") || startsWith("cc-") || startsWith("creditcard")

/**
 * What a sign-in wants, of the fields in the order they are in. Null: it is none, or it cannot be told which field is which, and then nothing is
 * offered. The person has to be in one of the fields that are filled in: the rest of a page does not ask for the vault.
 *
 * On a page every field that is filled in must have its site said of itself. Chrome before 145 says of a form in a frame only the site of the page
 * around it: a frame of evil.example.com in a page of shop.example.com would get the shop's password. "page": there is a page on the screen. A
 * field without a site is then the browser's own, as in its dialog that asks for a name and a password: for whom, it does not say.
 */
fun <T> wantsOf(all: List<FormField<T>>, page: Boolean): FormWants<T>? {
    val fields = all.filter { it.seen }
    val at = fields.indexOfFirst { it.focused }
    if (at < 0) return null
    fun other(f: FormField<T>) = f.hints.any { it.isElse() } || f.isCode()
    // On a page only a field that hides what is in it: a hint alone could have the password stand there for all to read.
    fun password(f: FormField<T>) = !other(f) && (f.secret || !page && f.hints.any { it in PASSWORDS })
    fun account(f: FormField<T>) = !f.secret && !other(f) && f.hints.any { it in ACCOUNTS }
    fun told(vararg f: FormField<T>?) = f.all { it == null || !page || it.own }
    val here = fields[at]
    val passwords = fields.indices.filter { password(fields[it]) }
    // Two that hide what is typed are a new password, and which is the old one is a guess.
    if (fields.count { it.secret } > 1) return null
    val pw = passwords.singleOrNull()
    if (pw == null) return if (passwords.isEmpty() && fields.none { it.secret } && account(here) && told(here) && "username" in here.hints) FormWants(here.id, null) else null
    val named = fields.indices.filter { account(fields[it]) }.let { l -> l.lastOrNull { it < pw } ?: l.firstOrNull() }
    val name = named ?: (pw - 1).takeIf { it >= 0 && !other(fields[it]) && !password(fields[it]) }
    if (at != pw && at != name || !told(name?.let { fields[it] }, fields[pw])) return null
    return FormWants(name?.let { fields[it].id }, fields[pw].id)
}

/**
 * The one site of the page that these are on. Null: the page is not https, or parts of it are from another site: whose fields are whose is then
 * for the browser alone to know.
 */
fun hostOf(sites: Collection<Pair<String?, String>>): String? = sites.map { (scheme, host) -> scheme?.lowercase() to host.lowercase() }.distinct().singleOrNull()?.let { (scheme, host) -> host.takeIf { scheme == "https" && isHost(it) } }
