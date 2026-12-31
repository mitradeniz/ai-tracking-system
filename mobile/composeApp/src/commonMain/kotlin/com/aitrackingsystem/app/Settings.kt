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
    var look by mutableStateOf(startLook())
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

    fun choose(look: LookChoice) {
        this.look = look
        prefs.set("look", look.saved)
    }

    /**
     * A phone that is new to the app goes with the phone's own light and dark. One that was in use before there was that choice stays as it
     * was, dark, also when nobody ever chose a look on it. Decided once and written down: a new phone has been used, too, the next time.
     */
    private fun startLook(): LookChoice {
        // A name this version does not know was the dark one before as well.
        prefs.get("look")?.let { kept -> return LookChoice.entries.find { it.saved == kept } ?: LookChoice.Dark }
        return (if (USED.any { prefs.get(it) != null }) LookChoice.Dark else LookChoice.Phone).also { prefs.set("look", it.saved) }
    }

    fun speak(language: String?) {
        this.language = language
        prefs.set("language", language)
    }

    companion object {
        /** Each of these is kept only after somebody did something with the app: paired it, or answered or chose something. */
        private val USED = listOf("hub", "active", "trust", "alerts", "alerts.asked", "quiet", "language")

        /** The languages the app has, each named in itself. */
        val Languages = mapOf("tr" to "Türkçe", "en" to "English")
    }
}
