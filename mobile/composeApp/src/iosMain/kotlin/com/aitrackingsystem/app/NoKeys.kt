package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.app.res.*
import org.jetbrains.compose.resources.stringResource

/** The phone does not give its keys: without them there is no app. It is tried again when the app is opened again. */
@Composable
internal fun NoKeys(settings: Settings) = InLanguage(settings.language) {
    LookTheme(settings.look) {
        val c = Look.current.colors
        SystemBars(c.dark)
        Box(Modifier.fillMaxSize().background(c.bg).padding(32.dp), Alignment.Center) { Text(stringResource(Res.string.say_key_failed), color = c.warn, textAlign = TextAlign.Center) }
    }
}
