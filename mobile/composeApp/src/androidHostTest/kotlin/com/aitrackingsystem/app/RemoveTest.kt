package com.aitrackingsystem.app

import android.app.Application
import android.content.ComponentName
import android.os.Looper
import android.provider.Settings.Global
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.UiState
import java.lang.reflect.Proxy
import java.time.Duration
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals

/** A phone that was taken out on the computer finds its own removal at the top of the settings, else at their end. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class RemoveTest {
    private fun words(state: UiState): List<String> {
        val context: Application = RuntimeEnvironment.getApplication()
        // The eyes in the settings never stop moving, and the test would wait for that.
        Global.putFloat(context.contentResolver, Global.ANIMATOR_DURATION_SCALE, 0f)
        shadowOf(context.packageManager).addActivityIfNotPresent(ComponentName(context, ComponentActivity::class.java))
        val phone = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
            when (m.name) { "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
        } as Phone
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        activity.setContent { LookTheme(settings.look) { SettingsScreen(state, phone, settings, onLeft = {}, alerts = null, keys = null) {} } }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))
        fun views(v: View): List<View> = listOf(v) + if (v is ViewGroup) (0 until v.childCount).flatMap { views(v.getChildAt(it)) } else emptyList()
        fun texts(n: SemanticsNode): List<String> = n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + n.children.flatMap(::texts)
        return views(activity.window.decorView).filterIsInstance<ViewRootForTest>().flatMap { texts(it.semanticsOwner.unmergedRootSemanticsNode) }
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
