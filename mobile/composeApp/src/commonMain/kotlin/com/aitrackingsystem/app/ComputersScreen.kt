package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Space
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Unsaid
import com.aitrackingsystem.shared.VitalLimit
import com.aitrackingsystem.shared.Vitals
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

/** From here on a bar warns: little is left. In percent, as on the desktop. */
private const val FULL = 90

/** The person's computers: whether each is connected, and how busy it is. What was so earlier says when, and what is not known says why. */
@Composable
fun ComputersScreen(state: UiState, model: Phone, back: () -> Unit) = Scrolling {
    LaunchedEffect(model) { model.watchVitals() }
    BackTo(stringResource(Res.string.back), back)
    Title(stringResource(Res.string.comp_title), 28.sp)
    // The same devices as in the settings, and only those that a device this phone trusts has called a computer.
    val computers = state.devices.filter { it.known && it.computer }
    for (c in computers) Computer(c, state)
    if (computers.isEmpty()) Text(stringResource(when (state.link) { Link.Live -> Res.string.comp_none; Link.Connecting -> Res.string.status_connecting; else -> Res.string.comp_why_no_hub }))
}

@Composable
private fun Computer(d: DeviceView, state: UiState) = Panel {
    val now = LocalNow.current
    val doing = state.doing(d.kid, now)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Title(d.name, 17.sp)
        state.present(d.kid, now)?.let { PresenceLine(it) }
    }
    doing.why?.let { Small(stringResource(whyText(it)), color = Look.current.colors.text) }
    doing.told?.let { told ->
        if (!doing.now) Small(stringResource(Res.string.comp_old, ago(told.at)), color = Look.current.colors.warn)
        Measures(told.vitals, doing.now)
        for (l in told.vitals.limits.orEmpty()) Small(limitText(l, now), color = if (doing.now) Look.current.colors.warn else Look.current.colors.soft)
        Small(told.vitals.app?.let { stringResource(Res.string.comp_version, it) } ?: stringResource(Res.string.comp_no_version))
    }
}

private fun whyText(why: Unsaid) = when (why) {
    Unsaid.Asking -> Res.string.comp_why_asking
    Unsaid.NoHub -> Res.string.comp_why_no_hub
    Unsaid.Later -> Res.string.comp_why_later
    Unsaid.HubOld -> Res.string.comp_why_hub_old
    Unsaid.Off -> Res.string.comp_why_off
    Unsaid.Silent -> Res.string.comp_why_silent
}

@Composable
private fun limitText(l: VitalLimit, now: Long) =
    stringResource(if (l.until <= now) Res.string.comp_limit_over else if (l.known) Res.string.comp_limit else Res.string.comp_limit_about, l.cli, clockText(l.until))

@Composable
private fun Measures(v: Vitals, now: Boolean) {
    val unknown = stringResource(Res.string.comp_not_known)
    Measure(stringResource(Res.string.comp_chats), v.chats?.let { if (it == 0) stringResource(Res.string.comp_chats_none) else pluralStringResource(Res.plurals.comp_chats_n, it, it) } ?: unknown, null, now)
    Measure(stringResource(Res.string.comp_cpu), v.cpu?.let { stringResource(Res.string.comp_busy, it) } ?: unknown, v.cpu ?: 0, now)
    Measure(stringResource(Res.string.comp_memory), v.memory?.let { free(it, 1024.0 * 1024 * 1024) } ?: unknown, used(v.memory), now)
    Measure(stringResource(Res.string.comp_disk), v.disk?.let { free(it, 1e9) } ?: unknown, used(v.disk), now)
}

private fun used(r: Space?): Int = r?.let { (100.0 * (it.total - it.free) / it.total + 0.5).toInt() } ?: 0

@Composable
private fun free(r: Space, unit: Double) = stringResource(Res.string.comp_free, gb(r.free, unit), gb(r.total, unit))

/** Memory is counted as its makers do (16 GB are 16 × 1024³), a disk as the Mac shows it. Below 10 with one place after the point. */
@Composable
private fun gb(bytes: Long, unit: Double): String {
    val tenths = (bytes / unit * 10 + 0.5).toLong()
    return if (tenths >= 100 || tenths % 10 == 0L) "${(bytes / unit + 0.5).toLong()}" else "${tenths / 10}${stringResource(Res.string.comp_point)}${tenths % 10}"
}

/** One line, and a bar for what has an end; one below the other in large type. A screen reader says it as one, and that it was so earlier. */
@Composable
private fun Measure(name: String, value: String, used: Int?, now: Boolean) {
    val c = Look.current.colors
    val says = stringResource(if (now) Res.string.comp_says else Res.string.comp_says_then, name, value)
    val ink = if (now) c.strong else c.soft
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = says }, Arrangement.spacedBy(6.dp)) {
        if (wide) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Small(name, Modifier.alignByBaseline())
            Text(value, Modifier.weight(1f).alignByBaseline(), color = ink, fontSize = 14.sp, textAlign = TextAlign.End)
        } else {
            Small(name)
            Text(value, color = ink, fontSize = 14.sp)
        }
        if (used != null) Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(c.barLeft)) {
            Box(Modifier.fillMaxWidth(used / 100f).fillMaxHeight().clip(CircleShape).background(if (!now) c.soft else if (used >= FULL) c.warn else c.barDone))
        }
    }
}
