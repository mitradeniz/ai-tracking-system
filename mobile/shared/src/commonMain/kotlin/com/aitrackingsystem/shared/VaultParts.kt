package com.aitrackingsystem.shared

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** Whether this phone can have a vault. */
enum class VaultAble {
    Ready,

    /** No fingerprint, or face that counts as safe, is set up. */
    NoFinger,

    /** The phone has nothing of the kind. */
    None,

    /** Its system cannot ask at each opening (Android before 36.1). */
    TooOld,
}

/**
 * The two keys that the vault has of its own on this phone: one opens, one lets a secret go for a request of a chat. Both are in
 * the phone's hardware, ask for the person, and end when a finger or face is added. docs/cloud/vault.md, "A phone's keys".
 */
interface VaultKeys {
    fun able(): VaultAble

    /** The keys are in software, which only a trial on an emulator or simulator allows: the screen says so. */
    val soft: Boolean

    /** Public halves (65 bytes); null: there are none. */
    fun openX963(): ByteArray?
    fun releaseX963(): ByteArray?

    /** Makes both in place of any there were, for the strong key "by" (its id). NoticeException VaultSoftKey: they would not be in hardware, and none was kept. */
    fun make(by: String)

    /** This phone's maker can vouch for keys, so another phone wants to see that. Not so an iPhone. */
    val proves: Boolean get() = false

    /** The certificates of the key that opens, or of the one that lets go; null: as for [PersonKey.chain]. */
    fun chain(use: ProvenKey): List<ByteArray>? = null

    /** With which certificates this app is signed (SHA-256, hex): the app on another Android phone has to be too. Null: unknown. */
    val signers: Set<String>? get() = null

    /** Asks the person, then one ECDH with the key that opens. NoticeException: they did not confirm. KeyGone: the key is of no use. */
    suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray

    /**
     * Asks the person once, then both keys do their part: the ECDH with the one that opens, and the other one signs what "payload" makes of
     * it (raw or DER). What is signed is made only then, as its time is short. The same exceptions as "agree".
     */
    suspend fun release(peerX963: ByteArray, what: Confirm, payload: (shared: ByteArray) -> ByteArray): ByteArray
    fun forget()
}

/** The key that signs for the vault: the phone's strong key. */
interface VaultSigner {
    /** Null: there is none that a computer let in. */
    val vaultJwk: Jwk?

    /** Its certificates, as in [PersonKey.chain]. */
    val vaultChain: List<ByteArray>? get() = null
    suspend fun vaultRecord(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope

    /** An envelope for the service. The everyday key brings it. */
    suspend fun vaultEnvelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm): Envelope
}

/** Where the closed copy is: a folder of the app that no backup takes. Unlike Prefs it says when something could not be written. */
interface VaultFiles {
    fun read(name: String): String?

    /** Whole or not at all. */
    fun write(name: String, text: String)

    /** One more line at the end. */
    fun add(name: String, line: String)
    fun delete(name: String)
    fun names(): List<String>
    fun clear()
}

/** What the phone notes beside the vault itself. Nothing of what is closed is in it. */
@Serializable
internal data class VaultNote(
    /** The place of the last change that was read from the hub. */
    val seq: Long = 0,
    /** Changes that the hub does not have yet, in their order. */
    val waits: List<Envelope> = emptyList(),
    /** When somebody read the vault with the recovery kit last, as far as the person was told, and what they were not told yet. */
    val kit: Long = 0,
    val kitNew: Long? = null,
    /** This phone used the kit itself: the next time the hub names is no news. */
    val kitMine: Boolean = false,
    /** A recovery put this phone in and was broken off before all was closed for it: the same page goes on with it. */
    val recovering: Boolean = false,
    /**
     * The vault for which this phone's keys were made in a recovery that was sent and whose outcome is not known: the hub may have taken it,
     * and then nobody else may be in. So they are not made anew, also not after the app was closed.
     */
    val sent: String? = null,
    /** The item with which the kit was tried. */
    val trial: String? = null,
    /** Phones that are out but were not lost: nothing has to be changed because of them. */
    val fine: List<String> = emptyList(),
    val broken: Boolean = false,
    val split: Boolean = false,
    /** Which files the lists are in: after two were joined, others than before, so that nothing is written over. */
    val turn: Int = 0,
    val aside: List<VaultAside> = emptyList(),
    /** What this phone said of itself to be let in by another one: until it is in, its keys are not made anew. */
    val asked: Envelope? = null,
    /** Answers that the service held back: each is told once, however often the service says it. */
    val held: List<HeldNote> = emptyList(),
)

/** "at": when this phone heard of it. "seen": the person has read it; it stays for a while, as the service says it again for hours. */
@Serializable
internal data class HeldNote(val req: String, val item: String?, val at: Long, val seen: Boolean = false)

/**
 * The list of who is in that this phone had before two were joined, with its changes: what was changed only there is still to be brought
 * over. "waits": of these changes those that no hub had.
 */
@Serializable
internal data class VaultAside(val turn: Int, val waits: List<Envelope>)

/** The kinds of secrets an item can have, one of each. */
enum class SecretKind(val word: String) { Password("password"), Code("totp"), Api("api"), Note("note") }

/**
 * What a list shows of an item. "changed": when one of its secrets was changed last. "chats": for which requests chats may ask with it; the
 * same as in the card, which only the service can open. Null: it is personal.
 */
data class VaultText(val title: String, val account: String = "", val sites: List<String> = emptyList(), val apps: List<String> = emptyList(), val tags: List<String> = emptyList(), val changed: Long = 0, val chats: ChatRules? = null) {
    internal fun json(): JsonObject = buildJsonObject {
        put("title", title)
        put("account", account)
        for ((name, list) in listOf("sites" to sites, "apps" to apps, "tags" to tags)) putJsonArray(name) { list.forEach { add(it) } }
        put("changed", changed)
        chats?.let { put("chats", it.json()) }
    }

    internal companion object {
        fun of(o: JsonObject): VaultText {
            fun list(name: String) = (o[name] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
            return VaultText(o.text("title").orEmpty(), o.text("account").orEmpty(), list("sites"), list("apps"), list("tags"), o.number("changed") ?: 0, ChatRules.of(o["chats"] as? JsonObject))
        }
    }
}

/** A password that was replaced, and when. */
data class OldSecret(val secret: String, val ended: Long)

/** One secret in clear: only while it is shown, or on its way to be closed. */
data class VaultSecret(val secret: String, val digits: Int = 6, val period: Int = 30, val at: Long = 0, val old: List<OldSecret> = emptyList()) {
    internal fun json(kind: String): JsonObject = buildJsonObject {
        put("secret", secret)
        if (kind == SecretKind.Code.word) {
            put("digits", digits)
            put("period", period)
        }
        put("at", at)
        if (old.isNotEmpty()) put("old", buildJsonArray { for (o in old) add(buildJsonObject { put("secret", o.secret); put("ended", o.ended) }) })
    }

    override fun toString() = "VaultSecret"

    internal companion object {
        const val OLD = 5
        fun of(o: JsonObject) = VaultSecret(
            o.text("secret").orEmpty(), o.number("digits")?.toInt() ?: 6, o.number("period")?.toInt() ?: 30, o.number("at") ?: 0,
            (o["old"] as? JsonArray).orEmpty().mapNotNull { e -> (e as? JsonObject)?.let { OldSecret(it.text("secret") ?: return@let null, it.number("ended") ?: 0) } },
        )
    }
}

/**
 * An item as the person wants it. "item", "ver": what it is a change of; null: a new one. "secrets" has only the kinds that change;
 * null: that one goes. "apps": which apps on Android it is for ([appIn]); null: as they are.
 */
data class VaultDraft(val item: String?, val ver: String?, val title: String, val account: String, val sites: List<String>, val tags: List<String>, val secrets: Map<SecretKind, VaultSecret?>, val apps: List<String>? = null)

/** What became of many that were taken in at once: together they are the first ones of what was given. "tooLong": the names of those that are more than an item holds; they are not in. */
data class TakenIn(val taken: Int, val tooLong: List<String>) {
    /** How many of what was given are done with. */
    val done: Int get() = taken + tooLong.size
    operator fun plus(more: TakenIn) = TakenIn(taken + more.taken, tooLong + more.tooLong)
}

/** The name of the site in an address, without its port; null: there is none. */
fun hostIn(site: String): String? = SITE.matchEntire(site.trim())?.groupValues?.get(1)?.lowercase()
private val SITE = Regex("https?://(?:[^/?#@\\\\]*@)?([A-Za-z0-9.-]+)(?::[0-9]*)?(?:[/?#].*)?", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

/**
 * An app on Android, as an item names it: "android://<SHA-512 of the certificate it is signed with, base64url>@<its package>". Google's
 * password manager writes the same, so what comes from there fits. Null: it is none. Written in one way, so that two can be compared.
 */
fun appIn(text: String): String? = APP.matchEntire(text.trim())?.let { m -> "android://${m.groupValues[1]}@${m.groupValues[2]}" }
private val APP = Regex("android://([A-Za-z0-9_-]{86})(?:==)?@([A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)+)/?")

fun packageIn(app: String): String = app.substringAfterLast('@')

/**
 * One of the bodies that count for an item. "parts": the kinds of its secrets with the id of each. "by": who wrote it. "open": the service
 * that is in now has a card for it, so chats may ask for requests with it, unless it is in conflict.
 */
data class VaultSide(val ver: String, val by: String, val at: Long, val text: VaultText, val parts: Map<SecretKind, String>, val open: Boolean = false)

/** "waits": it is only on this phone yet. "sides": more than one when two phones changed it at once. "deletedBy": who deleted it without knowing of the change. */
data class VaultEntry(val item: String, val sides: List<VaultSide>, val waits: Boolean, val deletedBy: String?, val history: List<VaultPast>, val trial: Boolean) {
    val text: VaultText get() = sides.first().text
    val conflict: Boolean get() = sides.size > 1
}

/** A phone of the vault. "at": when it came in. */
data class VaultPhone(val kid: String, val own: Boolean, val proven: Boolean, val at: Long)

/** What a new phone says of itself, for the one that lets it in. "until": as long as the hub keeps it; null: that is not known any more. */
data class VaultAsked(val code: String, val until: Long?)

/**
 * The service saw a piece of an item's key in a site's answer: the chat got nothing of it, and the approval ended. All of one item that the
 * person has not read yet. "title": null while the vault is locked, or when this phone has no such item. "times": within 30 days, with those
 * that were read. "at": the last one.
 */
data class HeldBack(val item: String?, val title: String?, val times: Int, val at: Long, val reqs: Set<String>)

/** The phone that this one let in last, and the code to type on it. */
data class VaultLet(val kid: String, val at: Long, val code: String)

/** A phone that wants in, found by the code on its screen. "proven": its maker vouches for its keys, and that was checked. */
data class VaultGuest(val kid: String, val code: String, val proven: Boolean)

/**
 * Two lists of who is in that came after the same one: this phone's, and the hub's. "here", "there": the phones that are only in one of them,
 * and go out when they are joined. "changes": so many were made only here. "undone": so many items that this phone has were changed or deleted
 * at the hub by one that goes out; they come back beside what that one wrote. "service", "kit": the one there is goes out too.
 */
data class VaultSplit(val can: Can, val here: List<String> = emptyList(), val there: List<String> = emptyList(), val changes: Int = 0, val undone: Int = 0, val service: Boolean = false, val kit: Boolean = false) {
    enum class Can {
        Yes,

        /** The hub was not asked yet since the app was opened. */
        Unknown,

        /** This phone is not in the other list: one that is in both has to do it. */
        NotIn,

        /** A phone that is out in one list went on writing in the other: a hub does not take away what it has. */
        Late,
    }
}

/** The vault's service on a Mac. "at": when it came in. */
data class VaultService(val kid: String, val at: Long)

/** One secret on the screen until "until". */
data class VaultShown(val item: String, val part: String, val kind: SecretKind, val secret: VaultSecret, val until: Long) {
    override fun toString() = "VaultShown"
}

/** A recovery kit that has to be saved now: this is the only time it is there. */
data class FreshKit(val words: List<String>, val text: String, val kid: String) {
    /** Tells its file from those of other kits, and says nothing of it. */
    val mark: String get() = Sha256.digest(text.encodeToByteArray()).copyOf(3).joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

    override fun toString() = "FreshKit"
}

/**
 * What a kit opened, before anything is changed. "at", "by": the last change, for the person to say whether that is the last thing they
 * did. "inside": this phone is in already, and goes on with what was broken off. "unsent": changes of this very phone that the hub
 * never took and that go with its old keys.
 */
data class FoundVault(val vault: String, val kitAt: Long, val items: Int, val at: Long?, val by: String?, val phones: List<VaultPhone>, val inside: Boolean, val unsent: Int)

/** How the vault stands with the hub. */
enum class VaultHub {
    /** Not asked yet, or not reached the last time. */
    Unreached, Same,

    /** The hub is an older one without vaults: it is on this phone alone. */
    Old,

    /** The hub has no more room for it. */
    Full,

    /** The hub does not give this phone the vault: another phone may have taken it out. Only the hub says so. */
    Refused,
}

data class VaultView(
    val stage: Stage = Stage.Loading,
    val able: VaultAble = VaultAble.Ready,
    /** The key that signs is there, and a computer let it in. */
    val signer: Boolean = false,
    /** That key was in this vault before, or stands in it with keys that ended: it never comes back, another one has to be made first. */
    val signerUsed: Boolean = false,
    /** A recovery was sent from this phone and nobody knows yet whether it arrived: the same page and words go on with it. */
    val unsure: Boolean = false,
    /** Of keys that are not in hardware (an emulator): made for trying, and said on the screen. */
    val soft: Boolean = false,
    val open: Boolean = false,
    /** Sorted by title; empty while it is locked. */
    val items: List<VaultEntry> = emptyList(),
    /** Of these the few that the person used last on this phone, the last one first; empty while it is locked. */
    val recent: List<VaultEntry> = emptyList(),
    val count: Int = 0,
    val phones: List<VaultPhone> = emptyList(),
    val service: VaultService? = null,
    /** The vault's own code, typed at the service: so that it cannot be led into another vault. */
    val code: String = "",
    /** What chats ask for now, the oldest first: also while it is locked. */
    val asks: List<VaultAsk> = emptyList(),
    /** What the person's browser on the Mac asks for now, the oldest first: also while it is locked. */
    val browser: List<BrowserAsk> = emptyList(),
    /** One of these offers, opened. */
    val offered: OpenOffer? = null,
    /** Requests that were here and wait no more (their ids). */
    val settled: Set<String> = emptySet(),
    val said: VaultSaid? = null,
    /** When the kit was tried; null: not yet. */
    val tried: Long? = null,
    /** Changes that the hub does not have yet. "again": they have to be closed anew first, which asks the person. */
    val waiting: Int = 0,
    val again: Boolean = false,
    /** How many items are closed anew then, as the person is asked: one that was changed twice is one, one that came and went is none. */
    val anew: Int = 0,
    /** Of these, changes from before two lists were joined that this phone cannot open. */
    val stuck: Int = 0,
    /** Changes that would be lost if another vault, or this one anew, came onto this phone. */
    val unsent: Int = 0,
    /** On a new phone: it waits to be let in. On one that is in: the phone that was found. */
    val asked: VaultAsked? = null,
    val guest: VaultGuest? = null,
    val let: VaultLet? = null,
    /** Only at the stage Split. */
    val split: VaultSplit? = null,
    /** Items that somebody who is in cannot open yet, and this phone can close for them. "needsKit": it can open none itself, and needs the kit once more. */
    val unclosed: Int = 0,
    val needsKit: Boolean = false,
    /** Of these a secret was closed for others only: another phone opens it, or the page from then. */
    val shut: List<VaultEntry> = emptyList(),
    /** The phones of which something is missing. */
    val missing: List<String> = emptyList(),
    val last: VaultPast? = null,
    val hub: VaultHub = VaultHub.Unreached,
    /** Somebody read the vault with the recovery kit, and it was not this phone. */
    val kitUsed: Long? = null,
    /** Answers that were held back and that the person has not read of: also while it is locked, then without a name. */
    val held: List<HeldBack> = emptyList(),
    /** Phones that are out and may have been lost, and what they could open that was not changed since. */
    val lost: List<String> = emptyList(),
    val toChange: List<VaultEntry> = emptyList(),
    val shown: VaultShown? = null,
    val fresh: FreshKit? = null,
    val found: FoundVault? = null,
    val busy: Boolean = false,
    val problem: Say? = null,
    /** Null: there is room at the hub. */
    val full: VaultFull? = null,
) {
    enum class Stage {
        Loading,

        /** There is none on this phone. */
        None,

        /** The recovery was not tried yet: nothing but the trial is kept. */
        Setup,
        Ready,

        /** Something is missing in the history: it goes on, with a warning. */
        Behind,

        /** Two rosters after the same one: nothing is changed until they are joined. */
        Split,

        /** This phone is no member any more, or its keys ended. */
        Out,
    }

    /** All that waits for the person's yes, chats' and the browser's, with when it was asked. */
    val wanted: Map<String, Long> get() = asks.associate { it.question.req to it.question.at } + browser.associate { it.req to it.at }

    /** Whether an item can be written. */
    val writes: Boolean get() = open && (stage == Stage.Ready || stage == Stage.Behind)
}

/** How full the vault is at the hub. "room": deleting items makes room; else it is its history, which only grows. */
data class VaultFull(val percent: Int, val room: Boolean)

/** Said from 80 % of what the hub takes on (docs/cloud/vault.md); null: there is room. "bytes": of the items; "records": of the history. */
fun fullOf(items: Int, bytes: Long, rosters: Int, changes: Int, records: Long): VaultFull? {
    val things = maxOf(items * 100L / 1_000, bytes * 100 / (32L shl 20))
    val history = maxOf(rosters * 100L / 500, changes * 100L / 20_000, records * 100 / (16L shl 20))
    return maxOf(things, history).takeIf { it >= 80 }?.let { VaultFull(it.toInt().coerceAtMost(100), things >= history) }
}

/** Letters as a search compares them: a Turkish "İ" or "ı" is found by "i", "ş" by "s", whatever the keyboard. */
internal fun searchable(s: String): String = buildString {
    for (c in s) when (c) {
        'İ', 'I', 'ı' -> append('i')
        else -> append(when (val l = c.lowercaseChar()) { 'ş' -> 's'; 'ğ' -> 'g'; 'ü', 'û' -> 'u'; 'ö' -> 'o'; 'ç' -> 'c'; 'â' -> 'a'; 'î' -> 'i'; else -> l })
    }
}

/** The items in which every word that was typed is found. */
fun List<VaultEntry>.search(typed: String): List<VaultEntry> {
    val words = searchable(typed).split(' ').filter { it.isNotEmpty() }
    return if (words.isEmpty()) this else filter { e ->
        val all = e.sides.joinToString("\n") { s -> searchable((listOf(s.text.title, s.text.account) + s.text.sites + s.text.tags).joinToString("\n")) }
        words.all { it in all }
    }
}
