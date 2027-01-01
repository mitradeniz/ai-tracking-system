package com.aitrackingsystem.app

import android.content.res.Configuration
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.UiState
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/** The look the person chose: what is kept, what follows the phone, and whether it can be read. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h1200dp-mdpi")
class LookTest {
    private class Kept(vararg of: Pair<String, String>) : Prefs {
        val all = mutableMapOf(*of)
        override fun get(key: String) = all[key]
        override fun set(key: String, value: String?) {
            if (value == null) all.remove(key) else all[key] = value
        }
    }

    @Test
    fun aNewPhoneFollowsAndStaysSoWhenItIsPaired() {
        val kept = Kept()
        assertEquals(LookChoice.Phone, Settings(kept).look)
        kept.all += listOf("hub" to "https://hub.example.com", "active" to "1")
        assertEquals(LookChoice.Phone, Settings(kept).look)
    }

    @Test
    fun aPhoneInUseKeepsItsLook() {
        for ((name, look) in mapOf("Ra" to LookChoice.Dark, "Holo" to LookChoice.Holo, "Liquid" to LookChoice.Liquid, "of a later version" to LookChoice.Dark)) {
            val kept = Kept("hub" to "https://hub.example.com", "look" to name)
            assertEquals(look, Settings(kept).look)
            assertEquals(name, kept.all["look"], "nothing is written over it")
        }
        // Nobody chose one: it was the dark one all the time.
        for (used in listOf("hub" to "https://hub.example.com", "alerts.asked" to "1", "language" to "tr")) {
            val kept = Kept(used)
            assertEquals(LookChoice.Dark, Settings(kept).look)
            // Also when what told it is gone.
            kept.all.remove(used.first)
            assertEquals(LookChoice.Dark, Settings(kept).look)
        }
    }

    @Test
    fun whatIsChosenIsThereTheNextTime() {
        for (choice in LookChoice.entries) {
            val kept = Kept()
            Settings(kept).choose(choice)
            assertEquals(choice, Settings(kept).look)
        }
    }

    @Test
    fun itGoesWithThePhoneOnlyWhenThatIsChosen() {
        val settings = Settings(Kept())
        var seen: Look? = null
        RuntimeEnvironment.setQualifiers("+notnight")
        val screen = Screen(Look.Holo) { ChosenLook(settings) { seen = Look.current } }
        fun turn(night: Boolean) {
            RuntimeEnvironment.setQualifiers(if (night) "+night" else "+notnight")
            screen.activity.window.decorView.dispatchConfigurationChanged(Configuration(RuntimeEnvironment.getApplication().resources.configuration))
        }
        assertEquals(Look.RaLight, seen)
        turn(night = true)
        screen.waitFor("dark") { seen == Look.Ra }
        turn(night = false)
        screen.waitFor("light") { seen == Look.RaLight }
        for ((choice, look) in mapOf(LookChoice.Dark to Look.Ra, LookChoice.Light to Look.RaLight, LookChoice.Holo to Look.Holo, LookChoice.Liquid to Look.Liquid)) {
            settings.choose(choice)
            for (night in listOf(true, false)) {
                turn(night)
                screen.nodes()
                screen.waitFor("$choice, night: $night") { seen == look }
            }
        }
        settings.choose(LookChoice.Phone)
        turn(night = true)
        screen.waitFor("dark again") { seen == Look.Ra }
    }

    @Test
    fun theSettingsLeadToTheChoice() {
        val settings = Settings(Kept("look" to "Ra"))
        var went = 0
        Screen(Look.Ra) { SettingsScreen(UiState(), noPhone(), settings, null, null, null, go = { if (it == Place.Look) went++ }) {} }.touch("Dark")
        assertEquals(1, went)
        val screen = Screen(Look.Ra) { LookScreen(settings) {} }
        for ((name, choice) in mapOf("Light" to LookChoice.Light, "As the phone is" to LookChoice.Phone, "Green" to LookChoice.Holo, "Liquid glass" to LookChoice.Liquid, "Dark" to LookChoice.Dark)) {
            screen.touch(name)
            assertEquals(choice, settings.look)
        }
    }

    @Test
    @Config(qualifiers = "tr-w320dp-h2400dp-mdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun theChoiceFitsInLargeType() {
        for (look in Look.entries) {
            val screen = Screen(look) { Large { LookScreen(Settings(Kept())) {} } }
            assertTrue(screen.texts().containsAll(listOf("Görünüm", "Telefona uy", "Açık", "Koyu", "Yeşil", "Sıvı cam")), "${screen.texts()}")
            screen.fits(320)
        }
    }

    /** 4.5 to 1 for every word, 3 to 1 for the dot, as WCAG 2.2 AA has it. */
    @Test
    fun everythingCanBeRead() {
        for (look in Look.entries) with(look.colors) {
            for ((ground, on) in mapOf("the ground" to bg, "a panel" to panel, "a sheet" to panel2, "the person's own words" to mine)) {
                for ((name, ink) in mapOf("text" to text, "strong" to strong, "soft" to soft, "warn" to warn, "bad" to bad, "barYou" to barYou)) {
                    assertTrue(contrast(ink, on) >= 4.5, "$look: $name on $ground: ${contrast(ink, on)}")
                }
            }
            assertTrue(contrast(ink, main) >= 4.5, "$look: a button")
            assertTrue(contrast(onBad, bad) >= 4.5, "$look: a button that ends something")
            assertTrue(contrast(onWarn, warn) >= 4.5, "$look: how much waits, on the bar")
            assertTrue(contrast(live, bg) >= 3 && contrast(live, panel) >= 3, "$look: what is connected")
            assertNotEquals(soft, live, "$look: what is connected does not look as if it were not")
        }
    }

    private fun contrast(a: Color, b: Color): Double {
        val (dark, light) = listOf(a.luminance() + 0.05, b.luminance() + 0.05).sorted()
        return light / dark
    }
}
