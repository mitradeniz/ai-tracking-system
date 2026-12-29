package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import org.jetbrains.compose.resources.StringResource

/** What the phone calls its model, for this phone's name on the hub. Not the name its owner gave it. */
expect val phoneModel: String

/** The time of day, with the date when it was not today, as the language in use writes it. */
expect fun clockText(epochMs: Long): String

/** Nine in the morning, that many days from today, where the phone is. */
expect fun morningIn(days: Int): Long

/** The system's back gesture or button. */
@Composable
expect fun SystemBack(enabled: Boolean, onBack: () -> Unit)

/** The clock and the icons in the system's bars: light on a dark look, dark on a light one. */
@Composable
expect fun SystemBars(dark: Boolean)

/** While this is shown, nobody gets a picture of the app: no screenshot, no recording, and none in the list of recent apps. On an iPhone only the last can be had. */
@Composable
expect fun Unpictured()

/** The language the texts are read in from now on, outside the screens too; null: the phone's own. */
expect fun speakIn(tag: String?)

/** Why this phone has nothing to guard a key with. */
expect val strongNone: StringResource

/** What is inside in this language ("tr", "en"); null: the phone's own. */
@Composable
expect fun InLanguage(tag: String?, content: @Composable () -> Unit)
