package com.aitrackingsystem.shared

/**
 * Something to tell the person. The screens say it in the phone's language; "detail" is somebody else's words. "of": what it is
 * about, when the answer came after the app had stopped waiting for it: it must not pass for one to something else.
 */
data class Notice(val say: Say, val detail: String? = null, val of: Earlier? = null)

/** A command of this phone: what was asked, where ("project" as it is shown; empty: it has no name yet), and when. */
data class Earlier(val action: String, val project: String, val task: String?, val at: Long)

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

    /** The computer did it. */
    Done,

    /** The computer did not; "detail": why, in its words. */
    Failed,
}

/** Why a command was not done: in the phone's language when the computer named a reason this version knows, else in its words. */
fun refusal(r: CommandResult): Notice = when (codeOf(r)) {
    "gone" -> Notice(Say.Gone)
    "busy" -> Notice(Say.Busy)
    "elsewhere" -> Notice(Say.Elsewhere)
    // The computer has no code of its own for it (packages/server/src/cloud/node.ts).
    "refused" -> Notice(if (r.detail == "refused: expired") Say.Expired else Say.Refused)
    "strong" -> Notice(Say.Strong)
    "invalid" -> Notice(Say.Invalid)
    else -> Notice(Say.Failed, r.detail.ifBlank { null })
}

/** Stops what was asked, with what to tell the person. */
class NoticeException(val say: Say) : Exception(say.name)
