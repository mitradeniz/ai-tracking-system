package com.aitrackingsystem.app

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.stringResource

/** The first screen: the eye is closed until this phone and a computer know each other's code. "opened": they do now. */
@Composable
fun PairScreen(state: UiState, model: Phone, opened: Boolean, onLeft: (() -> Unit)?) {
    val waiting = state.stage == UiState.Stage.Waiting
    var url by rememberSaveable { mutableStateOf(state.hubUrl) }
    var name by rememberSaveable { mutableStateOf(state.name.ifBlank { phoneModel }) }
    var code by rememberSaveable { mutableStateOf("") }
    var more by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val plain = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri)
    Scrolling(gap = 20, center = true) {
        val ring = if (opened) state.projects.flatMap { ringOf(it.board?.tasks.orEmpty(), it.board?.needsPerson.orEmpty()) } else emptyList()
        Eye(ring.ifEmpty { listOf(RingPart.Wait) }, if (opened) EyeMood.Watching else if (waiting) EyeMood.Half else EyeMood.Closed, 196.dp, gaze = EyeGaze.Down, spoken = false)
        Title(stringResource(if (opened) Res.string.pair_opened else Res.string.pair_title), 26.sp, align = TextAlign.Center)
        if (opened) return@Scrolling
        Text(stringResource(if (waiting) Res.string.pair_waiting_hint else Res.string.pair_hint), textAlign = TextAlign.Center)
        Panel(gap = 6) {
            Small(stringResource(Res.string.pair_phone_code))
            Code(state.code)
        }
        // A key that was taken out never comes in again: only a new one, with a new code, does.
        if (state.notice?.say == Say.Revoked && onLeft != null) {
            MainButton(stringResource(Res.string.pair_new_code), Modifier.fillMaxWidth()) { scope.launch { if (model.leave(hereOnly = true)) onLeft() } }
            return@Scrolling
        }
        if (waiting) {
            MainButton(stringResource(Res.string.pair_waiting), Modifier.fillMaxWidth(), enabled = false) {}
            PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { model.cancelPairing() }
            return@Scrolling
        }
        // In sight, not behind the button below: nobody can go on without it, and only the person knows it.
        Field(url, { url = it }, stringResource(Res.string.pair_hub), Modifier.fillMaxWidth(), placeholder = "https://hub.example.com", keys = plain)
        Field(
            code, { code = it.uppercase() }, stringResource(Res.string.pair_computer_code), Modifier.fillMaxWidth(), placeholder = "XXXX-XXXX-XXXX-XXXX", mono = true,
            keys = KeyboardOptions(KeyboardCapitalization.Characters, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
        )
        Small(stringResource(Res.string.pair_computer_code_hint), Modifier.fillMaxWidth())
        if (more) Field(name, { name = it.take(60) }, stringResource(Res.string.pair_name), Modifier.fillMaxWidth())
        MainButton(stringResource(Res.string.pair_connect), Modifier.fillMaxWidth(), enabled = url.isNotBlank() && name.isNotBlank() && code.isNotBlank()) { model.register(url.trim(), name.trim(), code) }
        if (!more) PlainButton(stringResource(Res.string.pair_name), Modifier.fillMaxWidth()) { more = true }
    }
}
