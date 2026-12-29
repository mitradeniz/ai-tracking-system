package com.aitrackingsystem.app

import android.view.WindowManager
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
import kotlin.test.assertFalse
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
        // Looked at in the moment the page comes or goes, not some time after it.
        fun gone(what: String) {
            screen.waitFor(what) { !page() && screen.texts().isNotEmpty() }
            assertFalse(kept(), "$what: no picture of it can be taken")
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
}
