package com.aitrackingsystem.shared

/** Who keeps a key. */
enum class KeyPlace {
    /** Secure hardware of the phone: also somebody who controls the whole system can only use it there, not take it away. */
    Hardware,

    /** The system's software, or this app: whoever controls that can copy the key. */
    Software,

    /** The phone does not say. */
    Unknown,
}

/** "signs": what the phone sends is signed with; of its two keys for that the one kept worse. "opens": what is closed for the phone is opened with. */
data class KeyPlaces(val signs: KeyPlace, val opens: KeyPlace)
