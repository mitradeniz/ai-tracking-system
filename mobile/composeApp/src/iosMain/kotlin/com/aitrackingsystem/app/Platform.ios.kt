package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import platform.Foundation.NSCalendar
import platform.Foundation.NSDate
import platform.Foundation.NSDateFormatter
import platform.Foundation.NSDateFormatterNoStyle
import platform.Foundation.NSDateFormatterShortStyle
import platform.Foundation.NSUserDefaults
import platform.Foundation.dateWithTimeIntervalSince1970
import platform.UIKit.UIDevice

// Not compiled yet, as the rest of the iOS part (mobile/README.md).

actual val phoneModel: String get() = UIDevice.currentDevice.model

actual fun clockText(epochMs: Long): String {
    val at = NSDate.dateWithTimeIntervalSince1970(epochMs / 1000.0)
    return NSDateFormatter().apply {
        dateStyle = if (NSCalendar.currentCalendar.isDateInToday(at)) NSDateFormatterNoStyle else NSDateFormatterShortStyle
        timeStyle = NSDateFormatterShortStyle
    }.stringFromDate(at)
}

@Composable
actual fun SystemBack(enabled: Boolean, onBack: () -> Unit) = Unit

@Composable
actual fun SystemBars(dark: Boolean) = Unit

@Composable
actual fun InLanguage(tag: String?, content: @Composable () -> Unit) {
    remember(tag) {
        val d = NSUserDefaults.standardUserDefaults
        if (tag == null) d.removeObjectForKey("AppleLanguages") else d.setObject(listOf(tag), "AppleLanguages")
    }
    key(tag) { content() }
}
