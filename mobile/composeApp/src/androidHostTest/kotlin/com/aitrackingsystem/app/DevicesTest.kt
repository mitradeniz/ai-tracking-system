package com.aitrackingsystem.app

import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Presence
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.nowMillis
import java.lang.reflect.Proxy
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The devices on the hub: computers and phones apart, and which of them are connected, when the hub says so. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class DevicesTest {
    private val phone = DeviceView("p", "Tablet", "PPPP-PPPP-PPPP-PPP1", computer = false, strong = false)
    private val strong = DeviceView("s", "Old phone", "SSSS-SSSS-SSSS-SSS1", computer = false, strong = true)
    private val stranger = DeviceView("x", "", "XXXX-XXXX-XXXX-XXX1", computer = false, strong = false, known = false)
    private val mini = DeviceView("m", "Mac mini", "MMMM-MMMM-MMMM-MMM1", computer = true, strong = false)
    private val book = DeviceView("b", "MacBook", "BBBB-BBBB-BBBB-BBB1", computer = true, strong = false)
    private val own = DeviceView("o", "Pixel", "0000-0000-0000-0001", computer = false, strong = false, own = true)
    private val state = UiState(
        stage = UiState.Stage.Ready, link = Link.Live, strong = StrongView(StrongView.Stage.On, Biometry.Ready),
        // As the hub lists them: by age.
        devices = listOf(own, phone, stranger, mini, strong, book),
    )

    /** Only looks: asking the hub is tested in AppModelTest. */
    private val looks = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
        when (m.name) { "watchPresence" -> Unit; "getVault" -> null; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
    } as Phone

    private fun words(s: UiState) = drawnTexts(Look.entries.first()) { DevicesPanel(s, looks) }.takeWhile { it != "Approve a new device" }

    private fun List<String>.heads() = filter { it in setOf("Computers", "Phones", "Others", "Bilgisayarlar", "Telefonlar", "Diğerleri", "Tablet", "Old phone", "Unknown device", "Mac mini", "MacBook", "Pixel") }

    /** What stands right below a device's name. */
    private fun List<String>.below(name: String) = this[indexOf(name) + 1]

    private fun said(now: Long = nowMillis()) = state.copy(
        presenceAt = now,
        presence = mapOf("m" to Presence(true), "b" to Presence(false, now - 3 * 3_600_000 - 60_000), "p" to Presence(false, now + 60_000), "s" to Presence(false)),
    )

    @Test
    fun computersAndPhonesStandApartWithWhoIsConnected() {
        val w = words(said())
        assertEquals(listOf("Computers", "Mac mini", "MacBook", "Phones", "Tablet", "Old phone", "Others", "Unknown device"), w.heads())
        assertEquals("Connected", w.below("Mac mini"))
        assertEquals("Last seen: 3 h ago", w.below("MacBook"))
        assertEquals("Last seen: just now", w.below("Tablet"), "a time that lies ahead is now")
        assertEquals("Last seen: not known yet", w.below("Old phone"))
        assertTrue(w.below("Unknown device").startsWith("Your hub lists it"), "the hub says nothing of it, and neither does the app")
    }

    @Test
    @Config(qualifiers = "tr")
    fun theSameInTurkish() {
        val w = words(said())
        assertEquals(listOf("Bilgisayarlar", "Mac mini", "MacBook", "Telefonlar", "Tablet", "Old phone", "Diğerleri"), w.heads())
        assertEquals(listOf("Bağlı", "Son görülme: 3 sa önce", "Son görülme: az önce", "Son görülme: henüz bilinmiyor"), listOf("Mac mini", "MacBook", "Tablet", "Old phone").map { w.below(it) })
    }

    @Test
    fun anOlderHubLeavesTheLinesAsTheyWere() {
        for (s in listOf(state, state.copy(presenceAt = nowMillis()))) {
            val w = words(s)
            assertTrue(w.none { "onnected" in it || "seen" in it }, "$w")
            assertEquals(listOf("Computer", "Computer", "Phone", "Phone, asks for a fingerprint"), listOf("Mac mini", "MacBook", "Tablet", "Old phone").map { w.below(it) })
        }
    }

    @Test
    fun withoutAConnectionNobodyIsConnected() {
        val lost = words(said().copy(link = Link.Lost))
        assertEquals("Last seen: just now", lost.below("Mac mini"))
        assertEquals("Last seen: 2 h ago", words(said(nowMillis() - 2 * 3_600_000 - 60_000)).below("Mac mini"), "nor by an old list")
    }

    @Test
    fun onlyTheKindsThatAreThereHaveATitle() {
        assertEquals(listOf("Computers", "Mac mini"), words(said().copy(devices = listOf(own, mini))).heads())
        assertEquals(emptyList(), words(said().copy(devices = listOf(own))).heads())
    }

    /** Nobody vouches for a vault's service: it is no unknown device that one has to worry about, and no phone either. */
    @Test
    fun aVaultsServiceIsNamedAsOne() {
        val service = DeviceView("v", "", "VVVV-VVVV-VVVV-VVV1", computer = false, strong = false, known = false, vault = true)
        val w = words(state.copy(devices = listOf(own, phone, service, stranger)))
        assertEquals(listOf("Phones", "Tablet", "Others", "Unknown device"), w.heads())
        val at = w.indexOf("Vault service on a Mac")
        assertTrue(at > w.indexOf("Others") && w[at + 1].startsWith("So it says itself. It reaches no project"), w.toString())
    }
}
