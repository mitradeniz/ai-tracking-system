package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * The person's own browser on the Mac (docs/cloud/vault.md, "Filling in the Mac's browser"): what goes into one sign-in form, and a new
 * password that is to be kept. The service passes on the page's address and knows of no item; which one fits is looked up here.
 */

/**
 * What the browser asks for. "req": the question's hash, worked out here. "host": the page's own, as the browser says it. "code": what
 * browser and phone both show; it is made of the whole question, so nobody can choose it.
 */
sealed interface BrowserAsk {
    val req: String
    val from: String
    val host: String
    val at: Long
    val until: Long
    val code: String get() = codeOfHash(Base64Url.decode(req)).take(4)

    /** Where an item has to belong to: exactly there. */
    val place: FillPlace.Site get() = FillPlace.Site(host, "")

    /** A form that wants to be filled in. "epk": what the answer is closed for, and nothing else is. */
    data class Form(override val req: String, override val from: String, override val host: String, override val at: Long, override val until: Long, val epk: Jwk) : BrowserAsk

    /** A password that the person typed there. Closed: also which account it is for. */
    data class Offer(override val req: String, override val from: String, override val host: String, override val at: Long, override val until: Long, val box: Box) : BrowserAsk

    companion object {
        private const val FORM_MS = 2 * 60_000L
        private const val OFFER_MS = 10 * 60_000L
        private val NAMES = "v vault roster use host at until".split(' ').toSet()

        /** Null for anything that is not wholly understood, as for a request of a chat: such a one is never shown. */
        internal fun form(text: String, vault: String, from: String, now: Long): Form? {
            val o = read(text, "fill", NAMES + "epk", vault, now, FORM_MS) ?: return null
            return Form(vaultHash(text), from, o.text("host")!!, o.number("at")!!, o.number("until")!!, keyIn(o["epk"]) ?: return null)
        }

        internal fun offer(text: String, box: Box, vault: String, from: String, now: Long): Offer? {
            val o = read(text, "save", NAMES, vault, now, OFFER_MS) ?: return null
            return Offer(vaultHash(text), from, o.text("host")!!, o.number("at")!!, o.number("until")!!, box)
        }

        private fun read(text: String, use: String, names: Set<String>, vault: String, now: Long, most: Long): JsonObject? {
            val o = (if (text.length <= VaultLimits.TEXT_CHARS) Payload.read(text) else null) ?: return null
            if (o.keys != names || o.number("v") != 1L || o.text("use") != use || o.text("vault") != vault || (o.number("roster") ?: 0) < 1 || o.text("host")?.let(::isHost) != true) return null
            val (at, until) = (o.number("at") ?: return null) to (o.number("until") ?: return null)
            return o.takeIf { at <= now + Protocol.CLOCK_SKEW_MS && until > now && until > at && until - at <= most }
        }
    }
}

/** What goes into a form, or came out of one. "code": the one-time code of the moment; what makes these codes has no place here. */
internal class Login(val account: String, val secret: String, val code: String? = null) {
    /** Text of one line each, as a form's fields take it; the service takes nothing else. */
    val fits: Boolean get() = isLine(account, 200) && secret.isNotEmpty() && isLine(secret, 1000) && (code == null || code.length in 4..12 && code.all { it in '0'..'9' })

    fun json(): JsonObject = buildJsonObject {
        put("account", account)
        put("secret", secret)
        code?.let { put("code", it) }
    }

    override fun toString() = "Login"

    companion object {
        private fun isLine(t: String, most: Int) = t.length <= most && t.none { it.isISOControl() }

        /** Of an offer: no code is in it, and nothing in the account that the person would not see as it is. */
        fun of(o: JsonObject?): Login? = if (o == null || o.keys != setOf("account", "secret")) null else Login(o.text("account")?.trim() ?: return null, o.text("secret") ?: return null).takeIf { it.fits && seenText(it.account) == it.account }
    }
}

/** An offer that the person opened: which account it is for. The password itself is in no view. */
data class OpenOffer(val req: String, val account: String)
