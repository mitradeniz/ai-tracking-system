package com.aitrackingsystem.app

import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.UiState
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals

/** A phone that was taken out on the computer finds its own removal at the top of the settings, else at their end. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class RemoveTest {
    private fun words(state: UiState): List<String> {
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        return drawnTexts(settings.look) { SettingsScreen(state, noPhone(), settings, onLeft = {}, alerts = null, keys = null) {} }
    }

    @Test
    fun aPhoneThatWasTakenOutFindsItsRemovalFirst() {
        val here = UiState(stage = UiState.Stage.Ready, name = "Phone", code = "AAAA-BBBB-CCCC-DDDD")
        assertEquals("Remove this phone", words(here.copy(link = Link.Live)).last())
        val out = words(here.copy(link = Link.Refused))
        assertEquals(listOf("Settings", "Remove this phone"), out.filter { it == "Settings" || it == "Remove this phone" || it == "Look" }.take(2))
        assertEquals(1, out.count { it == "Remove this phone" })
    }
}
