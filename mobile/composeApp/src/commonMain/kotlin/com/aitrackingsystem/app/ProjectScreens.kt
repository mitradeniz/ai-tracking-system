package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.STRONG_KEY
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import com.aitrackingsystem.shared.shownId
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

fun ProjectView.ring() = ringOf(board?.tasks.orEmpty(), board?.needsPerson.orEmpty())

@Composable
private fun ProjectView.eye(state: UiState) = if (state.away != null || on == false) EyeMood.Closed else if (manager?.running == true) EyeMood.Busy else EyeMood.Watching

/** What is shown may not be how it is: its computer cannot be reached, or has written nothing for a day. */
@Composable
fun ProjectView.stale(state: UiState): Boolean = at.let { it != null && (state.away != null || on == false || LocalNow.current - it > 24 * 3_600_000L) }

/** Who wrote the board and when: a hub that holds back news shows as an old time. */
@Composable
fun BoardAge(view: ProjectView, state: UiState) {
    val at = view.at ?: return
    val c = Look.current.colors
    // The computer writes when something changed: while it is there, an old board says only that.
    val text = if (!view.stale(state)) Res.string.board_written else if (state.away != null || view.on == false) Res.string.board_old else Res.string.board_quiet
    Small(stringResource(text, view.computerName ?: stringResource(Res.string.status_computer), ago(at)), color = if (view.stale(state)) c.warn else c.soft)
    if (view.board?.newer == true) Small(stringResource(Res.string.board_newer), color = c.warn)
}

/** "3 done, 1 running, 2 tasks wait for you". */
@Composable
private fun ProjectView.line(state: UiState): String {
    val ring = ring()
    if (board == null) return stringResource(Res.string.project_no_board)
    val you = ring.count { it == RingPart.You }
    val bad = ring.count { it == RingPart.Bad }
    val run = ring.count { it == RingPart.Run }
    if (eye(state) == EyeMood.Busy && you + bad == 0) return stringResource(Res.string.eye_looking) + ", " + if (run > 0) pluralStringResource(Res.plurals.home_running, run, run) else stringResource(Res.string.home_none_running)
    return listOfNotNull(
        stringResource(Res.string.project_line, ring.count { it == RingPart.Done }, run),
        if (you > 0) pluralStringResource(Res.plurals.eye_you, you, you) else null,
        if (bad > 0) pluralStringResource(Res.plurals.eye_bad, bad, bad) else null,
    ).joinToString(", ")
}

@Composable
fun ProjectsScreen(state: UiState, desk: Desk) = Scrolling(gap = 14) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Title(stringResource(Res.string.nav_projects), 28.sp, Modifier.weight(1f))
        IconButton(Icons.Settings, stringResource(Res.string.settings)) { desk.go(Place.Settings) }
    }
    if (state.projects.isEmpty()) {
        Text(stringResource(Res.string.home_no_projects), color = Look.current.colors.strong)
        Text(stringResource(Res.string.home_no_projects_hint))
    }
    for (p in state.projects) Panel(Modifier.clickable { desk.phone.select(p.id); desk.go(Place.Project) }) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Eye(p.ring().ifEmpty { listOf(RingPart.Wait) }, p.eye(state), 84.dp, gaze = EyeGaze.Right, spoken = false)
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Title(p.shownName(), 17.sp)
                Text(p.line(state))
                p.computerName?.let { Small(stringResource(Res.string.project_managed, it)) }
                if (p.stale(state) || p.board?.newer == true) BoardAge(p, state)
            }
        }
    }
    if (state.projects.isNotEmpty()) Legend(state.ring())
}

/** What the ring's colours say. */
@Composable
private fun Legend(ring: List<RingPart>) {
    val c = Look.current.colors
    val marks = listOfNotNull(RingPart.You to c.ringYou, RingPart.Run to c.ringRun, RingPart.Done to c.ringDone, RingPart.Wait to c.ringWait, if (RingPart.Bad in ring) RingPart.Bad to c.bad else null)
    Pairs(marks.size) { i, m ->
        val (part, color) = marks[i]
        Row(m, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Box(Modifier.size(18.dp, if (part == RingPart.You) 7.dp else 3.dp).background(color, CircleShape))
            Small(stringResource(partName(part)))
        }
    }
}

/** Its name; before a board of it was opened the app's own words, as an id is only what the hub says. */
@Composable
fun ProjectView.shownName(): String = name.ifEmpty { stringResource(Res.string.project_unopened) }

@Composable
fun ProjectScreen(view: ProjectView, state: UiState, desk: Desk) = Scrolling {
    BackTo(stringResource(Res.string.nav_projects)) { desk.go(Place.Projects) }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Eye(view.ring().ifEmpty { listOf(RingPart.Wait) }, view.eye(state), 116.dp, gaze = EyeGaze.Down, spoken = false)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Title(view.shownName(), 22.sp)
            Text(view.line(state))
        }
    }
    BoardAge(view, state)
    val parts = view.ring()
    for (part in listOf(RingPart.You, RingPart.Bad, RingPart.Run, RingPart.Wait, RingPart.Done)) {
        val tasks = view.board?.tasks.orEmpty().filterIndexed { i, _ -> parts[i] == part }
        if (tasks.isNotEmpty()) Group(part, view, tasks) { desk.open(view.id, it.id) }
    }
    AccessPanel(view, state, desk)
    LineButton(stringResource(Res.string.info_title), Modifier.fillMaxWidth()) { desk.go(Place.Info) }
    LineButton(stringResource(Res.string.project_talk), Modifier.fillMaxWidth()) { desk.go(Place.Chat) }
    LineButton(stringResource(Res.string.project_stop_all), Modifier.fillMaxWidth(), enabled = state.reaches(view.id), ink = Look.current.colors.bad) { desk.stop(listOf(view.id)) }
    if (state.left(view)) Left(view, state, desk)
}

/** No computer shares it any more: it can be deleted on the hub, with the key that asks for the person; without it, where that is done. */
@Composable
private fun Left(view: ProjectView, state: UiState, desk: Desk) = Panel {
    Text(stringResource(Res.string.project_left))
    if (view.name.isEmpty()) view.shownId()?.let { Small(stringResource(Res.string.project_hub_id, it)) }
    if (state.strong?.on != true) return@Panel Small(stringResource(Res.string.project_remove_computer))
    Sure(stringResource(Res.string.project_remove), { stringResource(Res.string.project_remove_text) }, stringResource(Res.string.project_remove_yes), STRONG_KEY !in state.busy) { desk.phone.removeProject(view.id) }
}

@Composable
private fun Group(part: RingPart, view: ProjectView, tasks: List<BoardTask>, open: (BoardTask) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Small(stringResource(partName(part)), Modifier.semantics { heading() })
    val c = Look.current.colors
    Panel(edge = if (part == RingPart.You) c.warn else if (part == RingPart.Bad) c.bad else c.line, padding = PaddingValues(0.dp), gap = 0) {
        tasks.forEachIndexed { i, t ->
            if (i > 0) HorizontalDivider(color = c.line)
            TaskRow(t, view.board?.chat(t.agent)) { open(t) }
        }
    }
}

/** One line; in large type the number and the chat stand above the title. */
@Composable
private fun TaskRow(t: BoardTask, who: String?, open: () -> Unit) {
    val title = @Composable { m: Modifier ->
        Column(m, Arrangement.spacedBy(2.dp)) {
            Text(t.title, color = Look.current.colors.strong)
            t.away.firstOrNull()?.let { a ->
                val why = awayText(a, short = true)
                Small(if (t.away.size == 1) why else pluralStringResource(Res.plurals.elsewhere_more, t.away.size - 1, why, t.away.size - 1))
            }
        }
    }
    val row = Modifier.fillMaxWidth().clickable(onClick = open).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp)
    if (wide) Row(row, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Small(t.id, Modifier.widthIn(min = 40.dp, max = 96.dp))
        title(Modifier.weight(1f))
        who?.let { Small(it, Modifier.widthIn(max = 110.dp), align = TextAlign.End) }
    } else Column(row, Arrangement.spacedBy(4.dp)) {
        Small(listOfNotNull(t.id, who).joinToString(" · "))
        title(Modifier)
    }
}
