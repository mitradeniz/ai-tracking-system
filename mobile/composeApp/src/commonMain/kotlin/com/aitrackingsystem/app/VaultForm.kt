package com.aitrackingsystem.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.ChatRules
import com.aitrackingsystem.shared.CsvFile
import com.aitrackingsystem.shared.PasswordRule
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.TakenIn
import com.aitrackingsystem.shared.Totp
import com.aitrackingsystem.shared.VaultDraft
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultSecret

/**
 * Where the person is in the vault, and what they are writing there. In memory only, never in what the system saves of the app
 * (rememberSaveable): it can hold a secret. It stays while the app is turned, and for a while without a touch, also behind the lock:
 * whoever fetches a password from another app comes back to what they had begun.
 */
class VaultPages {
    enum class Page { List, Item, Form, About, Kit, Chats, Rules, Take, Fills, Join, Another }

    var page by mutableStateOf(Page.List)
    var item by mutableStateOf<String?>(null)
    var form by mutableStateOf<VaultForm?>(null)
    var rules by mutableStateOf<RulesForm?>(null)
    var typed by mutableStateOf("")

    /** The code of the service, of a phone or of the vault, as it is typed. */
    var code by mutableStateOf("")

    /** The page of a kit that was opened, and its words as they are typed. */
    var kitText by mutableStateOf<String?>(null)
    var kitWords by mutableStateOf("")

    /** What was read from the file of another password manager, all its passwords in clear; and what became of it. */
    var take by mutableStateOf<CsvFile?>(null)
    var taken by mutableStateOf<TakenIn?>(null)

    /** What is in already of a file that was stopped halfway, and the columns of the file that are not taken in. */
    var takenSoFar = TakenIn(0, emptyList())
    var takeLost by mutableStateOf<List<String>>(emptyList())

    /** Also those that the vault seems to have already. */
    var takeAll by mutableStateOf(false)

    /** The person had it before them, with the vault open. */
    var takeSeen = false
    private var touchedAt = 0L

    /** Whether there is something here that must not stay for long. */
    val holds: Boolean get() = form != null || take != null || kitText != null || kitWords.isNotEmpty()

    fun touched(now: Long) {
        touchedAt = now
    }

    /** What was begun too long ago is gone. */
    fun aged(now: Long) {
        if (holds && now - touchedAt > KEPT) clear()
    }

    fun clear() {
        page = Page.List
        item = null
        form = null
        rules = null
        typed = ""
        code = ""
        taken = null
        takeLost = emptyList()
        forgetTake()
        forgetKit()
    }

    /** The vault was locked. A whole file of passwords does not wait behind the lock; choosing the file locks it too, and that one stays. */
    fun locked() {
        typed = ""
        if (takeSeen) forgetTake()
    }

    fun forgetTake() {
        take = null
        takeAll = false
        takeSeen = false
        takenSoFar = TakenIn(0, emptyList())
    }

    fun forgetKit() {
        kitText = null
        kitWords = ""
    }

    private companion object {
        const val KEPT = 5 * 60_000L
    }
}

/**
 * For which requests chats may ask with an item, as it is being written. "was": the rules that count now; null: it is personal.
 * "close": it is to be closed to them, so nothing is written.
 */
class RulesForm(val item: String, val ver: String, val title: String, val was: ChatRules?, sites: List<String>, val close: Boolean = false) {
    // Of an item that was personal only its own sites are filled in: what chats may do there, the person says.
    var hosts by mutableStateOf((was?.hosts ?: sites.map(::hostOf).filter { it.isNotEmpty() }.distinct()).joinToString("\n"))
    var methods by mutableStateOf(was?.methods?.toSet() ?: setOf("GET"))
    var paths by mutableStateOf(was?.paths.orEmpty().joinToString("\n"))
    var once by mutableStateOf(was?.once.orEmpty().joinToString("\n"))
    var bearer by mutableStateOf(was == null || was.header == HEADER && was.prefix == BEARER)
    var header by mutableStateOf(was?.header.orEmpty())
    var prefix by mutableStateOf(was?.prefix.orEmpty())

    val will: ChatRules?
        get() = if (close) null else ChatRules(words(hosts).map(::hostOf).distinct(), ChatRules.Methods.filter { it in methods }, words(paths).distinct(), if (bearer) HEADER else header.trim(), if (bearer) BEARER else prefix, words(once).distinct())
    val wrong: ChatRules.Field? get() = will?.wrong
    val ready: Boolean get() = wrong == null && will != was

    private fun words(s: String) = s.split(Regex("\\s+")).filter { it.isNotEmpty() }

    /** An address may be pasted whole: only where it goes counts here. A port or a name before "@" stays in it, and is refused then. */
    private fun hostOf(s: String) = s.trim().substringAfter("://").substringBefore('/').lowercase()

    companion object {
        const val HEADER = "Authorization"
        const val BEARER = "Bearer "
    }
}

/** An item as it is being written. "secrets": what is typed for a kind, only of those that change; null: that one goes. */
class VaultForm(val entry: VaultEntry?) {
    private val side = entry?.sides?.first()
    var title by mutableStateOf(side?.text?.title.orEmpty())
    var account by mutableStateOf(side?.text?.account.orEmpty())
    var sites by mutableStateOf(side?.text?.sites.orEmpty().joinToString(" "))
    var tags by mutableStateOf(side?.text?.tags.orEmpty().joinToString(", "))
    var apps by mutableStateOf(side?.text?.apps.orEmpty())

    /** Typed to find an app to add. */
    var appSought by mutableStateOf("")
    val secrets = mutableStateMapOf<SecretKind, String?>()
    var rule by mutableStateOf(PasswordRule())

    fun has(kind: SecretKind) = side?.parts?.containsKey(kind) == true

    /** Whether the item will have it. */
    fun will(kind: SecretKind) = if (kind in secrets) !secrets[kind].isNullOrBlank() else has(kind)

    /** What was typed for a one-time code cannot be one. */
    val badCode: Boolean get() = secrets[SecretKind.Code].let { !it.isNullOrBlank() && Totp.read(it) == null }
    val ready: Boolean get() = title.isNotBlank() && !badCode

    fun draft(): VaultDraft {
        val changed = secrets.filter { (kind, text) -> has(kind) || !text.isNullOrBlank() }.mapValues { (kind, text) ->
            when {
                text.isNullOrBlank() -> null
                kind == SecretKind.Code -> Totp.read(text)?.let { VaultSecret(it.secret, it.digits, it.period) }
                else -> VaultSecret(text)
            }
        }
        // An empty field of a secret that is there means that it stays; only "remove" takes it away.
        return VaultDraft(entry?.item, side?.ver, title, account, sites.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }.map(::site), tags.split(',').map { it.trim() }.filter { it.isNotEmpty() }, changed.filterNot { (k, s) -> s == null && secrets[k] != null }, apps)
    }

    /** "shop.example.com" as an address. */
    private fun site(typed: String) = if ("://" in typed) typed else "https://$typed"
}
