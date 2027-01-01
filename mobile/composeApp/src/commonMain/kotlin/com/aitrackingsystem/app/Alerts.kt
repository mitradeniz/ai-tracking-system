package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Quiet

/** What a notification opens: a task, on the project's page a request that a chat prepared (its id), or the vault. It decides nothing. */
data class Opening(val project: String, val task: String? = null, val request: String? = null) {
    companion object {
        val Vault = Opening("")
    }
}

/** What the phone's system has to say about telling the person while the app is closed. Whether they want it is in Settings. */
@Stable
interface Alerts {
    /** The system shows this app's notifications. */
    val allowed: Boolean

    /** The system leaves the app its connection while the phone sleeps. */
    val unrestricted: Boolean

    /** The phone's maker has a switch of its own for apps that start by themselves. Whether it is on cannot be read. */
    val maker: Boolean

    /** On: asks the system for what is missing. */
    fun turn(on: Boolean)
    fun allow()
    fun unrestrict()
    fun openMaker()
}

/** Asked once, before the system's own questions, which do not say why. */
@Composable
fun AskAlerts(alerts: Alerts, settings: Settings, more: () -> Unit) {
    if (settings.asked) return
    Panel {
        Text(stringResource(Res.string.alerts_ask), color = Look.current.colors.strong)
        Text(stringResource(Res.string.alerts_why))
        Pairs(2) { i, m ->
            if (i == 0) MainButton(stringResource(Res.string.alerts_yes), m) {
                settings.wasAsked()
                alerts.turn(true)
                if (alerts.maker) more()
            } else LineButton(stringResource(Res.string.alerts_no), m) { settings.wasAsked() }
        }
    }
}

/** In the settings: on or off, what the system still holds back, and the hours without a sound. */
@Composable
fun AlertsPanel(alerts: Alerts, settings: Settings) = Panel {
    val c = Look.current.colors
    Toggle(stringResource(Res.string.alerts_on), settings.alerts) {
        settings.wasAsked()
        alerts.turn(it)
    }
    if (!settings.alerts) return@Panel Small(stringResource(Res.string.alerts_off_text))
    if (!alerts.allowed) Missing(stringResource(Res.string.alerts_not_allowed), stringResource(Res.string.alerts_allow), alerts::allow)
    if (!alerts.unrestricted) Missing(stringResource(Res.string.alerts_restricted), stringResource(Res.string.alerts_unrestrict), alerts::unrestrict)
    if (alerts.maker) {
        Small(stringResource(Res.string.alerts_maker))
        LineButton(stringResource(Res.string.alerts_open_maker), Modifier.fillMaxWidth(), onClick = alerts::openMaker)
    }
    HorizontalDivider(color = c.line)
    val quiet = settings.quiet
    Toggle(stringResource(Res.string.quiet), quiet != null) { settings.choose(if (it) Quiet.Usual else null) }
    Small(stringResource(Res.string.quiet_text))
    if (quiet != null) {
        Time(stringResource(Res.string.quiet_from), quiet.from) { settings.choose(quiet.copy(from = it)) }
        Time(stringResource(Res.string.quiet_to), quiet.to) { settings.choose(quiet.copy(to = it)) }
    }
}

@Composable
private fun Missing(text: String, button: String, onClick: () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Small(text, color = Look.current.colors.warn)
    LineButton(button, Modifier.fillMaxWidth(), onClick = onClick)
}

@Composable
private fun Toggle(name: String, on: Boolean, change: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = change).heightIn(min = 48.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    val c = Look.current.colors
    Text(name, Modifier.weight(1f), color = c.strong)
    // The row is what is touched and read out.
    Switch(on, null, colors = SwitchDefaults.colors(checkedTrackColor = c.main, checkedThumbColor = c.bg, uncheckedTrackColor = c.panel2, uncheckedThumbColor = c.soft, uncheckedBorderColor = c.line))
}

/** A minute of the day, as "23:30". */
internal fun timeText(minute: Int) = "${minute / 60}".padStart(2, '0') + ":" + "${minute % 60}".padStart(2, '0')

/** A time of day, by half hours. */
@Composable
private fun Time(name: String, minute: Int, change: (Int) -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    val time = timeText(minute)
    val (earlier, later) = stringResource(Res.string.quiet_earlier, name, time) to stringResource(Res.string.quiet_later, name, time)
    Text(name, Modifier.weight(1f), color = Look.current.colors.strong)
    LineButton("−", Modifier.semantics { contentDescription = earlier }) { change((minute + Quiet.DAY - 30) % Quiet.DAY) }
    Text(time, Modifier.widthIn(min = 52.dp), color = Look.current.colors.strong, textAlign = TextAlign.Center)
    LineButton("+", Modifier.semantics { contentDescription = later }) { change((minute + 30) % Quiet.DAY) }
}
