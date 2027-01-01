package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.Biometry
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
import org.jetbrains.compose.resources.pluralStringResource

/**
 * Short lines, each with how it stands now; what there is to read and to change is on a page of its own. What has to be looked after says so
 * here already. "go": to those pages.
 */
@Composable
fun SettingsScreen(state: UiState, model: Phone, settings: Settings, onLeft: (() -> Unit)?, alerts: Alerts?, keys: (() -> KeyPlaces)?, go: (Place) -> Unit = {}, vault: () -> Unit = {}, back: (() -> Unit)?) = Scrolling(gap = 20) {
    if (back != null) BackTo(stringResource(Res.string.back), back)
    Title(stringResource(Res.string.settings), 28.sp)
    // The hub does not take this phone any more: nothing else here helps, and the eye's button for it leads here.
    val out = state.away == Away.Refused
    if (out && onLeft != null) Remove(model, state, vault, onLeft)
    Doors(
        alerts?.let { alertsDoor(it, settings) { go(Place.Alerts) } },
        Door(stringResource(Res.string.set_look), stringResource(settings.look.words)) { go(Place.Look) },
        Door(stringResource(Res.string.set_language), settings.language?.let { Settings.Languages[it] } ?: stringResource(Res.string.set_language_phone)) { go(Place.Language) },
    )
    Section(stringResource(Res.string.set_connection)) {
        Doors(
            Door(stringResource(Res.string.devices_computers), statusText(state).let { (name, how) -> listOfNotNull(name, how).joinToString(" · ") }, if (state.away == null) Tone.Plain else Tone.Warn) { go(Place.Computers) },
            Door(stringResource(Res.string.set_hub), linkText(state), if (state.away == null) Tone.Plain else Tone.Warn) { go(Place.Hub) },
            state.computers.size.let { n -> Door(stringResource(Res.string.set_trusted), pluralStringResource(Res.plurals.set_trusted_n, n, n)) { go(Place.Devices) } },
            state.strong?.let { strongDoor(it) { go(Place.Strong) } },
        )
    }
    Section(stringResource(Res.string.set_this_phone)) {
        val places = placesOf(keys, state.strong?.stage)
        val soft = places != null && KeyPlace.Software in listOf(places.signs, places.opens)
        Doors(
            Door(stringResource(Res.string.set_phone), if (soft) stringResource(Res.string.keys_software) else state.name.ifEmpty { null }, if (soft) Tone.Warn else Tone.Plain) { go(Place.Phone) },
            if (out || onLeft == null) null else Door(stringResource(Res.string.set_remove), null, Tone.Bad) { go(Place.Remove) },
        )
    }
}

/** What has to be looked after in the settings of the notifications says so here already. */
@Composable
private fun alertsDoor(alerts: Alerts, settings: Settings, open: () -> Unit): Door {
    val quiet = settings.quiet
    return Door(
        stringResource(Res.string.set_alerts),
        when {
            !settings.alerts -> stringResource(Res.string.set_off)
            !alerts.allowed -> stringResource(Res.string.set_alerts_not_shown)
            !alerts.unrestricted -> stringResource(Res.string.set_alerts_late)
            quiet != null -> stringResource(Res.string.set_alerts_quiet, timeText(quiet.from), timeText(quiet.to))
            else -> stringResource(Res.string.set_on)
        },
        if (settings.alerts && !(alerts.allowed && alerts.unrestricted)) Tone.Warn else Tone.Plain, open,
    )
}

@Composable
private fun strongDoor(key: StrongView, open: () -> Unit): Door {
    val (says, tone) = when {
        key.doubt -> Res.string.set_strong_look to Tone.Warn
        key.stage == StrongView.Stage.On -> Res.string.set_strong_on to Tone.Plain
        key.stage == StrongView.Stage.Waiting -> Res.string.set_strong_waiting to Tone.Warn
        key.stage == StrongView.Stage.Gone -> Res.string.set_strong_gone to Tone.Warn
        key.able == Biometry.None -> Res.string.set_strong_none to Tone.Plain
        else -> Res.string.set_strong_off to Tone.Plain
    }
    return Door(stringResource(Res.string.set_strong), stringResource(says), tone, open)
}

/** How it stands between this phone, the hub and the computer. */
@Composable
private fun linkText(state: UiState) = stringResource(
    when (state.away) {
        Away.Hub -> Res.string.away_hub
        Away.Computer -> Res.string.away_computer
        Away.Refused -> Res.string.away_refused
        Away.Clock -> Res.string.away_clock
        null -> if (state.link == Link.Live) Res.string.set_live else Res.string.status_connecting
    },
)

private enum class Tone { Plain, Warn, Bad }

/** A line that leads to a page: what it is about, and how that stands now. */
private class Door(val name: String, val says: String?, val tone: Tone = Tone.Plain, val open: () -> Unit)

@Composable
private fun Doors(vararg all: Door?) = Panel(padding = PaddingValues(0.dp), gap = 0) {
    val c = Look.current.colors
    all.filterNotNull().forEachIndexed { i, w ->
        if (i > 0) HorizontalDivider(color = c.line)
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = w.open).heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(w.name, color = if (w.tone == Tone.Bad) c.bad else c.strong, fontWeight = FontWeight.Medium)
                w.says?.let { Small(it, color = if (w.tone == Tone.Warn) c.warn else c.soft) }
            }
            Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
        }
    }
}

/** A page that a line of the settings opens. "from": what goes back is called. */
@Composable
internal fun SettingsPage(title: String, from: String, back: () -> Unit, content: @Composable ColumnScope.() -> Unit) = Scrolling(gap = 20) {
    BackTo(from, back)
    Title(title, 28.sp)
    content()
}

@Composable
internal fun AlertsScreen(alerts: Alerts, settings: Settings, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_alerts), from, back) { AlertsPanel(alerts, settings) }

@Composable
internal fun LanguageScreen(settings: Settings, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_language), from, back) {
    OneOf(listOf(null) + Settings.Languages.keys, settings.language, { settings.speak(it) }) { tag ->
        Text(tag?.let { Settings.Languages[it] } ?: stringResource(Res.string.set_language_phone), Modifier.weight(1f), color = Look.current.colors.strong)
    }
}

@Composable
internal fun HubScreen(state: UiState, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_hub), from, back) {
    Panel {
        Fact(stringResource(Res.string.set_address), state.hubUrl)
        Fact(stringResource(Res.string.set_state), linkText(state))
    }
}

/** Whom this phone believes, by its own list, and whom the hub lets in. */
@Composable
internal fun DevicesScreen(state: UiState, model: Phone, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_trusted), from, back) {
    Section(stringResource(Res.string.set_computers)) {
        Panel {
            for (c in state.computers) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(c.name, color = Look.current.colors.strong)
                Code(c.code, 15.sp)
            }
            Small(stringResource(Res.string.set_code_check))
        }
    }
    if (state.strong != null) Section(stringResource(Res.string.set_devices)) { DevicesPanel(state, model) }
}

@Composable
internal fun StrongScreen(key: StrongView, state: UiState, model: Phone, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_strong), from, back) { StrongPanel(key, state, model) }

/** What this phone is called, the code the others know it by, and where its keys are. */
@Composable
internal fun PhoneScreen(state: UiState, keys: (() -> KeyPlaces)?, from: String, back: () -> Unit) = SettingsPage(stringResource(Res.string.set_this_phone), from, back) {
    Panel(gap = 2) {
        Text(state.name, color = Look.current.colors.strong)
        Code(state.code, 15.sp)
    }
    placesOf(keys, state.strong?.stage)?.let { KeysPanel(it) }
}

/** The line in the settings was the first time it was asked. */
@Composable
internal fun RemoveScreen(state: UiState, model: Phone, vault: () -> Unit, onLeft: () -> Unit, from: String, back: () -> Unit) =
    SettingsPage(stringResource(Res.string.set_remove), from, back) { Remove(model, state, vault, onLeft, back) }

/** Who keeps the phone's keys; null until that is known. "since": looked at again when it changes. */
@Composable
private fun placesOf(keys: (() -> KeyPlaces)?, since: Any?): KeyPlaces? {
    val at by produceState<KeyPlaces?>(null, keys, since) { value = keys?.let { withContext(Dispatchers.Default) { it() } } }
    return at
}

/** Who keeps the phone's keys, and what it means when that is not its secure hardware. */
@Composable
private fun KeysPanel(places: KeyPlaces) = Panel {
    KeyFact(stringResource(Res.string.keys_signs), places.signs, stringResource(Res.string.keys_signs_software))
    KeyFact(stringResource(Res.string.keys_opens), places.opens, stringResource(Res.string.keys_opens_software))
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
 * said, and "vault" leads to where a recovery is finished or tried. "back": it was asked once already, and this is where "no" leads.
 */
@Composable
private fun Remove(model: Phone, state: UiState, vault: () -> Unit, onLeft: () -> Unit, back: (() -> Unit)? = null) {
    val strong = state.strong?.stage == StrongView.Stage.On
    val along = goWithStrong(state)
    // The hub does not take the phone any more.
    val refused = state.away == Away.Refused
    var asking by rememberSaveable { mutableStateOf(back != null) }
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
            untold = false
            if (back != null) back() else asking = false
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
