package com.aitrackingsystem.app

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Presence
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.SaidVitals
import com.aitrackingsystem.shared.Space
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Unsaid
import com.aitrackingsystem.shared.VitalLimit
import com.aitrackingsystem.shared.Vitals
import com.aitrackingsystem.shared.nowMillis
import java.lang.reflect.Proxy
import kotlinx.coroutines.MainScope
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** How the computers are doing: now, or earlier and when, or not known and why. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h2400dp-mdpi")
class ComputersTest {
    private val gb = 1024L * 1024 * 1024
    private val mini = DeviceView("m", "Mac mini", "MMMM-MMMM-MMMM-MMM1", computer = true, strong = false)
    private val devices = listOf(DeviceView("p", "Tablet", "PPPP-PPPP-PPPP-PPP1", computer = false, strong = false), mini, DeviceView("x", "", "XXXX-XXXX-XXXX-XXX1", computer = true, strong = false, known = false))
    private val vitals = Vitals("0.4.0", 37, Space(2_800_000_000, 16 * gb), Space(14_000_000_000, 494_384_795_648), 3, listOf(VitalLimit("Claude Code", nowMillis() + 3_600_000, true)))

    private fun state(on: Boolean? = true, said: Vitals? = vitals, ago: Long = 0, untold: Unsaid? = null, link: Link = Link.Live) = nowMillis().let { now ->
        UiState(
            UiState.Stage.Ready, devices = devices, link = link, presenceAt = now, untold = untold,
            presence = if (on == null) emptyMap() else mapOf("m" to Presence(on, if (on) null else now - 2 * 3_600_000 - 60_000)),
            told = if (said == null) emptyMap() else mapOf("m" to SaidVitals(now - ago, said)),
        )
    }

    /** Only looks: asking the hub is tested in AppModelTest. */
    private val looks = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
        when (m.name) { "watchVitals", "watchPresence" -> Unit; "getVault" -> null; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
    } as Phone

    /** The time is given as the app gives it: without that it stays what it was when the first test asked for it. */
    private fun screen(s: UiState, look: Look = Look.Ra) = nowMillis().let { now -> Screen(look) { CompositionLocalProvider(LocalNow provides now) { ComputersScreen(s, looks) {} } } }

    @Test
    fun aConnectedComputerSaysHowItIsNow() {
        for (look in Look.entries) {
            val screen = screen(state(), look)
            assertEquals(listOf("Chats: 3 at work", "Processor: 37% busy", "Memory: 2.6 GB free of 16", "Disk: 14 GB free of 494"), screen.says())
            val texts = screen.texts()
            assertTrue(listOf("Mac mini", "Connected", "Version 0.4.0").all { it in texts } && texts.any { it.startsWith("Claude Code waits for its usage limit until") }, "$texts")
            assertFalse(texts.any { "Not" in it || it == "Tablet" || "nknown" in it }, "only computers that this phone knows: $texts")
        }
    }

    @Test
    fun whatWasSoEarlierSaysWhen() {
        val hours = 2 * 3_600_000L + 90_000
        for ((s, seen) in listOf(state(on = false, ago = hours) to "Last seen: 2 h ago", state(ago = hours) to "Connected")) {
            val screen = screen(s)
            val texts = screen.texts()
            assertTrue(seen in texts && "Not from now: this is how it was 2 h ago." in texts, "$texts")
            assertEquals(listOf("Chats, then: 3 at work", "Processor, then: 37% busy", "Memory, then: 2.6 GB free of 16", "Disk, then: 14 GB free of 494"), screen.says())
        }
        assertTrue(screen(state(link = Link.Lost)).texts().any { it.startsWith("Not from now") }, "nor is it from now without a connection")
    }

    @Test
    fun whatIsNotKnownSaysWhy() {
        val why = mapOf(
            state(said = null) to "Not known: it has not said it yet.", state(on = false, said = null) to "Not known: it is not connected.",
            state(on = null, said = null, untold = Unsaid.HubOld) to "Not known: the hub's version", state(said = null, untold = Unsaid.Later) to "Not known: the hub could not say it",
            state(said = null, untold = Unsaid.Asking) to "Asking how it is doing", state(said = null, link = Link.Lost) to "Not known: this phone is not connected",
        )
        for ((s, words) in why) screen(s).let { screen ->
            assertTrue(screen.texts().any { it.startsWith(words) }, "$words: ${screen.texts()}")
            assertEquals(emptyList(), screen.says(), "no number stands there")
        }
        assertEquals(listOf("Chats: not known", "Processor: not known", "Memory: not known", "Disk: not known"), screen(state(said = Vitals())).says())
        assertEquals(listOf("Chats: none at work", "Processor: 0% busy"), screen(state(said = Vitals(chats = 0, cpu = 0))).says().take(2))
        assertTrue("This phone trusts no computer yet." in screen(state().copy(devices = devices.take(1))).texts())
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun theSameInTurkish() {
        assertEquals(listOf("Sohbetler: 3 çalışıyor", "İşlemci: %37 meşgul", "Bellek: 2,6 GB boş, toplam 16", "Disk: 14 GB boş, toplam 494"), screen(state()).says())
        assertTrue("Şu anki durumu değil, son bildirdiği: 5 dk önce." in screen(state(on = false, ago = 5 * 60_000 + 1_000)).texts())
        assertTrue("Bilinmiyor: bağlı değil." in screen(state(on = false, said = null)).texts())
    }

    @Test
    @Config(qualifiers = "tr-w320dp-h4000dp-mdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun nothingGoesOverTheEdgeInLargeType() {
        val long = state().copy(devices = listOf(mini.copy(name = "The computer of the meeting room on the second floor")))
        for (s in listOf(long, state(on = false, ago = 3_600_000), state(said = null))) for (look in Look.entries) {
            val screen = Screen(look) { Large { ComputersScreen(s, looks) {} } }
            // The measures are among what is looked at.
            assertEquals(s.told.isNotEmpty(), "Disk" in screen.texts())
            screen.fits(320)
        }
    }

    @Test
    fun theEyeAndTheSettingsLeadThere() {
        val went = mutableListOf<String>()
        val desk = Desk(noPhone(), mutableStateMapOf(), MainScope(), go = { went += "$it" }, open = { _, _ -> }, stop = {})
        val eye = Screen(Look.Ra) { HomeScreen(state(), desk) }
        eye.touch("Live")
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        Screen(Look.Ra) { SettingsScreen(state(), noPhone(), settings, null, null, null, { went += "from the settings" }) {} }.touch("How your computers are doing")
        assertEquals(listOf("Computers", "from the settings"), went)
    }
}
