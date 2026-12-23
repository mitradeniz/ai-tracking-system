package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonPrimitive

/** Something to tell the person. The screens say it in the phone's language; "detail" is somebody else's words. */
data class Notice(val say: Say, val detail: String? = null)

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

    /** The hub refused; "detail": its words. */
    HubRefused,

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
fun refusal(r: CommandResult): Notice = when ((r.code as? JsonPrimitive)?.takeIf { it.isString }?.content) {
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
