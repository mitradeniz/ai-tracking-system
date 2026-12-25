package com.aitrackingsystem.app

import android.app.Application
import android.content.ComponentName
import android.os.Looper
import android.provider.Settings.Global
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import com.aitrackingsystem.shared.Phone
import java.lang.reflect.Proxy
import java.time.Duration
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** A phone that is only looked at: whatever is asked of it is an error. */
internal fun noPhone(): Phone = Proxy.newProxyInstance(Phone::class.java.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
    when (m.name) { "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
} as Phone

/** Draws it and returns what is on it, from the top. For tests that run with Robolectric. */
internal fun drawn(look: Look, content: @Composable () -> Unit): List<SemanticsNode> {
    val context: Application = RuntimeEnvironment.getApplication()
    // The eyes never stop moving, and the test would wait for that.
    Global.putFloat(context.contentResolver, Global.ANIMATOR_DURATION_SCALE, 0f)
    shadowOf(context.packageManager).addActivityIfNotPresent(ComponentName(context, ComponentActivity::class.java))
    val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    activity.setContent { LookTheme(look) { content() } }
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))
    fun views(v: View): List<View> = listOf(v) + if (v is ViewGroup) (0 until v.childCount).flatMap { views(v.getChildAt(it)) } else emptyList()
    fun all(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::all)
    return views(activity.window.decorView).filterIsInstance<ViewRootForTest>().flatMap { all(it.semanticsOwner.unmergedRootSemanticsNode) }
}

internal fun drawnTexts(look: Look, content: @Composable () -> Unit): List<String> = drawn(look, content).flatMap { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }
