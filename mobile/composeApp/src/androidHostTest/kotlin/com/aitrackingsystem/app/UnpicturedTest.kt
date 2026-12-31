package com.aitrackingsystem.app

import android.view.WindowManager
import androidx.compose.material3.Text
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.PersonWords
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.UiState
import java.lang.reflect.Proxy
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertTrue

/** While what is about to be signed stands on a page, Android gives nobody a picture of the app; before and after it does. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
class UnpicturedTest {
    @Test
    fun onlyThePageBeforeTheFingerprintIsKeptFromPictures() {
        val state = MutableStateFlow(UiState(stage = UiState.Stage.Ready))
        // Only its state is asked for here; the rest is what Java wants of every object.
        val phone = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
            when (m.name) { "getState" -> state; "getVault" -> null; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
        } as Phone
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val reader = Reader()
        val screen = Screen(Look.entries.first()) { App(phone, settings, Drafts(), reader = reader) }
        fun kept() = screen.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        fun page() = "npm publish" in screen.texts()
        // Looked at in the moment the page comes; when it goes, soon after: see below.
        fun gone(what: String) {
            screen.waitFor(what) { !page() && screen.texts().isNotEmpty() }
            screen.draw()
            screen.waitFor("$what: a picture of it can be taken") { !kept() }
        }
        gone("the app itself")
        for ((how, leave) in listOf("read" to reader::goOn, "given up" to reader::goBack)) {
            MainScope().launch { runCatching { reader.read(PersonWords("Title", cancel = "No", text = "npm publish")) } }
            screen.waitFor("the page before the fingerprint", ::page)
            assertTrue(kept(), "the page before the fingerprint: a picture of it can be taken")
            leave()
            gone("the app after the page was $how")
        }
    }

    /** What is on the screen while the next page is made is still the old one. */
    @Test
    fun itIsKeptUntilTheNextPageIsDrawn() {
        val secretWords = "made-up password"
        val nextWords = "the next page"
        var secret by mutableStateOf(true)
        var left = false
        val screen = Screen(Look.Ra) {
            if (secret) { Unpictured(); Text(secretWords) } else { Text(nextWords); SideEffect { left = true } }
        }
        val window = screen.activity.window
        fun kept() = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        assertTrue(kept())
        secret = false
        screen.waitFor("the next page") { left }
        // However long it takes to draw it.
        var frames = 0
        screen.waitFor("some frames") { assertTrue(kept(), "the old page can be pictured while the next one is not drawn"); frames++ > 200 }
        screen.draw()
        screen.waitFor("the next page can be pictured") { !kept() }
        // Back in it before the next page was drawn: that does not end what holds now.
        secret = true
        screen.waitFor("the page again") { secretWords in screen.texts() }
        for (n in 1..5) { secret = false; screen.waitFor("$n: gone") { nextWords in screen.texts() }; screen.draw(); secret = true; screen.waitFor("$n: there") { secretWords in screen.texts() } }
        frames = 0
        screen.waitFor("some frames") { assertTrue(kept(), "it is shown and can be pictured"); frames++ > 100 }
        // Left, there again and left once more: what was drawn after the first time is not the page after the second.
        secret = false
        screen.waitFor("gone") { nextWords in screen.texts() }
        screen.draw()
        secret = true
        screen.waitFor("there") { secretWords in screen.texts() }
        secret = false
        screen.waitFor("gone again") { nextWords in screen.texts() }
        frames = 0
        screen.waitFor("some frames") { assertTrue(kept(), "it was not drawn since"); frames++ > 100 }
        screen.draw()
        screen.waitFor("the next page can be pictured again") { !kept() }
    }
}
