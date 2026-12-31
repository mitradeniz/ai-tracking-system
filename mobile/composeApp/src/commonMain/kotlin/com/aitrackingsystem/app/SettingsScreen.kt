package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.KeyPlace
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SettingsScreen(state: UiState, model: Phone, settings: Settings, onLeft: (() -> Unit)?, alerts: Alerts?, keys: (() -> KeyPlaces)?, computers: () -> Unit = {}, vault: () -> Unit = {}, look: () -> Unit = {}, back: (() -> Unit)?) = Scrolling(gap = 20) {
    if (back != null) BackTo(stringResource(Res.string.back), back)
    Title(stringResource(Res.string.settings), 28.sp)
    val remove = @Composable { if (onLeft != null) Remove(model, state.strong?.stage == StrongView.Stage.On, goWithStrong(state), state.away == Away.Refused, vault, onLeft) }
    // The hub does not take this phone any more: nothing else here helps, and the eye's button for it leads here.
    val out = state.away == Away.Refused
    if (out) remove()
    if (alerts != null) Section(stringResource(Res.string.set_alerts)) { AlertsPanel(alerts, settings) }
    Section(stringResource(Res.string.set_look)) {
        val c = Look.current.colors
        Panel(Modifier.clip(RoundedCornerShape(Look.current.radius)).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.set_look), onClick = look), padding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Eye(EXAMPLE_RING, EyeMood.Watching, 44.dp, spoken = false)
                Text(stringResource(settings.look.words), Modifier.weight(1f), color = c.strong)
                Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
            }
        }
    }
    Section(stringResource(Res.string.set_language)) {
        OneOf(listOf(null) + Settings.Languages.keys, settings.language, { settings.speak(it) }) { tag ->
            Text(tag?.let { Settings.Languages[it] } ?: stringResource(Res.string.set_language_phone), Modifier.weight(1f), color = Look.current.colors.strong)
        }
    }
    Section(stringResource(Res.string.set_connection)) {
        Panel {
            Fact(stringResource(Res.string.set_hub), state.hubUrl)
            Fact(
                stringResource(Res.string.set_state),
                stringResource(
                    when (state.away) {
                        Away.Hub -> Res.string.away_hub
                        Away.Computer -> Res.string.away_computer
                        Away.Refused -> Res.string.away_refused
                        Away.Clock -> Res.string.away_clock
                        null -> if (state.link == Link.Live) Res.string.set_live else Res.string.status_connecting
                    },
                ),
            )
        }
        LineButton(stringResource(Res.string.comp_open), Modifier.fillMaxWidth(), onClick = computers)
    }
    Section(stringResource(Res.string.set_computers)) {
        Panel {
            for (c in state.computers) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(c.name, color = Look.current.colors.strong)
                Code(c.code, 15.sp)
            }
            Small(stringResource(Res.string.set_code_check))
        }
    }
    state.strong?.let {
        Section(stringResource(Res.string.set_strong)) { StrongPanel(it, state, model) }
        Section(stringResource(Res.string.set_devices)) { DevicesPanel(state, model) }
    }
    Section(stringResource(Res.string.set_this_phone)) {
        Panel(gap = 2) {
            Text(state.name, color = Look.current.colors.strong)
            Code(state.code, 15.sp)
        }
        KeysPanel(keys, state.strong?.stage)
        if (!out) remove()
    }
}

/** Who keeps the phone's keys, and what it means when that is not its secure hardware. "since": looked at again when it changes. */
@Composable
private fun KeysPanel(keys: (() -> KeyPlaces)?, since: Any?) {
    val at by produceState<KeyPlaces?>(null, keys, since) { value = keys?.let { withContext(Dispatchers.Default) { it() } } }
    val places = at ?: return
    Panel {
        KeyFact(stringResource(Res.string.keys_signs), places.signs, stringResource(Res.string.keys_signs_software))
        KeyFact(stringResource(Res.string.keys_opens), places.opens, stringResource(Res.string.keys_opens_software))
    }
}

@Composable
private fun KeyFact(name: String, place: KeyPlace, means: String) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    val soft = place == KeyPlace.Software
    Small(name)
    Text(
        stringResource(when (place) { KeyPlace.Hardware -> Res.string.keys_hardware; KeyPlace.Software -> Res.string.keys_software; KeyPlace.Unknown -> Res.string.keys_unknown }),
        color = if (soft) Look.current.colors.warn else Look.current.colors.strong,
    )
    if (soft) Small(means)
}

/**
 * Takes the phone out, asked twice; on this phone alone only when the hub could not be told. A vault on this phone goes with it: that is
 * said, and "vault" leads to where a recovery is finished or tried. "refused": the hub does not take the phone any more.
 */
@Composable
private fun Remove(model: Phone, strong: Boolean, along: List<DeviceView>, refused: Boolean, vault: () -> Unit, onLeft: () -> Unit) {
    var asking by rememberSaveable { mutableStateOf(false) }
    var untold by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val bad = Look.current.colors.bad
    if (!asking) return LineButton(stringResource(Res.string.set_remove), Modifier.fillMaxWidth(), ink = bad) { asking = true }
    val v = viewOf(model.vault)
    val loss = lossOf(v)
    var known by remember(loss) { mutableStateOf(false) }
    Panel(edge = bad) {
        Text(stringResource(if (untold) Res.string.set_remove_untold else Res.string.set_remove_text), color = Look.current.colors.strong)
        if (strong) Small(stringResource(Res.string.set_remove_strong))
        if (strong && !untold && along.isNotEmpty()) Text(alongText(along), color = Look.current.colors.strong)
        if (loss != VaultLoss.None) Text(lossText(v, refused), color = Look.current.colors.warn)
        // The hub gives the vault to no phone that it refuses, so there it leads nowhere.
        if (!refused && loss == VaultLoss.OnlyKeys) MainButton(stringResource(Res.string.loss_finish), Modifier.fillMaxWidth(), onClick = vault)
        if (!refused && loss == VaultLoss.Untried) MainButton(stringResource(Res.string.vault_untried_try), Modifier.fillMaxWidth(), onClick = vault)
        if (loss.grave) Check(stringResource(Res.string.loss_known), known) { known = it }
        LineButton(stringResource(if (untold) Res.string.set_remove_here else Res.string.set_remove_yes), Modifier.fillMaxWidth(), enabled = !busy && v?.busy != true && v?.stage != VaultView.Stage.Loading && (!loss.grave || known), ink = bad) {
            busy = true
            scope.launch {
                if (model.leave(hereOnly = untold)) onLeft() else untold = true
                busy = false
            }
        }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) {
            asking = false
            untold = false
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
    Small(title)
    content()
}

@Composable
private fun Fact(name: String, value: String) = Column {
    Small(name)
    Text(value, color = Look.current.colors.strong)
}
