package com.aitrackingsystem.app

import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
import android.view.Window
import android.view.ViewTreeObserver
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.WeakHashMap

actual val phoneModel: String get() = Build.MODEL ?: "Android"

actual val asksFor: String? get() = null

actual fun clockText(epochMs: Long): String {
    fun day(ms: Long) = Calendar.getInstance().apply { timeInMillis = ms }.let { it.get(Calendar.YEAR) to it.get(Calendar.DAY_OF_YEAR) }
    val at = Date(epochMs)
    val today = day(epochMs) == day(System.currentTimeMillis())
    return (if (today) DateFormat.getTimeInstance(DateFormat.SHORT) else DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)).format(at)
}

actual fun dayText(epochMs: Long): String = DateFormat.getDateInstance(DateFormat.LONG).format(Date(epochMs))

actual fun morningIn(days: Int): Long = Calendar.getInstance().apply {
    add(Calendar.DAY_OF_YEAR, days)
    set(Calendar.HOUR_OF_DAY, 9)
    for (f in listOf(Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND)) set(f, 0)
}.timeInMillis

@Composable
actual fun SystemBack(enabled: Boolean, onBack: () -> Unit) = BackHandler(enabled, onBack)

@Composable
actual fun SystemBars(dark: Boolean, follows: Boolean) {
    val activity = LocalActivity.current as? ComponentActivity
    LaunchedEffect(activity, dark) {
        val bars = if (dark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0)
        activity?.enableEdgeToEdge(bars, bars)
    }
}

/** How many parts of a window's screen want that; on the main thread only. */
private val unpictured = WeakHashMap<Window, Int>()

/** The last time that a window had no such part left: only this one lets it be pictured, not one before it whose page was drawn long ago. */
private val left = WeakHashMap<Window, Any>()

@Composable
actual fun Unpictured() {
    val window = LocalActivity.current?.window
    DisposableEffect(window) {
        // One of these can stand on top of another: the window can be pictured again when the last one is gone.
        window?.run {
            unpictured[this] = (unpictured[this] ?: 0) + 1
            addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        onDispose {
            window?.run {
                val more = (unpictured[this] ?: 1) - 1
                if (more > 0) unpictured[this] = more else {
                    unpictured.remove(this)
                    // The old page stays on the screen until the next one is drawn, on a slow phone for a second: not before that.
                    val now = Any()
                    left[this] = now
                    whenDrawn { if (this !in unpictured && left[this] === now) clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
                }
            }
        }
    }
}

/** Once, when what the window shows next is on the screen. While nothing is drawn it waits. */
private fun Window.whenDrawn(then: () -> Unit) {
    val view = decorView
    var done = false
    fun once() {
        if (done) return
        done = true
        then()
    }
    // It is said when the picture was handed over, a little before it is seen: a recording had the old page for a frame more.
    view.viewTreeObserver.registerFrameCommitCallback { view.postDelayed({ once() }, 300) }
    // Where the system does not say that (it need not without hardware drawing): long after it began to draw.
    view.viewTreeObserver.addOnDrawListener(object : ViewTreeObserver.OnDrawListener {
        private var seen = false
        override fun onDraw() {
            if (seen) return
            seen = true
            // It cannot be taken away from inside.
            view.post { view.viewTreeObserver.removeOnDrawListener(this) }
            view.postDelayed({ once() }, 1000)
        }
    })
}

/** The language the texts are read in from now on; null: the phone's own. */
fun useLanguage(tag: String?): LocaleList {
    val locales = if (tag == null) Resources.getSystem().configuration.locales else LocaleList(Locale.forLanguageTag(tag))
    LocaleList.setDefault(locales)
    return locales
}

actual fun speakIn(tag: String?) {
    useLanguage(tag)
}

@Composable
actual fun InLanguage(tag: String?, content: @Composable () -> Unit) {
    val base = LocalConfiguration.current
    // The texts are read by the default locale, so it is set before they are; they are read again when the configuration
    // changes. The screens are not made anew: what is open and what is half written stays.
    val config = remember(base, tag) {
        Configuration(base).apply { setLocales(useLanguage(tag)) }
    }
    CompositionLocalProvider(LocalConfiguration provides config) { content() }
}
