package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

/** The tasks of every project, as the eye shows them. */
fun UiState.ring(): List<RingPart> = projects.flatMap { ringOf(it.board?.tasks.orEmpty(), it.board?.needsPerson.orEmpty()) }

fun UiState.mood(): EyeMood = when {
    away != null -> EyeMood.Closed
    link == Link.Connecting -> EyeMood.Half
    projects.any { it.manager?.running == true } -> EyeMood.Busy
    else -> EyeMood.Watching
}

/** The eye: whether something waits for the person, or why nothing can be known now. */
@Composable
fun HomeScreen(state: UiState, model: AppModel, go: (Place) -> Unit) = Scrolling(center = true) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Dot(if (state.away != null) Look.current.colors.bad else if (state.link == Link.Live) Look.current.colors.ringDone else Look.current.colors.soft)
        Small(statusText(state), Modifier.weight(1f))
        IconButton(Icons.Settings, stringResource(Res.string.settings)) { go(Place.Settings) }
    }
    val ring = state.ring()
    val you = ring.count { it == RingPart.You }
    val (title, line) = headline(state, ring, you)
    // It says the headline and not the ring's own words: those would say that nothing waits when that is not known.
    Eye(
        ring.ifEmpty { listOf(RingPart.Wait) }, state.mood(), 214.dp,
        Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.project_talk)) { go(Place.Chat) }.semantics { contentDescription = title },
        gaze = if (you > 0) EyeGaze.Down else EyeGaze.Ahead, spoken = false,
    )
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
        Title(title, 24.sp, align = TextAlign.Center)
        Text(line, color = Look.current.colors.soft, fontSize = 14.sp, textAlign = TextAlign.Center)
    }
    state.away?.let { AwayPanel(it, state, model, go) }
}

@Composable
private fun headline(state: UiState, ring: List<RingPart>, you: Int): Pair<String, String> {
    val running = ring.count { it == RingPart.Run }
    val known = state.projects.any { it.board?.needsPerson != null }
    val manager = stringResource(if (state.projects.any { it.manager?.enabled == true }) Res.string.home_manager_on else Res.string.home_manager_off)
    return when {
        state.away == Away.Hub -> stringResource(Res.string.away_title) to stringResource(Res.string.away_hub)
        state.away == Away.Computer -> stringResource(Res.string.away_title) to stringResource(Res.string.away_computer)
        state.away == Away.Refused -> stringResource(Res.string.away_title) to stringResource(Res.string.away_refused)
        state.link == Link.Connecting -> stringResource(Res.string.home_connecting) to stringResource(Res.string.home_connecting_hint)
        state.projects.isEmpty() -> stringResource(Res.string.home_no_projects) to stringResource(Res.string.home_no_projects_hint)
        you > 0 -> pluralStringResource(Res.plurals.eye_you, you, you) to stringResource(Res.string.home_rest)
        known -> stringResource(Res.string.eye_nothing) to manager
        else -> (if (running > 0) pluralStringResource(Res.plurals.home_running, running, running) else stringResource(Res.string.home_none_running)) to stringResource(Res.string.home_unknown)
    }
}

/** "Mac mini, live", or when it was last seen. */
@Composable
fun statusText(state: UiState): String {
    val names = state.projects.mapNotNull { it.computerName }.distinct().ifEmpty { state.computers.take(1).map { it.name } }
    val name = names.joinToString(", ").ifEmpty { stringResource(Res.string.status_computer) }
    val seen = state.seen
    return when {
        state.away != null && seen != null -> stringResource(Res.string.status_seen, name, clockText(seen))
        state.away != null -> stringResource(Res.string.status_never, name)
        state.link == Link.Connecting -> stringResource(Res.string.status_connecting)
        else -> stringResource(Res.string.status_live, name)
    }
}

@Composable
private fun AwayPanel(away: Away, state: UiState, model: AppModel, go: (Place) -> Unit) = Panel {
    val board = state.projects.any { it.board != null }
    val why = when (away) {
        Away.Hub -> Res.string.away_hub_text
        Away.Computer -> Res.string.away_computer_text
        Away.Refused -> Res.string.away_refused_text
    }
    Text(listOfNotNull(stringResource(why), if (board) stringResource(Res.string.away_board) else null).joinToString(" "), color = Look.current.colors.strong)
    Text(stringResource(Res.string.away_not_sent), color = Look.current.colors.warn)
    if (board) LineButton(stringResource(Res.string.away_open_board), Modifier.fillMaxWidth()) { go(if (state.projects.size == 1) Place.Project else Place.Projects) }
    if (away == Away.Refused) LineButton(stringResource(Res.string.set_remove), Modifier.fillMaxWidth()) { go(Place.Settings) }
    if (away != Away.Computer) LineButton(stringResource(Res.string.away_retry), Modifier.fillMaxWidth()) { model.retry() }
}
