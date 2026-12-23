package com.aitrackingsystem.app

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Quiet

/** What the person chose for this phone; kept with the app's other small settings. */
@Stable
class Settings(private val prefs: Prefs) {
    var look by mutableStateOf(Look.entries.find { it.name == prefs.get("look") } ?: Look.Ra)
        private set

    /** "tr" or "en"; null: the phone's language. */
    var language by mutableStateOf(prefs.get("language")?.takeIf { it in Languages })
        private set

    /** To be told what waits while the app is closed. */
    var alerts by mutableStateOf(prefs.get("alerts") == "1")
        private set

    /** Whether the app has asked about that. It asks once. */
    var asked by mutableStateOf(prefs.get("alerts.asked") == "1")
        private set

    /** The hours without a sound; null: none. */
    var quiet by mutableStateOf(Quiet.of(prefs.get("quiet")))
        private set

    fun alerts(on: Boolean) {
        alerts = on
        prefs.set("alerts", if (on) "1" else null)
    }

    fun wasAsked() {
        asked = true
        prefs.set("alerts.asked", "1")
    }

    fun choose(quiet: Quiet?) {
        this.quiet = quiet
        prefs.set("quiet", quiet?.toString())
    }

    fun choose(look: Look) {
        this.look = look
        prefs.set("look", look.name)
    }

    fun speak(language: String?) {
        this.language = language
        prefs.set("language", language)
    }

    companion object {
        /** The languages the app has, each named in itself. */
        val Languages = mapOf("tr" to "Türkçe", "en" to "English")
    }
}
