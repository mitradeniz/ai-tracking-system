package com.aitrackingsystem.shared

/** The phone's own small settings: the hub's address, its name, which computers it trusts. No keys. */
interface Prefs {
    fun get(key: String): String?
    fun set(key: String, value: String?)
}
