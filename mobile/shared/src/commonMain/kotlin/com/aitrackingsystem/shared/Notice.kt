package com.aitrackingsystem.shared

/**
 * Something to tell the person. The screens say it in the phone's language; "detail" is somebody else's words. "of": what the person
 * asked for that it is about, so that it does not pass for the answer to something else. "late": it came after the app had stopped
 * waiting for it.
 */
data class Notice(val say: Say, val detail: String? = null, val of: Earlier? = null, val late: Boolean = false) {
    /** It went as the person wanted. */
    val good: Boolean get() = say == Say.Done || say == Say.InfoDone || say == Say.AccessSet || say == Say.RequestApproved || say == Say.RequestDeclined || say == Say.Sent || say == Say.Shown || say == Say.DeviceIn || say == Say.DeviceOut || say == Say.ProjectOut
}

/** What the person asked for, where ("project" as it is shown; empty: it has no name yet; for a device its name), and when. */
data class Earlier(val action: String, val project: String, val task: String?, val at: Long)

/** As many notices as stand on the screen at once. */
const val MAX_NOTICES = 3

/**
 * One more notice. It takes the place of the one about the same thing only: "done" for one command must not cover that nothing is
 * known of another. When there are too many, one that says that all went well goes first, be it the new one.
 */
internal fun List<Notice>.with(n: Notice): List<Notice> {
    val all = filter { it.of != n.of } + n
    return if (all.size <= MAX_NOTICES) all else all - (all.firstOrNull { it.good } ?: all.first())
}

enum class Say {
    /** The hub's address is not https. */
    HttpsOnly,

    /** What was typed is not a device's code. */
    NotACode,

    /** The phone's own code was typed where the computer's goes. */
    OwnCode,

    /** Approved, but no computer on the hub has the code that was typed. */
    UnknownComputer,

    /** The hub does not take this phone's key any more. */
    Revoked,
    Unreachable,

    /** Too many requests from this network, the computer's too: it is tried again by itself. */
    HubBusy,

    /** The hub refused. What it says about it is not shown: those would be somebody else's words in the app's own place. */
    HubRefused,

    /** The hub says that it did not take a command. Only the computer could say that it was not done, and it has said nothing. */
    NotTaken,

    /**
     * Something signed about a device went to the hub, which refused it or broke off. The signature may count all the same: it has no
     * end, and the computers take it from whoever brings it.
     */
    DevicesUnsure,

    /** The hub has too much to do, or a fault of its own: it may take it in a while. */
    HubLater,

    /** The hub took no device out: none that can approve others would be left. */
    NobodyLeft,

    /** The hub refused, because this phone's clock is wrong: UiState.clock says how. */
    ClockWrong,

    /** Not sent: there is no connection to the hub, or the computer is off. */
    NotSent,

    /** No computer publishes this project yet. */
    NoComputer,

    /** The computer's encryption key has not come yet. */
    NotReady,
    TooLong,
    ImageTooLarge,

    /** More than MAX_IMAGES in a message. */
    TooManyImages,

    /** Not an image this phone can read, and so none it can clean. */
    NotAnImage,

    /** The chat is on a computer that this phone does not believe. */
    OtherComputer,

    /** The computer has not answered: whether it did it is not known. */
    NoAnswer,

    /** The same for a message to the manager, which is still in its field. */
    MessageUnknown,

    /** Why the computer did not do it, as its result says. */
    Gone, Busy, Elsewhere, Refused, Strong, Invalid,

    /** The window is not in front: macOS asks on the computer's screen whether the app may control the terminal, or was told that it may not. */
    MacAsks, MacRefused,

    /** The key that asks for the person: they did not confirm, so nothing was sent. */
    NotConfirmed,

    /** It was to be signed by the key that asks for the person, and there is none that a computer let in. Nothing was sent. */
    NoFingerKey,

    /** The images took longer than what was signed for them holds: the message was not sent. */
    TooSlow,

    /** Too many wrong fingerprints: the phone takes none for now. */
    FingerLocked,

    /** The phone's fingerprints changed since the key was made: it is of no use any more. */
    KeyGone,

    /** The phone's key store did not do it. */
    KeyFailed,

    /** The hub let the device in, or took it out; computers follow when they hear of it. */
    DeviceIn,
    DeviceOut,

    /** The hub deleted the project. */
    ProjectOut,

    /** The hub deleted nothing: a computer that is still let in has something in this project. */
    ProjectShared,

    /** The hub is an older one that cannot do this. */
    HubOld,

    /** A computer took the key out. */
    KeyTakenOut,

    /** No device that waits on the hub has the code that was typed. */
    NoSuchDevice,

    /** It came to the computer too late (it was asleep), and was not done. */
    Expired,

    /** The chat got what was written. */
    Sent,

    /** The chat's window is in front, on the computer. */
    Shown,

    /** The chat has the access that was picked, from its next run on. */
    AccessSet,

    /** What the chat prepared was approved, and the computer did it. */
    RequestApproved,

    /** It was declined, and nothing was done. */
    RequestDeclined,

    /** It was decided at another place, or is something else than what was shown: nothing was done. */
    RequestGone,

    /** There is no such chat any more, so its access was not changed. */
    ChatGone,

    /** What the project is made of was collected again. */
    InfoDone,

    /** It was collected a moment ago, or another project's is being collected. */
    InfoBusy,

    /** Another computer manages the project now. */
    InfoElsewhere,

    /** Why it was not collected: there is no code folder, that one holds far more than a project, it took too long, or something else. */
    InfoNoFolder, InfoTooWide, InfoSlow, InfoFailed,

    /** The computer has not answered: a new date says that it was collected all the same. */
    InfoNoAnswer,

    /** The vault: the phone keeps its keys in software, so there is none on it. */
    VaultSoftKey,

    /** It is locked, or was locked meanwhile. */
    VaultLocked,

    /** There is no key that asks for the person on this phone that a computer has let in: it signs for the vault. */
    VaultNoSigner,

    /** The key that signs was in this vault before, with other keys beside it: it needs to be made anew first. */
    VaultSignerUsed,

    /** The item was changed meanwhile, or who is in the vault: nothing was done, and it is there to be looked at. */
    VaultChanged,

    /** Something of the vault did not open or did not fit, though it should have. */
    VaultBroken,

    /** The phone could not write it down. */
    VaultNotKept,
    VaultWordsGone,
    VaultThere,
    VaultUnsure,

    /** More than an item holds. */
    VaultTooLong,

    /** More items than a vault holds. */
    VaultNoRoom,

    /** What was opened is no recovery kit; or the words do not open it. */
    VaultNoKit, VaultWrongWords,

    /** The kit is not that of this vault any more, or of another vault. */
    VaultOldKit,

    /** The hub's history is older than the kit: something is missing in it. */
    VaultOldHistory,

    /** The phone has not enough free memory to open the kit. */
    VaultNoMemory,

    /** Nobody with this code wants into the vault now. */
    VaultNoJoin,

    /** The service was taken out of this vault before: with the same keys it does not come back. */
    VaultServiceOut,

    /** No phone with this code wants into the vault now; or it is in, or was in with the same keys, which never come back; or five are in. */
    VaultNoPhone, VaultPhoneIn, VaultPhonesFull,

    /** That phone is in, with just these keys: only the code of the vault is still to be typed on it. */
    VaultPhoneThere,

    /** What another Android phone brought to show where its keys are does not hold; or this one has nothing of the kind to show. */
    VaultProofBad, VaultNoProof,

    /** On the new phone: no other one has let it in yet; or the code that was typed is not that of the vault it was let into. */
    VaultNotLetIn, VaultOtherVault,

    /** While this phone waited to be let in, another one did that: only the vault's code is missing. */
    VaultIsIn,

    /** Two lists of who is in cannot be joined by this phone. */
    VaultNotJoined,

    /** What chats may ask for with an item cannot be so. */
    VaultRules,

    /** Another item that is open to chats has this title. */
    VaultSameTitle,

    /** A request that was answered elsewhere, ran out, or does not fit any more. */
    VaultAskGone,

    /** The item's account or password is no single line, or longer than a form takes. */
    VaultNotForForm,

    /** The service on the Mac did not take the answer; or nothing was heard of it. */
    VaultAskRefused, VaultServiceSilent,

    /** The computer did it. */
    Done,

    /** The computer did not; "detail": why, in its words. */
    Failed,
}

/** What to say when the computer did it. */
internal fun doneSay(action: String): Say = when (action) {
    REFRESH -> Say.InfoDone
    APPROVE -> Say.RequestApproved
    DECLINE -> Say.RequestDeclined
    else -> Say.Done
}

/** The two answers to a request, as the notices name them; both go as "request.decide". */
const val APPROVE = "request.approve"
const val DECLINE = "request.decline"

/** Why a command was not done: in the phone's language when the computer named a reason this version knows, else in its words. */
fun refusal(r: CommandResult, action: String? = null): Notice = (if (action == REFRESH) infoRefusal(codeOf(r)) else null)?.let { Notice(it) } ?: when (codeOf(r)) {
    "gone" -> Notice(if (action == APPROVE || action == DECLINE) Say.RequestGone else Say.Gone)
    "busy" -> Notice(Say.Busy)
    "elsewhere" -> Notice(Say.Elsewhere)
    // The computer has no code of its own for it (packages/server/src/cloud/node.ts).
    "refused" -> Notice(if (r.detail == "refused: expired") Say.Expired else Say.Refused)
    "strong" -> Notice(Say.Strong)
    "invalid" -> Notice(Say.Invalid)
    "macAsks" -> Notice(Say.MacAsks)
    "macRefused" -> Notice(Say.MacRefused)
    else -> Notice(Say.Failed, r.detail.ifBlank { null })
}

/** Stops what was asked, with what to tell the person. */
class NoticeException(val say: Say) : Exception(say.name)
