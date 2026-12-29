package com.aitrackingsystem.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.PasswordRule
import com.aitrackingsystem.shared.SecretKind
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
    enum class Page { List, Item, Form, About, Kit }

    var page by mutableStateOf(Page.List)
    var item by mutableStateOf<String?>(null)
    var form by mutableStateOf<VaultForm?>(null)
    var typed by mutableStateOf("")

    /** The page of a kit that was opened, and its words as they are typed. */
    var kitText by mutableStateOf<String?>(null)
    var kitWords by mutableStateOf("")
    private var touchedAt = 0L

    /** Whether there is something here that must not stay for long. */
    val holds: Boolean get() = form != null || kitText != null || kitWords.isNotEmpty()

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
        typed = ""
        forgetKit()
    }

    fun forgetKit() {
        kitText = null
        kitWords = ""
    }

    private companion object {
        const val KEPT = 5 * 60_000L
    }
}

/** An item as it is being written. "secrets": what is typed for a kind, only of those that change; null: that one goes. */
class VaultForm(val entry: VaultEntry?) {
    private val side = entry?.sides?.first()
    var title by mutableStateOf(side?.text?.title.orEmpty())
    var account by mutableStateOf(side?.text?.account.orEmpty())
    var sites by mutableStateOf(side?.text?.sites.orEmpty().joinToString(" "))
    var tags by mutableStateOf(side?.text?.tags.orEmpty().joinToString(", "))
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
        return VaultDraft(entry?.item, side?.ver, title, account, sites.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }.map(::site), tags.split(',').map { it.trim() }.filter { it.isNotEmpty() }, changed.filterNot { (k, s) -> s == null && secrets[k] != null })
    }

    /** "shop.example.com" as an address. */
    private fun site(typed: String) = if ("://" in typed) typed else "https://$typed"
}
