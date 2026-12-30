package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Newcomer
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Presence
import com.aitrackingsystem.shared.STRONG_KEY
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.launch

/** In the settings: the key that asks for the person, from making it to taking it out, or why this phone cannot have one. */
@Composable
fun StrongPanel(key: StrongView, state: UiState, model: Phone) = Panel {
    val scope = rememberCoroutineScope()
    val free = state.link == Link.Live && STRONG_KEY !in state.busy
    val name = stringResource(Res.string.strong_name, state.name.ifBlank { phoneModel })
    when (key.stage) {
        StrongView.Stage.Off, StrongView.Stage.Gone -> {
            if (key.stage == StrongView.Stage.Gone) Text(stringResource(Res.string.strong_gone), color = Look.current.colors.warn)
            Text(stringResource(Res.string.strong_text))
            if (key.able == Biometry.Ready) {
                MainButton(stringResource(if (key.stage == StrongView.Stage.Gone) Res.string.strong_again else Res.string.strong_make), Modifier.fillMaxWidth(), free) { scope.launch { model.setUpStrong(name) } }
            } else {
                // Not only that it cannot be had: what cannot be done without it, and where it is done instead.
                Text(stringResource(if (key.able == Biometry.NotSetUp) Res.string.strong_not_set_up else Res.string.strong_none), color = Look.current.colors.warn)
                Small(stringResource(Res.string.strong_without))
            }
        }
        StrongView.Stage.Waiting -> {
            if (key.doubt) Text(stringResource(Res.string.strong_doubt), color = Look.current.colors.warn)
            Text(stringResource(Res.string.strong_waiting), color = Look.current.colors.strong)
            Code(key.code)
            Small(stringResource(Res.string.strong_waiting_text))
            PlainButton(stringResource(Res.string.cancel)) { scope.launch { model.turnOffStrong(hereOnly = true) } }
        }
        StrongView.Stage.On -> {
            Text(stringResource(Res.string.strong_on), color = Look.current.colors.strong)
            Small(stringResource(Res.string.strong_on_text))
            Code(key.code, 15.sp)
            if (key.doubt) {
                Text(stringResource(Res.string.strong_doubt), color = Look.current.colors.warn)
                // The hub does not take the key any more, so it cannot be told.
                return@Panel Sure(stringResource(Res.string.strong_delete), { lines(stringResource(Res.string.strong_delete_text), lossText(viewOf(model.vault), false, key = true)) }, stringResource(Res.string.strong_delete_yes), true) { model.turnOffStrong(hereOnly = true) }
            }
            Sure(stringResource(Res.string.strong_turn_off), { lines(stringResource(Res.string.strong_turn_off_text), alongText(goWithStrong(state)), lossText(viewOf(model.vault), false, key = true)) }, stringResource(Res.string.strong_turn_off_yes), free) { model.turnOffStrong() }
        }
    }
}

/** A step that is asked once more where it stands. "text" is made only then: who goes with a device can be a long list, for each of many. */
@Composable
internal fun Sure(name: String, text: @Composable () -> String, yes: String, free: Boolean, work: suspend () -> Boolean) {
    var asking by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val bad = Look.current.colors.bad
    if (!asking) return LineButton(name, Modifier.fillMaxWidth(), free, ink = bad) { asking = true }
    Text(text(), color = Look.current.colors.strong)
    LineButton(yes, Modifier.fillMaxWidth(), free, ink = bad, edge = bad) {
        scope.launch {
            // Not confirmed: it stands there to be tried again.
            if (work()) asking = false
        }
    }
    PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { asking = false }
}

/** The devices this phone's fingerprint key let in. */
fun goWithStrong(state: UiState) = state.devices.find { it.own && it.strong }?.along.orEmpty()

/** What else goes when a device does, for the person to read before they confirm; empty: nothing. */
@Composable
fun alongText(along: List<DeviceView>, stranded: Boolean = false): String {
    val names = along.filter { !it.own }.map { if (it.known) it.name else stringResource(Res.string.device_unknown_code, it.code) }
    return listOfNotNull(
        if (names.isEmpty()) null else stringResource(Res.string.device_along, names.joinToString(", ")),
        if (along.none { it.own }) null else stringResource(if (stranded) Res.string.device_along_stranded else Res.string.device_along_own),
    ).joinToString("\n")
}

private fun lines(vararg texts: String) = texts.filter { it.isNotEmpty() }.joinToString("\n")

/** The devices the hub lets in: one more, or one less. Only with the key that asks; without it, where that is done. */
@Composable
fun DevicesPanel(state: UiState, model: Phone) = Panel {
    if (state.strong?.on != true) return@Panel Small(stringResource(Res.string.devices_computer))
    val free = state.link == Link.Live && STRONG_KEY !in state.busy
    LaunchedEffect(model) { model.watchPresence() }
    val others = state.devices.filter { !it.own }
    // What a device is that nobody vouched for is only its own word: it stands with neither.
    for ((title, group) in listOf(
        Res.string.devices_computers to others.filter { it.known && it.computer },
        Res.string.devices_phones to others.filter { it.known && !it.computer },
        Res.string.devices_others to others.filter { !it.known },
    )) {
        if (group.isEmpty()) continue
        Text(stringResource(title), Modifier.semantics { heading() }, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        for (d in group) {
            Device(d, state.present(d.kid, LocalNow.current), free, model)
            HorizontalDivider(color = Look.current.colors.line)
        }
    }
    LetIn(free, model)
}

@Composable
private fun Device(d: DeviceView, present: Presence?, free: Boolean, model: Phone) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    val name = if (d.known) d.name else stringResource(if (d.vault) Res.string.device_vault else Res.string.device_unknown)
    Text(name, color = Look.current.colors.strong)
    if (present != null) PresenceLine(present)
    Small(stringResource(if (d.vault) Res.string.device_vault_text else if (!d.known) Res.string.device_unknown_text else if (d.computer) Res.string.device_computer else if (d.strong) Res.string.device_strong else Res.string.device_phone))
    Code(d.code, 15.sp)
    Sure(
        stringResource(Res.string.device_take_out), { lines(stringResource(if (d.computer) Res.string.device_take_out_computer else Res.string.device_take_out_text, name), alongText(d.along, d.stranded)) },
        stringResource(Res.string.device_take_out_yes), free,
    ) { model.takeOut(d) }
}

/** Not by the dot's colour alone: the words say it too. */
@Composable
internal fun PresenceLine(p: Presence) = Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    if (p.on) Dot(Look.current.colors.ringDone)
    val at = p.at
    if (p.on) Small(stringResource(Res.string.device_on), color = Look.current.colors.strong)
    else Small(stringResource(Res.string.device_seen, if (at == null) stringResource(Res.string.device_seen_unknown) else ago(at)))
}

@Composable
private fun LetIn(free: Boolean, model: Phone) {
    var code by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<Newcomer?>(null) }
    val scope = rememberCoroutineScope()
    val d = found
    if (d == null) {
        Text(stringResource(Res.string.device_add), color = Look.current.colors.strong)
        Small(stringResource(Res.string.device_add_text))
        Field(code, { code = it }, stringResource(Res.string.device_add_code), Modifier.fillMaxWidth())
        LineButton(stringResource(Res.string.device_add_look), Modifier.fillMaxWidth(), free && code.isNotBlank()) { scope.launch { found = model.findDevice(code) } }
        return
    }
    // What it is, is the person's word: what the device says of itself is asked here before it is signed.
    Text(d.name, color = Look.current.colors.strong)
    Code(d.code, 15.sp)
    Text(stringResource(if (d.computer) Res.string.device_ask_computer else if (d.strong) Res.string.device_ask_strong else Res.string.device_ask))
    if (d.computer && d.strong) Text(stringResource(Res.string.device_ask_strong_too), color = Look.current.colors.warn)
    MainButton(stringResource(if (d.computer) Res.string.device_yes_computer else Res.string.device_yes), Modifier.fillMaxWidth(), free) {
        scope.launch {
            if (model.letIn(d)) {
                found = null
                code = ""
            }
        }
    }
    PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { found = null }
}
