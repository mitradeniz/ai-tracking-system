package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/*
 * A chat uses a secret (docs/cloud/vault.md): which requests an item that is open to chats takes, and what the vault's service on
 * a Mac asks the phone. The same rules as card.rs in the service's repository, tried on the same examples. Nothing is put right
 * here: what is not plainly one thing is refused, so that the phone shows, the card allows and the site gets the same.
 */

private val METHODS = listOf("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE")

/** Headers that say how a request is sent, or carry another sign-in: the key goes into none of them. */
private val NOT_FOR_KEYS = setOf("host", "connection", "content-length", "content-type", "transfer-encoding", "te", "trailer", "upgrade", "expect", "accept", "accept-encoding", "cookie")
private val LABEL = Regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
private val TOKEN = Regex("^[A-Za-z0-9-]{1,64}$")
private val TYPE = Regex("^[A-Za-z0-9/+.;= _-]{3,100}$")
private const val PLAIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~!$&'()*+,=:@"

/** A name in small letters with a dot in it. No address in numbers: whose that is, no certificate says as well. */
internal fun isHost(h: String): Boolean {
    val labels = h.split('.')
    return h.length <= 253 && labels.size > 1 && labels.all(LABEL::matches) && labels.last().let { l -> l.any { it in 'a'..'z' } && !l.startsWith("0x") }
}

private fun hex(c: Char?): Int? = when (c) {
    in '0'..'9' -> c!! - '0'
    in 'a'..'f' -> c!! - 'a' + 10
    in 'A'..'F' -> c!! - 'A' + 10
    else -> null
}

/** The byte that is written with "%" at this place; null: that is none. */
private fun escaped(s: String, at: Int): Int? = hex(s.getOrNull(at + 1))?.let { a -> hex(s.getOrNull(at + 2))?.let { a * 16 + it } }

/** All signs are among these, or are written with "%" and fit. */
private fun written(s: String, also: String, fits: (Int) -> Boolean): Boolean {
    var i = 0
    while (i < s.length) i += if (s[i] == '%') { if (escaped(s, i)?.let(fits) != true) return false else 3 } else if (s[i] in PLAIN || s[i] in also) 1 else return false
    return true
}

/** Written in one way only: no "..", no "//", and nothing behind "%" that would change where it goes, or that needs no "%": the person reads this path. */
internal fun isPath(p: String): Boolean = p.startsWith("/") && "//" !in p && p.split('/').none { it == "." || it == ".." } &&
    written(p, "/") { b -> b >= 0x20 && b != 0x7f && b.toChar().let { c -> c !in 'a'..'z' && c !in 'A'..'Z' && c !in '0'..'9' && c !in "/\\.%?#;-_~" } }

private fun isQuery(q: String): Boolean = written(q, "/?") { it >= 0x20 && it != 0x7f }

/** A path as a site that is not strict reads it, a char for each byte. */
private fun loosely(path: String): String = buildString {
    val p = path.trimEnd('/')
    var i = 0
    while (i < p.length) {
        val b = if (p[i] == '%') escaped(p, i) else null
        append((b?.toChar() ?: p[i]).let { if (it in 'A'..'Z') it.lowercaseChar() else it })
        i += if (b == null) 1 else 3
    }
}

/** Where a request goes. "path" has the query with it, just as it is sent and shown. */
data class AskTarget(val method: String, val host: String, val path: String) {
    internal val bare: String get() = path.substringBefore('?')

    internal companion object {
        fun of(method: String, host: String, path: String): AskTarget? =
            AskTarget(method, host, path).takeIf { method in METHODS && isHost(host) && isPath(it.bare) && isQuery(path.substringAfter('?', "")) && path.length <= 2048 }
    }
}

/**
 * For which requests chats may ask with an item: what the person sets, and what the card for the service says beside title, account and
 * the secret's id. A path that ends with "/" stands for all below it, any other for itself alone. "once": approved one at a time.
 */
data class ChatRules(val hosts: List<String>, val methods: List<String>, val paths: List<String>, val header: String, val prefix: String = "", val once: List<String> = emptyList()) {
    /** What is wrong with it; null: nothing. */
    val wrong: Field? get() {
        fun some(l: List<String>, fits: (String) -> Boolean) = l.size in 1..20 && l.all(fits)
        return when {
            !some(hosts, ::isHost) -> Field.Hosts
            !some(methods) { it in METHODS } -> Field.Methods
            !some(paths, ::isPath) -> Field.Paths
            once.isNotEmpty() && !some(once, ::isPath) -> Field.Once
            !TOKEN.matches(header) || header.lowercase() in NOT_FOR_KEYS -> Field.Header
            prefix.length > 32 || prefix.any { it !in ' '..'~' } -> Field.Prefix
            else -> null
        }
    }

    enum class Field { Hosts, Methods, Paths, Once, Header, Prefix }

    internal fun allows(t: AskTarget): Boolean = t.host in hosts && t.method in methods && paths.any { p -> if (p.endsWith("/")) t.bare.startsWith(p) else t.bare == p }

    /** Whether it may be approved for one time only. A path that a site may take for one of these counts as one: with "%", in other letters, with or without "/" at its end, and what is below it. */
    internal fun oneByOne(t: AskTarget): Boolean = t.method == "DELETE" || loosely(t.bare).let { path -> once.map(::loosely).any { path == it || path.startsWith("$it/") } }

    internal fun json(): JsonObject = buildJsonObject {
        for ((name, list) in listOf("hosts" to hosts, "methods" to methods, "paths" to paths)) putJsonArray(name) { list.forEach { add(it) } }
        put("header", header)
        if (prefix.isNotEmpty()) put("prefix", prefix)
        if (once.isNotEmpty()) putJsonArray("once") { once.forEach { add(it) } }
    }

    companion object {
        val Methods: List<String> = METHODS
        private val NAMES = setOf("hosts", "methods", "paths", "header", "prefix", "once")

        /** Null also for one with a name that is not known: it may be a limit that a newer version set. */
        internal fun of(o: JsonObject?): ChatRules? {
            if (o == null || !NAMES.containsAll(o.keys)) return null
            fun list(name: String): List<String>? = (o[name] as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null }
            val prefix = if ("prefix" in o) o.text("prefix") ?: return null else ""
            val once = if ("once" in o) list("once") ?: return null else emptyList()
            return ChatRules(list("hosts") ?: return null, list("methods") ?: return null, list("paths") ?: return null, o.text("header") ?: return null, prefix, once).takeIf { it.wrong == null }
        }
    }
}

/** A chat asks for an item by its title, so it needs one that the service can take. */
internal fun fitsCard(title: String): Boolean = title.length in 1..200

/** How often the very same request may be made, and in how many seconds after the approval. */
data class AskScope(val count: Long, val seconds: Long)

data class AskBody(val type: String, val text: String)

/**
 * A question of the vault's service. "req": its hash, worked out here, so that what is approved is what was shown. "project", "chat",
 * "task", "why" are only what the chat says of itself: cleaned, and shown apart. "from": the service, by its signature.
 */
data class VaultQuestion(
    val req: String, val from: String, val item: String, val ver: String, val part: String, val target: AskTarget, val body: AskBody?, val scope: AskScope,
    val project: String, val chat: String, val task: String, val why: String, val epk: Jwk, val at: Long, val until: Long,
) {
    internal companion object {
        private const val MOST_MS = 12 * 3_600_000L
        private const val BODY_BYTES = 8 * 1024
        private val NAMES = "v vault roster item ver part use host method path scope by why epk at until".split(' ').toSet()

        /** Null for anything that is not wholly understood, also for a question of another use: such a one is never shown. */
        fun of(text: String, vault: String, from: String, now: Long): VaultQuestion? {
            val o = (if (text.length <= VaultLimits.TEXT_CHARS) Payload.read(text) else null) ?: return null
            if (o.keys - "body" != NAMES || o.number("v") != 1L || o.text("use") != "api" || o.text("vault") != vault || (o.number("roster") ?: 0) < 1) return null
            val (item, ver, part) = listOf("item", "ver", "part").map { o.text(it) ?: return null }
            if (!isHex(item) || !isHash(ver) || !isHex(part)) return null
            val target = AskTarget.of(o.text("method") ?: return null, o.text("host") ?: return null, o.text("path") ?: return null) ?: return null
            val scope = (o["scope"] as? JsonObject)?.takeIf { it.keys == setOf("count", "seconds") }?.let { AskScope(it.number("count") ?: return null, it.number("seconds") ?: return null) } ?: return null
            if (scope.count !in 1..VaultLimits.SCOPE_COUNT || scope.seconds !in 1..VaultLimits.SCOPE_SECONDS) return null
            val body = if ("body" !in o) null else (o["body"] as? JsonObject)?.takeIf { it.keys == setOf("type", "text") }?.let { AskBody(it.text("type") ?: return null, it.text("text") ?: return null) } ?: return null
            if (body != null && (target.method !in listOf("POST", "PUT", "PATCH") || !TYPE.matches(body.type) || '/' !in body.type || body.text.encodeToByteArray().size > BODY_BYTES)) return null
            val by = (o["by"] as? JsonObject)?.takeIf { it.keys == setOf("project", "chat", "task") } ?: return null
            fun said(from: JsonObject, name: String, most: Int): String? = from.text(name)?.let(::seenText)?.let(::fewMarks)?.replace(Regex("\\s+"), " ")?.take(most)
            val (at, until) = (o.number("at") ?: return null) to (o.number("until") ?: return null)
            if (at > now + Protocol.CLOCK_SKEW_MS || until <= now || until <= at || until - at > MOST_MS) return null
            return VaultQuestion(
                vaultHash(text), from, item, ver, part, target, body, scope, said(by, "project", 80) ?: return null, said(by, "chat", 80) ?: return null, said(by, "task", 80) ?: return null,
                said(o, "why", 300) ?: return null, keyIn(o["epk"]) ?: return null, at, until,
            )
        }
    }
}

/** A sign that is drawn onto the letter before it. No script needs more than three on one letter; hundreds of them draw over the lines above. */
private fun Char.isMark() = category == CharCategory.NON_SPACING_MARK || category == CharCategory.ENCLOSING_MARK
private const val MARKS = 3

/** What a chat says, without the marks that would draw over what stands around it. */
internal fun fewMarks(s: String): String {
    var marks = 0
    return s.filter { c -> marks = if (c.isMark()) marks + 1 else 0; marks <= MARKS }
}

/** A blank that would push what comes after it out of sight. */
private val LONG_BLANK = Regex("[ \t\n]{4,}")
private fun String.fromRight() = any { it in '\u0590'..'\u08FF' || it in '\uFB1D'..'\uFDFF' || it in '\uFE70'..'\uFEFF' || it in '\uD802'..'\uD803' || it in '\uD83A'..'\uD83B' }

/**
 * A text letter for letter, with what cannot be seen in it named by its number: a request's body is a part of what is approved, so nothing
 * of it is left out and nothing turns the rest around. A long blank is given as what it is made of. Lines with letters that are written
 * from the right are held in the order in which they are sent: such a letter would change the places of the numbers after it.
 */
fun exactText(s: String): String = named(s).replace(LONG_BLANK) { m ->
    fun some(c: Char, name: String) = m.value.count { it == c }.takeIf { it > 0 }?.let { "$name \u00D7$it" }
    val lines = m.value.count { it == '\n' }
    if (lines <= 3 && m.value.length - lines <= 24) m.value
    else listOfNotNull(some('\n', "U+000A"), some(' ', "U+0020"), some('\t', "U+0009")).joinToString(", ", "\u27E8", "\u27E9") + if (lines > 0) "\n" else ""
}.split('\n').joinToString("\n") { if (it.fromRight()) "\u202D$it" else it }

private fun named(s: String): String = buildString {
    var i = 0
    var marks = 0
    while (i < s.length) {
        val far = s[i].isHighSurrogate() && s.getOrNull(i + 1)?.isLowSurrogate() == true
        val sign = s.substring(i, i + if (far) 2 else 1)
        i += sign.length
        marks = if (sign[0].isMark()) marks + 1 else 0
        if (marks <= MARKS && (sign == "\n" || sign == " " || seenText("a${sign}b") == "a${sign}b")) append(sign)
        else append("\u27E8U+").append((if (far) 0x10000 + ((sign[0].code - 0xD800) shl 10) + (sign[1].code - 0xDC00) else sign[0].code).toString(16).uppercase().padStart(4, '0')).append("\u27E9")
    }
}

/** What is to be said about a question, by this phone's own copy of the item. */
enum class AskState {
    /** The vault is locked: which account it is about, and whether it fits, is not known yet. */
    Locked,
    Fits,

    /** There is no such item any more, or it is not open to chats. */
    Closed,

    /** It is about a version of the item that this phone has not read yet. */
    Changed,

    /** It is not among the requests that the person allowed for this item. */
    Outside,
}

/** A question as the screen shows it. "title", "account": from this phone's own copy; null while the vault is locked. "single": it may be approved for one time only. */
data class VaultAsk(val question: VaultQuestion, val state: AskState, val title: String? = null, val account: String? = null, val single: Boolean = false)

/** What came of the last thing the person said to the service. */
data class VaultSaid(val what: What, val host: String? = null) {
    /** "Filled": it went to the browser. "Kept": the browser's new password is in the vault. "Ended": what the browser asked was answered elsewhere, taken back or ran out. */
    enum class What { Approved, Denied, Locked, Unlocked, Filled, Kept, Ended }
}
