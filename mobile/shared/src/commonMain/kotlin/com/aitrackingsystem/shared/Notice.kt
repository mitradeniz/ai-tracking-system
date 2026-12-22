package com.aitrackingsystem.shared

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

    /** The computer has not answered. */
    NoAnswer,

    /** The computer did it. */
    Done,

    /** The computer did not; "detail": why, in its words. */
    Failed,
}

/** Stops what was asked, with what to tell the person. */
class NoticeException(val say: Say) : Exception(say.name)
