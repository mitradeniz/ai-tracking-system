package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonObject

/** Whether this phone can ask for its person when a key signs. */
enum class Biometry {
    Ready,

    /** The phone could, but no fingerprint (or face it counts as safe) is set up. */
    NotSetUp,

    /** The phone has nothing for it that Android counts as safe enough to guard a key. */
    None,
}

/** What the person is asked to confirm: the phone's own dialog says it, next to the fingerprint. */
sealed interface Confirm {
    /** The key is new: it signs which encryption key the phone has. */
    data object SetUp : Confirm

    /** The hub's session of this key: once, then not again for hours. What it is for is asked next. */
    data object SignIn : Confirm

    /**
     * An option that gives a chat a right: where, to whom, which sort of right, and exactly what the card shows.
     * "option" null: plain approval, which has no words of the chat's.
     */
    data class Answer(val project: String, val chat: String?, val task: String, val need: Need?, val question: String?, val detail: String?, val option: String?) : Confirm

    /**
     * A message to a project's manager that is to count like one written at the computer. "text" and the number of "images" are
     * all of what goes. "change": it takes the place of one the manager has not answered.
     */
    data class Message(val project: String, val text: String, val images: Int, val change: Boolean) : Confirm

    /**
     * How much a chat may do from its next run on, and what it may do now. "chat": its name, and its id when that is another word:
     * two chats may have the same name.
     */
    data class Access(val project: String, val chat: String, val from: com.aitrackingsystem.shared.Access, val to: com.aitrackingsystem.shared.Access) : Confirm

    /** What a chat prepared: "project" as it is named, and the computer that will do it. "approve" false: it is declined, and nothing is done. */
    data class Request(val project: String, val request: ChatRequest, val approve: Boolean) : Confirm

    /** "strong": it says that it asks for its person at each signature. What is signed passes that on, of a computer too. */
    data class LetIn(val name: String, val code: String, val computer: Boolean, val strong: Boolean) : Confirm

    /** "name" null: no device this phone trusts has vouched for it, so nothing is known of it but its code. */
    data class TakeOut(val name: String?, val code: String, val computer: Boolean, val along: List<DeviceView> = emptyList(), val stranded: Boolean = false) : Confirm

    /** All that the hub has of a project goes, for every device. "id": the hub's word for one whose name this phone never saw; null: not even that is shown. */
    data class RemoveProject(val name: String?, val id: String?) : Confirm

    /**
     * What the vault does with one of the keys that ask (docs/cloud/vault.md). "title": of the one item it is about; "count": how many
     * items, when they are several, or how many requests; "names": the phones that go. "where": method and address of a request.
     */
    data class Vault(val step: VaultStep, val title: String? = null, val count: Int = 0, val names: List<String> = emptyList(), val where: String? = null, val code: String? = null) : Confirm

    /** The key takes itself out, and with it the devices it let in. */
    data class TurnOff(val along: List<DeviceView> = emptyList()) : Confirm
}

enum class VaultStep {
    /** A new vault: this phone and its recovery kit. */
    Make,

    /** Opens the titles, for as long as the vault is not locked. */
    Unlock,

    /** Opens one secret: to show it, or to keep the password that a new one takes the place of. */
    Show, Keep,

    /** Opens one secret for the clipboard, without showing it. */
    Copy,

    /** Opens one password for the form of a page or an app. */
    Fill,

    /** Signs a change: an item as it is from now on, one that is deleted, or which of two that were changed at once counts. */
    Save, Delete, Choose,

    /** Signs many new items at once, from the file of another password manager. */
    TakeIn,

    /** The item with which the recovery kit is tried, and that the kit opened it. */
    Trial, Tried,

    /** Opens all secrets, to close them for a new kit too; and signs them closed for whoever is in now. */
    OpenAll, CloseAll,

    /** A roster: with a new kit, or without a phone. */
    NewKit, TakeOut,

    /** What waited to go out is closed anew, as who is in the vault has changed meanwhile. */
    Again,

    /** A roster: with the service on a Mac, or without it. */
    LetIn, ServiceOut,

    /** On a new phone: what it says of itself, for the one that lets it in. On that one: a roster with the new phone. */
    AskIn, LetPhone,

    /** A roster on top of two that came after the same one. */
    JoinLists,

    /** An item from which chats may ask for requests from now on, by these rules; or not any more. */
    OpenToChats, CloseToChats,

    /** Lets the secret of one item go for one request of a chat. */
    Approve,

    /** Opens one password for a form in the Mac's browser and signs that; before it, the secret that makes the one-time code, for the code of the moment. */
    FillBrowser, FillCode,

    /** Opens a new password that the browser offers. */
    OpenOffer,

    /** The service may take requests again. */
    ServiceOn,
}

/** What the person confirms with an answer, made from what the board says. */
fun ProjectView.confirm(w: Waiting, option: Choice) =
    Confirm.Answer(name, board?.chat(w.agent) ?: w.agent, w.task, w.need, w.question, w.detail, option.label.takeUnless { option.approve })

fun ProjectView.confirm(chat: BoardChat, from: Access, to: Access) = Confirm.Access(name, chat.called(), from, to)

/** A chat as it is named where its access is changed. */
fun BoardChat.called(): String = seenText(name).replace(Regex("\\s+"), " ").let { if (it.isEmpty() || it == id) id else "$it · $id" }

/** Where a screen starts a new line, besides "\n". */
private const val BREAKS = "\u000B\u000C\r\u0085\u2028\u2029"

/** Letters of Unicode that a screen shows nothing for, and that are not of the category "format". */
private val BLANK = listOf('\u034F'..'\u034F', '\u115F'..'\u1160', '\u17B4'..'\u17B5', '\u180B'..'\u180F', '\u2060'..'\u206F', '\u3164'..'\u3164', '\uFE00'..'\uFE0F', '\uFFA0'..'\uFFA0', '\uFFF0'..'\uFFF8')

/** The same for those that take two chars: signs of shorthand and of music, tags and more variation selectors. */
private val BLANK_FAR = listOf(0x1BCA0..0x1BCA3, 0x1D173..0x1D17A, 0xE0000..0xE0FFF)

/** Text or emoji: said only after a sign that has both looks. */
private fun choosesLook(before: Char?, next: Char?): Boolean = before != null &&
    (before.isLowSurrogate() || before.category == CharCategory.OTHER_SYMBOL || before.category == CharCategory.MATH_SYMBOL || before in "\u203C\u2049\u3030\u303D" || next == '\u20E3' && before in "0123456789#*")

/**
 * A text without what cannot be seen in it. Pasted words can carry such characters, turn what stands beside them around, or say
 * something to an AI that no person reads. What is signed is what was shown, so they go before both. Emoji and some scripts are
 * written with joiners and with a sign for their look: those stay where they do something. Every blank is a plain space, and
 * whatever starts a new line is a new line.
 */
fun seenText(s: String): String = buildString {
    var i = 0
    while (i < s.length) {
        val c = s[i++]
        val next = s.getOrNull(i)
        when {
            c.isHighSurrogate() -> if (next?.isLowSurrogate() == true) {
                i++
                val code = 0x10000 + ((c.code - 0xD800) shl 10) + (next.code - 0xDC00)
                if (BLANK_FAR.none { code in it }) append(c).append(next)
            }
            c.isLowSurrogate() -> {}
            c == '\n' || c == '\t' -> append(c)
            c in BREAKS -> if (c != '\r' || next != '\n') append('\n')
            c == '\u200C' || c == '\u200D' -> if (lastOrNull()?.let { it.code > 0x2FF && it != '\u200C' && it != '\u200D' } == true) append(c)
            c == '\uFE0E' || c == '\uFE0F' -> if (choosesLook(lastOrNull(), next)) append(c)
            c.isISOControl() || c.category == CharCategory.FORMAT || BLANK.any { c in it } -> {}
            c.category == CharCategory.SPACE_SEPARATOR || c == '\u2800' -> append(' ')
            else -> append(c)
        }
    }
}.trim()

/** The lines a screen makes of it by itself. */
internal fun linesOf(s: String): List<String> = s.replace("\r\n", "\n").split('\n', *BREAKS.toCharArray())

fun Newcomer.confirm() = Confirm.LetIn(name, code, computer, strong)

fun DeviceView.confirm() = Confirm.TakeOut(name.takeIf { known }, code, computer, along, stranded)

fun ProjectView.confirmRemoval() = Confirm.RemoveProject(name.ifEmpty { null }, shownId())

/** What the hub calls it, as far as it can be repeated: like a device's name it must not hold a code. */
fun ProjectView.shownId(): String? = hubName(id).takeIf { it != "device" }

/** The key does not work any more: the phone's fingerprints or faces have changed since it was made. */
class KeyGone : Exception("the key is not usable any more")

/**
 * The phone's second signing key: it asks for the person at every single signature, does not leave the phone, and
 * ends when the phone's fingerprints or faces change. docs/cloud/security.md calls such a key "strong".
 */
interface PersonKey {
    fun able(): Biometry

    /** Its public key (65 bytes); null: there is none. */
    fun publicKeyX963(): ByteArray?

    /** Makes a new one in place of any there was. */
    fun make()

    /** The certificates by which the phone's maker vouches for it, its own first; null: there are none (an iPhone, or a key from before that was asked for). */
    fun chain(): List<ByteArray>? = null

    /**
     * What does not fit into the dialog of "sign" is shown whole before it. On its own, because the time of what is signed runs
     * from when it is made: reading must not use it up. NoticeException: they went back.
     */
    suspend fun show(what: Confirm) {}

    /** Asks the person, then signs (raw or DER). NoticeException: they did not confirm. KeyGone: the key is of no use. */
    suspend fun sign(data: ByteArray, what: Confirm): ByteArray
    fun forget()
}

/** Signs what goes to the hub, with one of the phone's keys. */
interface HubSigner {
    val jwk: Jwk
    val kid: String

    /** It asks for the person at each signature. */
    val strong: Boolean

    /** "what": what the person is asked. A key that asks signs nothing without it. "uploads": it goes only after something large. */
    suspend fun envelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm? = null, uploads: Boolean = false): Envelope

    /** A record: a signed statement without an expiry. */
    suspend fun statement(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope
}

/** Signs envelopes with the key that asks for the person. */
class PersonSigner(private val key: PersonKey, private val crypto: DeviceCrypto) : HubSigner {
    override val jwk: Jwk = jwkOf(key.publicKeyX963() ?: throw KeyGone())
    override val kid: String = deviceId(jwk)
    override val strong = true
    val code: String = deviceCode(jwk)

    override suspend fun envelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm?, uploads: Boolean): Envelope =
        // The time runs while the person reads and confirms.
        signed(Protocol.CONTEXT, envelopePayload(crypto, typ, aud, body, now, if (uploads) Protocol.MAX_VALIDITY_MS else READING_MS), requireNotNull(what) { "the person is not told what this signs" })

    override suspend fun statement(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope = signed(Protocol.RECORD_CONTEXT, recordPayload(typ, body, now), what)

    private suspend fun signed(context: String, payload: String, what: Confirm): Envelope =
        Envelope(kid = kid, payload = payload, sig = signatureText(key.sign((context + payload).encodeToByteArray(), what)))

    private companion object {
        const val READING_MS = 120_000L
    }
}
