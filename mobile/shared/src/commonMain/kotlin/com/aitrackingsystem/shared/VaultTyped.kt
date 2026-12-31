package com.aitrackingsystem.shared

// Keeping what the person typed into a form (docs/cloud/vault.md, "Keeping what was typed"): which fields are looked at, and what of them counts.

/** What a form has that is worth keeping. "accounts": the fields that can be the account's, the likeliest first. No "secrets": the password is asked on a later page. */
data class FormKeeps<T>(val accounts: List<T>, val secrets: List<FormField<T>>)

/** An account and password as the person typed them, and where. It is in memory only, and in no view. */
class Typed(val place: FillPlace, val account: String, val password: String) { override fun toString() = "Typed" }

/** What became of it. "Same": the item had this password already. */
enum class KeptAs { New, Changed, Same }

private val NAMED = Regex("user|e-?_?mail|e-?posta|login|kullan[ıi]c[ıi]|hesap|account|member|phone|gsm|telefon")
private val CODE = Regex("otp|one.?time|2fa|mfa|captcha|(verification|verify|security|sms|auth|onay|do[ğg]rulama|g[üu]venlik).?(code|kod)|tek.?kullan")
private val CARD = Regex("cvv|cvc|(credit|debit|kredi).?(card|kart)|(card|kart).?(num|no)|iban")

/** What a form calls a field, as [FormField.named] has it. "İ" becomes an "i" with a dot of its own, which goes. */
fun named(all: List<String?>): String = all.filterNot { it.isNullOrBlank() }.joinToString("\n").lowercase().replace("\u0307", "")

/** A code of the moment, by its hint or by what it is called. */
internal fun FormField<*>.isCode() = hints.any { it in setOf("one-time-code", "smsotpcode", "emailotpcode", "2faappotpcode") } || CODE.containsMatchIn(named)
private fun FormField<*>.isCard() = hints.any { it.startsWith("cc-") || it.startsWith("creditcard") } || CARD.containsMatchIn(named)

/**
 * What is worth keeping of a form, wherever in it the person is. Null: nothing is. A form with a card in it is left alone as a whole, and a code of
 * the moment is never taken for a password. As when filling in, the browser has to say of each field itself whose it is.
 */
fun <T> keepsOf(all: List<FormField<T>>, page: Boolean): FormKeeps<T>? {
    val fields = all.filter { it.seen }
    if (fields.any { it.isCard() }) return null
    fun told(f: FormField<T>) = !page || f.own
    fun secret(f: FormField<T>) = f.secret || !page && f.hints.any { it in setOf("password", "current-password", "new-password", "newpassword") }
    val secrets = fields.filter { secret(it) && !it.isCode() }
    // More than an old one and a new one twice, or one of somebody else's: whose they are nobody knows.
    if (secrets.size > 3 || !secrets.all(::told)) return null
    val first = fields.indexOf(secrets.firstOrNull())
    fun plain(f: FormField<T>) = !secret(f) && !f.isCode() && "search" !in f.hints && told(f)
    /** The last one before the password; else the first one after it. */
    fun near(match: (FormField<T>) -> Boolean) = fields.withIndex().filter { plain(it.value) && match(it.value) }.let { l -> l.lastOrNull { it.index < first } ?: l.firstOrNull() }?.value
    val accounts = listOfNotNull(
        near { f -> f.hints.any { it == "username" || it == "newusername" } },
        near { f -> f.hints.any { it == "email" || it == "emailaddress" } },
        near { NAMED.containsMatchIn(it.named) },
        // Pages where a password is changed say so for password managers, in a field that nobody sees.
        all.find { !it.seen && "username" in it.hints && told(it) },
        fields.getOrNull(first - 1)?.takeIf { secrets.isNotEmpty() && plain(it) },
    ).map { it.id }.distinct()
    if (secrets.isEmpty() && (accounts.isEmpty() || fields.any { it.secret })) return null
    return FormKeeps(accounts, secrets)
}

/** The account that was typed; empty: none, or one with signs in it that the person would not see. */
fun <T> FormKeeps<T>.account(value: (T) -> String?): String = accounts.firstNotNullOfOrNull { value(it)?.trim()?.takeIf(String::isNotEmpty) }?.takeIf { Login(it, "-").fits && seenText(it) == it }.orEmpty()

/** The password that is to be used from now on. Null: none was typed, or it cannot be told which one it is. */
fun <T> FormKeeps<T>.password(value: (T) -> String?): String? {
    val typed = secrets.mapNotNull { f -> value(f.id)?.takeIf(String::isNotEmpty)?.let { f to it } }
    val new = typed.filter { (f, _) -> f.hints.any { it == "new-password" || it == "newpassword" } }
    val left = new.ifEmpty { typed.filter { (f, _) -> "current-password" !in f.hints }.ifEmpty { typed } }.map { it.second }
    val one = when {
        left.distinct().size <= 1 -> left.firstOrNull()
        new.isNotEmpty() -> null
        // The old one and the new one, as they stand everywhere; of three, the one that is there twice.
        left.size == 2 -> left[1]
        else -> left.groupBy { it }.values.singleOrNull { it.size == 2 }?.first()
    }
    return one?.takeIf { Login("", it).fits }
}

/** Whether what was typed at the other place can be the first step of the same sign-in. */
fun FillPlace.goesWith(before: FillPlace): Boolean = this == before ||
    this is FillPlace.Site && before is FillPlace.Site && app == before.app && domainOf(host).let { it != null && it == domainOf(before.host) }

/** Whether it is for this account. */
fun VaultEntry.isOf(account: String) = text.account.trim().equals(account.trim(), ignoreCase = true)

/** Of the items for a place, the one that a new password of this account is for. Null: there is none, or several could be meant. */
fun List<VaultEntry>.likely(account: String): VaultEntry? = if (account.isBlank()) singleOrNull() else singleOrNull { it.isOf(account) }
