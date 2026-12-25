package com.aitrackingsystem.app

import android.app.Application
import android.content.ComponentName
import android.os.Looper
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aitrackingsystem.shared.PersonWords
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.UiState
import java.lang.reflect.Proxy
import java.time.Duration
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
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
        wakeCompose()
        val context: Application = RuntimeEnvironment.getApplication()
        shadowOf(context.packageManager).addActivityIfNotPresent(ComponentName(context, ComponentActivity::class.java))
        val state = MutableStateFlow(UiState(stage = UiState.Stage.Ready))
        // Only its state is asked for here; the rest is what Java wants of every object.
        val phone = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
            when (m.name) { "getState" -> state; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
        } as Phone
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val reader = Reader()
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        activity.setContent { App(phone, settings, Drafts(), reader = reader) }
        fun kept(): Boolean {
            // Some frames, for the screens to follow.
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))
            return activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        }
        assertFalse(kept(), "the app itself")
        for (leave in listOf(reader::goOn, reader::goBack)) {
            MainScope().launch { runCatching { reader.read(PersonWords("Title", cancel = "No", text = "npm publish")) } }
            assertTrue(kept(), "the page")
            leave()
            assertFalse(kept(), "after it")
        }
    }
}
