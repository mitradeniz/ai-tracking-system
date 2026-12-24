package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.PersonWords
import com.aitrackingsystem.shared.Reader
import org.jetbrains.compose.resources.stringResource

/** All of what is about to be signed, over the whole app. The way on is under it, so the person comes past every word. */
@Composable
fun ReadScreen(words: PersonWords, reader: Reader) = Box(Modifier.fillMaxSize().background(Look.current.colors.bg).pointerInput(Unit) {}) {
    val focus = LocalFocusManager.current
    LaunchedEffect(Unit) { focus.clearFocus() }
    Unpictured()
    SystemBack(true) { reader.goBack() }
    Scrolling {
        Small(stringResource(Res.string.read_first))
        Title(words.title, 22.sp)
        words.subtitle?.let { Text(it, color = Look.current.colors.strong) }
        words.lead?.let { Text(it, color = Look.current.colors.strong, fontSize = 17.sp) }
        words.text?.let { Panel { Text(it) } }
        MainButton(stringResource(Res.string.read_go_on), Modifier.fillMaxWidth()) { reader.goOn() }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { reader.goBack() }
    }
}
