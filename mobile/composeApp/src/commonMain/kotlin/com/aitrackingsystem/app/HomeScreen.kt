package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import org.jetbrains.compose.resources.pluralStringResource

/** The tasks of every project, as the eye shows them. */
fun UiState.ring(): List<RingPart> = projects.flatMap { ringOf(it.board?.tasks.orEmpty(), it.board?.needsPerson.orEmpty()) }

fun UiState.mood(): EyeMood = when {
    away != null -> EyeMood.Closed
    link == Link.Connecting -> EyeMood.Half
    projects.any { it.manager?.running == true } -> EyeMood.Busy
    else -> EyeMood.Watching
}

/** The eye: whether something waits for the person, and what, or why nothing can be known now. */
@Composable
fun HomeScreen(state: UiState, desk: Desk, ask: @Composable () -> Unit = {}) {
    val asks = state.projects.flatMap { p -> p.board?.waiting.orEmpty().map { p to it } }.sortedBy { it.second.since }
    val requests = state.projects.flatMap { p -> p.requests.map { p to it } }.sortedBy { it.second.since }
    Scrolling(gap = 14, center = asks.isEmpty() && requests.isEmpty()) {
        val stop = @Composable { m: Modifier -> StopPill(m) { desk.stop(state.projects.map { it.id }) } }
        val stops = state.projects.any { state.reaches(it.id) }
        // Beside the computer's name only where there is room for both: on a phone it left the name a few letters a line.
        val beside = wide && with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() } >= ROOM_FOR_STOP
        TopRow(state, desk.phone.vault != null, if (stops && beside) stop else null, desk.go)
        val ring = state.ring()
        val you = ring.count { it == RingPart.You }
        val (title, line) = headline(state, ring, you, requests.size + (desk.phone.vault?.view?.collectAsState()?.value?.wanted?.size ?: 0))
        // It says the headline and not the ring's own words: those would say that nothing waits when that is not known.
        Box(Modifier.fillMaxWidth(), Alignment.Center) {
            Eye(
                ring.ifEmpty { listOf(RingPart.Wait) }, state.mood(), 214.dp,
                Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.project_talk)) { desk.go(Place.Chat) }.semantics { contentDescription = title },
                gaze = if (you > 0) EyeGaze.Down else EyeGaze.Ahead, spoken = false,
            )
        }
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            Title(title, 24.sp, align = TextAlign.Center)
            Text(line, color = Look.current.colors.soft, fontSize = 14.sp, textAlign = TextAlign.Center)
        }
        // Before the cards: it is not looked for when it is needed.
        if (stops && !beside) stop(Modifier.fillMaxWidth())
        state.away?.let { AwayPanel(it, state, desk) }
        desk.phone.vault?.let { VaultNotice(it) { desk.go(Place.Vault) } }
        ask()
        for (p in state.projects) if (p.stale(state) || p.board?.newer == true) BoardAge(p, state)
        for ((p, r) in requests) key(p.id, r.from, r.id) { RequestCard(p, r, state, desk) }
        for ((p, w) in asks) key(p.id, w.id) { WaitingCard(p, w, state, desk) }
    }
}

/** Which computer it is and how it is, a line each, and the buttons, that keep their size. In large type the lines have a row of their own. */
@Composable
internal fun TopRow(state: UiState, vault: Boolean, stop: (@Composable (Modifier) -> Unit)?, go: (Place) -> Unit) = Column(Modifier.fillMaxWidth()) {
    val c = Look.current.colors
    val computer = @Composable { m: Modifier ->
        Row(
            m.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.comp_open)) { go(Place.Computers) }.heightIn(min = 48.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Dot(if (state.away != null) c.bad else if (state.link == Link.Live) c.ringDone else c.soft)
            Column(Modifier.weight(1f, fill = false)) {
                val (name, how) = statusText(state)
                name?.let { Text(it, color = c.text, fontSize = 13.sp, lineHeight = 1.3.em, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                // The time at its end is what it is read for: rather smaller than cut.
                Text(how, color = c.soft, fontSize = 13.sp, lineHeight = 1.3.em, maxLines = 1, overflow = TextOverflow.Ellipsis, autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 13.sp))
            }
            Icon(Icons.Right, null, Modifier.size(14.dp), tint = c.soft)
        }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        if (wide) computer(Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
        stop?.invoke(Modifier)
        if (vault) IconButton(Icons.Key, stringResource(Res.string.vault)) { go(Place.Vault) }
        IconButton(Icons.Settings, stringResource(Res.string.settings)) { go(Place.Settings) }
    }
    if (!wide) computer(Modifier.fillMaxWidth())
}

private val ROOM_FOR_STOP = 480.dp

/** It asks before it does it. */
@Composable
private fun StopPill(modifier: Modifier, onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    Row(
        modifier.clip(shape).border(1.dp, c.line, shape).clickable(role = Role.Button, onClick = onClick).heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(9.dp).background(c.bad, RoundedCornerShape(2.dp)))
        Small(stringResource(Res.string.stop_yes), color = c.strong)
    }
}

@Composable
private fun headline(state: UiState, ring: List<RingPart>, you: Int, requests: Int): Pair<String, String> {
    val running = ring.count { it == RingPart.Run }
    val known = state.projects.any { it.board?.needsPerson != null }
    val watched = state.projects.any { it.manager?.enabled == true }
    val manager = stringResource(if (watched) Res.string.home_manager_on else Res.string.home_manager_off)
    return when {
        state.away == Away.Hub -> stringResource(Res.string.away_title) to stringResource(Res.string.away_hub)
        state.away == Away.Computer -> stringResource(Res.string.away_title) to stringResource(Res.string.away_computer)
        state.away == Away.Refused -> stringResource(Res.string.away_title) to stringResource(Res.string.away_refused)
        state.away == Away.Clock -> stringResource(Res.string.away_title) to stringResource(Res.string.away_clock)
        state.link == Link.Connecting -> stringResource(Res.string.home_connecting) to stringResource(Res.string.home_connecting_hint)
        state.projects.isEmpty() -> stringResource(Res.string.home_no_projects) to stringResource(Res.string.home_no_projects_hint)
        state.projects.all { it.board == null } -> stringResource(Res.string.home_no_board) to stringResource(Res.string.home_no_board_hint)
        you > 0 -> pluralStringResource(Res.plurals.eye_you, you, you) to when {
            requests > 0 -> pluralStringResource(Res.plurals.eye_requests, requests, requests)
            watched -> stringResource(Res.string.home_rest)
            else -> manager
        }
        requests > 0 -> pluralStringResource(Res.plurals.eye_requests, requests, requests) to stringResource(Res.string.home_requests)
        known -> stringResource(Res.string.eye_nothing) to manager
        else -> (if (running > 0) pluralStringResource(Res.plurals.home_running, running, running) else stringResource(Res.string.home_none_running)) to stringResource(Res.string.home_unknown)
    }
}

/** The computer's name and "Live", or when it was last seen. No name while it is not known which one answers. */
@Composable
internal fun statusText(state: UiState): Pair<String?, String> {
    val names = state.projects.mapNotNull { it.computerName }.distinct().ifEmpty { state.computers.take(1).map { it.name } }
    val name = names.joinToString(", ").ifEmpty { stringResource(Res.string.status_computer) }
    val seen = state.seen
    return when {
        state.away != null -> name to if (seen != null) stringResource(Res.string.status_seen, clockText(seen)) else stringResource(Res.string.status_never)
        state.link == Link.Connecting -> null to stringResource(Res.string.status_connecting)
        else -> name to stringResource(Res.string.status_live)
    }
}

@Composable
private fun AwayPanel(away: Away, state: UiState, desk: Desk) = Panel {
    val board = state.projects.any { it.board != null }
    val why = when (away) {
        Away.Hub -> Res.string.away_hub_text
        Away.Computer -> Res.string.away_computer_text
        Away.Refused -> Res.string.away_refused_text
        Away.Clock -> Res.string.away_clock_text
    }
    Text(listOfNotNull(stringResource(why), if (board) stringResource(Res.string.away_board) else null).joinToString(" "), color = Look.current.colors.strong)
    Text(stringResource(Res.string.away_not_sent), color = Look.current.colors.warn)
    if (board) LineButton(stringResource(Res.string.away_open_board), Modifier.fillMaxWidth()) { desk.go(if (state.projects.size == 1) Place.Project else Place.Projects) }
    if (away == Away.Refused) LineButton(stringResource(Res.string.set_remove), Modifier.fillMaxWidth()) { desk.go(Place.Settings) }
    if (away != Away.Computer) LineButton(stringResource(Res.string.away_retry), Modifier.fillMaxWidth()) { desk.phone.retry() }
}
