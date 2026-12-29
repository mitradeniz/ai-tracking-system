package com.aitrackingsystem.app

import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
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
import com.aitrackingsystem.app.res.Res
import com.aitrackingsystem.app.res.strong_none
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.jetbrains.compose.resources.StringResource

actual val phoneModel: String get() = Build.MODEL ?: "Android"

actual val strongNone: StringResource get() = Res.string.strong_none

actual fun clockText(epochMs: Long): String {
    fun day(ms: Long) = Calendar.getInstance().apply { timeInMillis = ms }.let { it.get(Calendar.YEAR) to it.get(Calendar.DAY_OF_YEAR) }
    val at = Date(epochMs)
    val today = day(epochMs) == day(System.currentTimeMillis())
    return (if (today) DateFormat.getTimeInstance(DateFormat.SHORT) else DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)).format(at)
}

actual fun morningIn(days: Int): Long = Calendar.getInstance().apply {
    add(Calendar.DAY_OF_YEAR, days)
    set(Calendar.HOUR_OF_DAY, 9)
    for (f in listOf(Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND)) set(f, 0)
}.timeInMillis

@Composable
actual fun SystemBack(enabled: Boolean, onBack: () -> Unit) = BackHandler(enabled, onBack)

@Composable
actual fun SystemBars(dark: Boolean) {
    val activity = LocalActivity.current as? ComponentActivity
    LaunchedEffect(activity, dark) {
        val bars = if (dark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0)
        activity?.enableEdgeToEdge(bars, bars)
    }
}

@Composable
actual fun Unpictured() {
    val window = LocalActivity.current?.window
    DisposableEffect(window) {
        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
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
