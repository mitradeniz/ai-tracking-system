package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.ComputerView
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.KeyPlace
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultModel
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The settings are short lines that say how it stands; everything there is to read and to change is one touch behind them. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "en-w360dp-h4000dp-mdpi")
class SettingsScreenTest {
    private class Kept(vararg of: Pair<String, String>) : Prefs {
        val all = mutableMapOf(*of)
        override fun get(key: String) = all[key]
        override fun set(key: String, value: String?) { if (value == null) all.remove(key) else all[key] = value }
    }

    private class Told(private val settings: Settings, override val allowed: Boolean = true, override val unrestricted: Boolean = true) : Alerts {
        val did = mutableListOf<String>()
        override val maker = true
        override fun turn(on: Boolean) = settings.alerts(on)
        override fun allow() { did += "allow" }
        override fun unrestrict() { did += "unrestrict" }
        override fun openMaker() { did += "maker" }
    }

    private class Looked(s: UiState) : Phone by noPhone() {
        override val vault: VaultModel? = null
        override val state = MutableStateFlow(s)
        override suspend fun watchPresence() = Unit
        override suspend fun watchVitals() = Unit
    }

    private val state = UiState(
        UiState.Stage.Ready, "https://hub.example.com", "Pixel", "PPPP-PPPP-PPPP-PPP1", link = Link.Live, strong = StrongView(StrongView.Stage.On, Biometry.Ready, "SSSS-SSSS-SSSS-SSS1"),
        computers = listOf(ComputerView("Mac mini", "MMMM-MMMM-MMMM-MMM1"), ComputerView("Tablet", "TTTT-TTTT-TTTT-TTT1")),
        devices = listOf(DeviceView("m", "Mac mini", "MMMM-MMMM-MMMM-MMM1", computer = true, strong = false)),
        projects = listOf(ProjectView("site", "Landing", BoardDoc(tasks = emptyList()), computerName = "Mac mini", on = true)),
    )
    private val settings = Settings(Kept("alerts" to "1", "alerts.asked" to "1", "look" to "Ra"))
    private val hardware = { KeyPlaces(KeyPlace.Hardware, KeyPlace.Hardware) }

    private fun lines(s: UiState = state, of: Settings = settings, alerts: Alerts? = Told(of), keys: () -> KeyPlaces = hardware, look: Look = Look.Ra) =
        Screen(look) { SettingsScreen(s, noPhone(), of, {}, alerts, keys) {} }

    /** By the words at the top of a page, not by the bar. */
    private fun Screen.back() = touch(nodes().first { n -> n.config.getOrNull(SemanticsProperties.Role) == Role.Button && n.children.any { c -> c.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == "Settings" } } })

    /** Each line, and what was in the settings before that now stands behind it. */
    @Test
    fun nothingThatCouldBeSetIsLost() {
        val alerts = Told(settings, allowed = false, unrestricted = false)
        val s = Screen(Look.Ra) { App(Looked(state), settings, Drafts(), onLeft = {}, alerts = alerts, keys = hardware) }
        val behind = mapOf(
            "Notifications" to listOf("Tell me while the app is closed", "Allow notifications", "Keep the connection", "Open Autostart", "Quiet hours"),
            "Look" to listOf("As the phone is", "Light", "Dark", "Green", "Liquid glass"),
            "Language" to listOf("The phone's language", "Türkçe", "English"),
            "Computers" to listOf("Your computers", "Mac mini"),
            "Hub" to listOf("Address", "https://hub.example.com", "State", "Connected"),
            "Trusted devices" to listOf("Devices this phone believes", "MMMM-MMMM-MMMM-MMM1", "Tablet", "TTTT-TTTT-TTTT-TTT1", "Devices on the hub", "Remove", "Approve a new device", "Look for it"),
            "Fingerprint key" to listOf("On", "SSSS-SSSS-SSSS-SSS1", "Turn off the fingerprint key"),
            "This phone's code and keys" to listOf("Pixel", "PPPP-PPPP-PPPP-PPP1", "The key it signs with", "The key it reads with", "In the phone's secure hardware"),
            "Remove this phone" to listOf("Yes, remove it", "Cancel"),
        )
        s.touch("Settings")
        for ((line, all) in behind) {
            s.waitFor("the settings") { line in s.texts() && "Remove this phone" in s.texts() && "Trusted devices" in s.texts() }
            s.touch(line)
            s.waitFor("$line: $all") { s.texts().containsAll(all) }
            assertFalse("Connection" in s.texts(), "$line has a page of its own")
            if (line == "Remove this phone") s.touch("Cancel") else s.back()
        }
        s.waitFor("the settings again") { "Connection" in s.texts() }
    }

    @Test
    fun whatIsChosenThereIsSaidHere() {
        val kept = Settings(Kept("look" to "Ra"))
        val alerts = Told(kept)
        val s = Screen(Look.Ra) { App(Looked(state), kept, Drafts(), onLeft = {}, alerts = alerts, keys = hardware) }
        s.touch("Settings")
        s.touch("Notifications")
        s.touch("Tell me while the app is closed")
        s.touch("Quiet hours")
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("on, and silent") { "On, silent from 23:00 to 08:00" in s.texts() }
        s.touch("Look")
        s.touch("Light")
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("light") { "Light" in s.texts() && "Connection" in s.texts() }
        assertEquals(LookChoice.Light, kept.look)
    }

    /** It is not hidden behind a line that something is wrong. */
    @Test
    fun whatHasToBeLookedAfterIsSaidInTheLine() {
        val off = Settings(Kept())
        assertTrue("Off" in lines(of = off).texts())
        assertTrue("On, but the phone does not show them" in lines(alerts = Told(settings, allowed = false)).texts())
        assertTrue("On, but news may come late" in lines(alerts = Told(settings, unrestricted = false)).texts())
        assertFalse("Notifications" in lines(alerts = null).texts())
        for ((key, says) in listOf(
            StrongView(StrongView.Stage.On, Biometry.Ready) to "Set up", StrongView(StrongView.Stage.Off, Biometry.Ready) to "Not set up", StrongView(StrongView.Stage.Off, Biometry.None) to "Not possible on this phone",
            StrongView(StrongView.Stage.Waiting, Biometry.Ready) to "Waits to be approved on your computer", StrongView(StrongView.Stage.Gone, Biometry.Ready) to "A new one is needed",
            StrongView(StrongView.Stage.On, Biometry.Ready, doubt = true) to "Has to be looked after",
        )) assertTrue(says in lines(state.copy(strong = key)).texts(), says)
        assertFalse("Fingerprint key" in lines(state.copy(strong = null)).texts())
        val soft = lines(keys = { KeyPlaces(KeyPlace.Hardware, KeyPlace.Software) })
        soft.waitFor("a key in software") { "In software, not in secure hardware" in soft.texts() }
        assertTrue("2 devices" in soft.texts() && "Mac mini · Live" in soft.texts(), "${soft.texts()}")
        assertTrue("The hub cannot be reached" in lines(state.copy(link = Link.Lost)).texts(), "${lines(state.copy(link = Link.Lost)).texts()}")
    }

    private fun fit(width: Int) {
        for (look in Look.entries) for (s in listOf(state, state.copy(link = Link.Lost, strong = StrongView(StrongView.Stage.Waiting, Biometry.Ready, "SSSS-SSSS-SSSS-SSS1")))) {
            for (page in listOf<@Composable () -> Unit>(
                { SettingsScreen(s, noPhone(), settings, {}, Told(settings, allowed = false), hardware) {} }, { AlertsScreen(Told(settings, false, false), settings, "Settings") {} }, { LanguageScreen(settings, "Settings") {} },
                { HubScreen(s, "Settings") {} }, { DevicesScreen(s, Looked(s), "Settings") {} }, { StrongScreen(s.strong!!, s, Looked(s), "Settings") {} }, { PhoneScreen(s, hardware, "Settings") {} }, { RemoveScreen(s, Looked(s), {}, {}, "Settings") {} },
            )) Screen(look) { Large(page) }.fits(width)
        }
    }

    @Test
    @Config(qualifiers = "en-w320dp-h4000dp-mdpi")
    fun everyPageFitsInLargeType() = fit(320)

    @Test
    @Config(qualifiers = "tr-w320dp-h4000dp-mdpi")
    fun inTurkishToo() = fit(320)
}
