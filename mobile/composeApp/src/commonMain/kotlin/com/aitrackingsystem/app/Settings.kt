package com.aitrackingsystem.app

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.Prefs

/** What the person chose for this phone; kept with the app's other small settings. */
@Stable
class Settings(private val prefs: Prefs) {
    var look by mutableStateOf(Look.entries.find { it.name == prefs.get("look") } ?: Look.Holo)
        private set

    /** "tr" or "en"; null: the phone's language. */
    var language by mutableStateOf(prefs.get("language")?.takeIf { it in Languages })
        private set

    fun choose(look: Look) {
        this.look = look
        prefs.set("look", look.name)
    }

    fun choose(language: String?) {
        this.language = language
        prefs.set("language", language)
    }

    companion object {
        /** The languages the app has, each named in itself. */
        val Languages = mapOf("tr" to "Türkçe", "en" to "English")
    }
}
