package com.aitrackingsystem.app

import android.app.Application
import android.content.ComponentName
import android.os.Looper
import android.provider.Settings.Global
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import com.aitrackingsystem.shared.Phone
import java.lang.reflect.Proxy
import java.time.Duration
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import kotlin.coroutines.ContinuationInterceptor
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/** A phone that is only looked at: whatever is asked of it is an error. */
internal fun noPhone(): Phone = Proxy.newProxyInstance(Phone::class.java.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
    when (m.name) { "getVault" -> null; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
} as Phone

/** Draws it and returns what is on it, from the top. For tests that run with Robolectric. */
internal fun drawn(look: Look, content: @Composable () -> Unit): List<SemanticsNode> = Screen(look, content).nodes()

internal fun drawnTexts(look: Look, content: @Composable () -> Unit): List<String> = Screen(look, content).texts()

/**
 * For the start of a test that waits for a screen to change. Compose has one dispatcher for all tests and notes that its work is posted.
 * When a test ends, Robolectric throws away what is posted; Compose would go on waiting for it, and no screen would change any more.
 */
internal fun wakeCompose() {
    val dispatcher = AndroidUiDispatcher.Main[ContinuationInterceptor]!!
    for (posted in listOf("scheduledTrampolineDispatch", "scheduledFrameDispatch")) {
        dispatcher.javaClass.getDeclaredField(posted).apply { isAccessible = true }.setBoolean(dispatcher, false)
    }
}

/** What is drawn, for tests that also touch it. */
internal class Screen(look: Look, content: @Composable () -> Unit) {
    /** Windows of screens that the same test drew before. */
    private val before = WindowInspector.getGlobalWindowViews().toSet()

    val activity: ComponentActivity

    init {
        wakeCompose()
        val context: Application = RuntimeEnvironment.getApplication()
        // The eyes never stop moving, and the test would wait for that.
        Global.putFloat(context.contentResolver, Global.ANIMATOR_DURATION_SCALE, 0f)
        shadowOf(context.packageManager).addActivityIfNotPresent(ComponentName(context, ComponentActivity::class.java))
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        activity.setContent { LookTheme(look) { content() } }
        settle()
    }

    /** Lets the screen go on, a frame at a time, until this is so. A busy computer only takes longer; what never comes ends the test, and is named. */
    fun waitFor(what: String, check: () -> Boolean) {
        val begun = TimeSource.Monotonic.markNow()
        while (!check()) {
            if (begun.elapsedNow() > LONGEST) throw AssertionError("waited $LONGEST for: $what. On the screen: ${texts()}")
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
            // For what another thread does.
            Thread.sleep(1)
        }
    }

    /** Robolectric lays a window out and never draws it: as if it did, for what waits for that. */
    fun draw() = activity.window.decorView.viewTreeObserver.dispatchOnDraw()

    private fun settle() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))

    /** The sheets too: each is a window of its own. */
    fun nodes(): List<SemanticsNode> {
        fun views(v: View): List<View> = listOf(v) + if (v is ViewGroup) (0 until v.childCount).flatMap { views(v.getChildAt(it)) } else emptyList()
        fun all(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::all)
        return (WindowInspector.getGlobalWindowViews() - before).flatMap(::views).filterIsInstance<ViewRootForTest>().flatMap { all(it.semanticsOwner.unmergedRootSemanticsNode) }
    }

    fun texts(): List<String> = nodes().flatMap { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }

    fun says(): List<String> = nodes().flatMap { it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }

    /** What can be touched and has this text, or is called so. */
    fun button(name: String): SemanticsNode = nodes().last { n ->
        SemanticsActions.OnClick in n.config && listOf(n).plus(under(n)).any { name in it.config.getOrNull(SemanticsProperties.Text).orEmpty().map { t -> t.text } || name in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }
    }

    private fun under(n: SemanticsNode): List<SemanticsNode> = n.children.flatMap { listOf(it) + under(it) }

    fun touch(name: String) = touch(button(name))

    fun touch(n: SemanticsNode) {
        n.config[SemanticsActions.OnClick].action!!()
        settle()
    }

    fun field(): SemanticsNode = nodes().single { SemanticsActions.SetText in it.config }

    fun write(text: String) {
        field().config[SemanticsActions.SetText].action!!(AnnotatedString(text))
        settle()
    }

    /** In how many lines each text with these words stands. Only with GraphicsMode.NATIVE as on a phone. */
    fun lines(text: String): List<Int> = nodes().filter { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == text } }
        .map { n -> mutableListOf<TextLayoutResult>().also { n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(it) }.single().lineCount }

    /** No text goes over the edge, or is wider than its place; "but": what is moved sideways. Only with GraphicsMode.NATIVE are the letters as wide as they are. */
    fun fits(width: Int, but: List<SemanticsNode> = emptyList()) {
        val moved = but.flatMap { listOf(it) + under(it) }.map { it.id }.toSet()
        for (n in nodes()) {
            if (n.id in moved) continue
            val text = n.config.getOrNull(SemanticsProperties.Text) ?: continue
            assertTrue(n.boundsInRoot.left >= 0 && n.boundsInRoot.right <= width, "$text ${n.boundsInRoot}")
            val laid = mutableListOf<TextLayoutResult>()
            n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(laid)
            for (l in laid) for (i in 0 until l.lineCount) (l.getLineRight(i) - l.getLineLeft(i)).let { assertTrue(it <= l.size.width + 1, "$text line $i: $it of ${l.size.width}") }
        }
    }
}

/** By the computer's own time. A screen that works is there within a second or two, also on a busy one. */
private val LONGEST = 30.seconds

/** With letters twice as large. */
@Composable
internal fun Large(content: @Composable () -> Unit) = CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f), content = content)
