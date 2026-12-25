package com.aitrackingsystem.app

import androidx.compose.runtime.mutableStateMapOf
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Removing a project from the hub is offered only for one that no computer shares, and only with the fingerprint key. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class LeftProjectTest {
    private val left = ProjectView("left-page", on = false)
    private val mac = DeviceView("mac", "Mac mini", "", computer = true, strong = false)
    private val state = UiState(stage = UiState.Stage.Ready, link = Link.Live, devices = listOf(mac), strong = StrongView(StrongView.Stage.On, Biometry.Ready))

    private fun words(view: ProjectView, state: UiState): List<String> = screen(view, state).texts()

    private fun screen(view: ProjectView, state: UiState): Screen {
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val desk = Desk(noPhone(), mutableStateMapOf(), CoroutineScope(Dispatchers.Unconfined), {}, { _, _ -> }, {})
        return Screen(settings.look) { ProjectScreen(view, state.copy(projects = listOf(view)), desk) }
    }

    @Test
    fun itIsOfferedForAProjectNobodyShares() {
        val screen = screen(left, state)
        assertContains(screen.texts(), "The hub calls it left-page.")
        assertFalse("Yes, delete it for good" in screen.texts(), "only after the first button")
        screen.touch("Remove from the hub")
        assertContains(screen.texts(), "Yes, delete it for good")
        assertTrue(screen.texts().any { "for your computers and phones too" in it && "cannot be undone" in it }, "${screen.texts()}")
        screen.touch("Cancel")
        assertFalse("Yes, delete it for good" in screen.texts())
        // Its computer was taken out: its board is still on the screen, and names it.
        assertContains(words(left.copy(name = "Left", computer = "gone"), state), "Remove from the hub")
    }

    @Test
    fun itIsNotOfferedWhileAComputerHasItOrNothingIsKnown() {
        for ((view, s) in listOf(left.copy(on = true) to state, left.copy(on = null) to state, left.copy(computer = "mac") to state, left to state.copy(link = Link.Lost))) {
            assertFalse(words(view, s).any { "hub" in it.lowercase() && "remove" in it.lowercase() }, "$view")
        }
    }

    @Test
    fun withoutTheKeyItSaysWhereItIsDone() {
        val said = words(left, state.copy(strong = StrongView(StrongView.Stage.Off, Biometry.Ready)))
        assertFalse("Remove from the hub" in said)
        assertContains(said, "It is removed on your computer: Settings → Cloud → Projects on your other computers. With a fingerprint key you can do it here too.")
    }
}
