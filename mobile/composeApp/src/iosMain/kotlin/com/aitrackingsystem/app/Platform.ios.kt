package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.backhandler.BackHandler
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.uikit.LocalUIViewController
import androidx.compose.ui.unit.Density
import com.aitrackingsystem.shared.biometryName
import platform.Foundation.NSCalendar
import platform.Foundation.NSDate
import platform.Foundation.NSDateFormatter
import platform.Foundation.NSDateFormatterLongStyle
import platform.Foundation.NSDateFormatterNoStyle
import platform.Foundation.NSDateFormatterShortStyle
import platform.Foundation.NSLocale
import platform.Foundation.NSUserDefaults
import platform.Foundation.dateWithTimeIntervalSince1970
import platform.Foundation.dateWithTimeIntervalSinceNow
import platform.Foundation.preferredLanguages
import platform.Foundation.timeIntervalSince1970
import platform.UIKit.UIDevice
import platform.UIKit.UIUserInterfaceStyle

actual val phoneModel: String get() = UIDevice.currentDevice.model

actual val asksFor: String? by lazy { biometryName() }

actual fun clockText(epochMs: Long): String {
    val at = NSDate.dateWithTimeIntervalSince1970(epochMs / 1000.0)
    return NSDateFormatter().apply {
        locale = NSLocale(NSLocale.preferredLanguages.first() as String)
        dateStyle = if (NSCalendar.currentCalendar.isDateInToday(at)) NSDateFormatterNoStyle else NSDateFormatterShortStyle
        timeStyle = NSDateFormatterShortStyle
    }.stringFromDate(at)
}

actual fun dayText(epochMs: Long): String = NSDateFormatter().apply {
    locale = NSLocale(NSLocale.preferredLanguages.first() as String)
    dateStyle = NSDateFormatterLongStyle
    timeStyle = NSDateFormatterNoStyle
}.stringFromDate(NSDate.dateWithTimeIntervalSince1970(epochMs / 1000.0))

actual fun morningIn(days: Int): Long {
    val calendar = NSCalendar.currentCalendar
    val morning = calendar.dateBySettingHour(9, minute = 0, second = 0, ofDate = NSDate.dateWithTimeIntervalSinceNow(days * 86_400.0), options = 0u) ?: NSDate()
    return (morning.timeIntervalSince1970 * 1000).toLong()
}

/** The swipe from the edge. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
actual fun SystemBack(enabled: Boolean, onBack: () -> Unit) = BackHandler(enabled, onBack)

@Composable
actual fun SystemBars(dark: Boolean, follows: Boolean) {
    val at = LocalUIViewController.current
    // The clock, the keyboard and the system's own dialogs go with it. A window with a style of its own no longer hears of the system's: one that follows has none.
    LaunchedEffect(at, dark, follows) {
        at.view.window?.overrideUserInterfaceStyle = when {
            follows -> UIUserInterfaceStyle.UIUserInterfaceStyleUnspecified
            dark -> UIUserInterfaceStyle.UIUserInterfaceStyleDark
            else -> UIUserInterfaceStyle.UIUserInterfaceStyleLight
        }
    }
}

/** iOS lets no app forbid a screenshot. Its own picture of the app shows nothing on any page: [Tracker]. */
@Composable
actual fun Unpictured() = Unit

private const val LANGUAGES = "AppleLanguages"

/** Set by the app, not by the person in the phone's settings for this app: only that is taken back. */
private const val CHOSEN = "aitrack.language.set"

/** The language the texts are read in from now on; null: the phone's own, or what it says for this app. */
actual fun speakIn(tag: String?) {
    val d = NSUserDefaults.standardUserDefaults
    if (tag != null) {
        d.setObject(listOf(tag), LANGUAGES)
        d.setBool(true, CHOSEN)
    } else if (d.boolForKey(CHOSEN)) {
        d.removeObjectForKey(LANGUAGES)
        d.removeObjectForKey(CHOSEN)
    }
}

@Composable
actual fun InLanguage(tag: String?, content: @Composable () -> Unit) {
    val base = LocalDensity.current
    // The texts are looked up again wherever the density is another one: the same one in a new object makes them all read the
    // language anew. The screens are not made anew: what is open and what is half written stays.
    val density = remember(base, tag) {
        speakIn(tag)
        object : Density by base {}
    }
    CompositionLocalProvider(LocalDensity provides density) { content() }
}
