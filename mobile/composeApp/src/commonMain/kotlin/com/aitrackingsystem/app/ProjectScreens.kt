package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

private fun ProjectView.ring() = ringOf(board?.tasks.orEmpty(), board?.needsPerson.orEmpty())

@Composable
private fun ProjectView.eye(state: UiState) = if (state.away != null || on == false) EyeMood.Closed else if (manager?.running == true) EyeMood.Busy else EyeMood.Watching

/** "3 done, 1 running, 2 tasks wait for you". */
@Composable
private fun ProjectView.line(): String {
    val ring = ring()
    if (board == null) return stringResource(Res.string.project_no_board)
    val you = ring.count { it == RingPart.You }
    val bad = ring.count { it == RingPart.Bad }
    return listOfNotNull(
        stringResource(Res.string.project_line, ring.count { it == RingPart.Done }, ring.count { it == RingPart.Run }),
        if (you > 0) pluralStringResource(Res.plurals.eye_you, you, you) else null,
        if (bad > 0) pluralStringResource(Res.plurals.eye_bad, bad, bad) else null,
    ).joinToString(", ")
}

@Composable
fun ProjectsScreen(state: UiState, model: AppModel, go: (Place) -> Unit) = Scrolling(gap = 14) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Title(stringResource(Res.string.nav_projects), 28.sp, Modifier.weight(1f))
        IconButton(Icons.Settings, stringResource(Res.string.settings)) { go(Place.Settings) }
    }
    if (state.projects.isEmpty()) {
        Text(stringResource(Res.string.home_no_projects), color = Look.current.colors.strong)
        Text(stringResource(Res.string.home_no_projects_hint))
    }
    for (p in state.projects) Panel(Modifier.clickable { model.select(p.id); go(Place.Project) }) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Eye(p.ring().ifEmpty { listOf(RingPart.Wait) }, p.eye(state), 84.dp, gaze = EyeGaze.Right, spoken = false)
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Title(p.name, 17.sp)
                Text(p.line())
                p.computerName?.let { Small(stringResource(Res.string.project_managed, it)) }
            }
        }
    }
}

@Composable
fun ProjectScreen(view: ProjectView, state: UiState, model: AppModel, go: (Place) -> Unit) = Scrolling {
    BackTo(stringResource(Res.string.nav_projects)) { go(Place.Projects) }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Eye(view.ring().ifEmpty { listOf(RingPart.Wait) }, view.eye(state), 116.dp, gaze = EyeGaze.Down, spoken = false)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Title(view.name, 22.sp)
            Text(view.line())
        }
    }
    // Who wrote what is shown, and when: a hub that holds back news shows as an old time.
    val at = view.at
    val who = view.computerName
    if (at != null && who != null) Small(stringResource(Res.string.project_written, who, clockText(at)))
    val parts = view.ring()
    for (part in listOf(RingPart.You, RingPart.Bad, RingPart.Run, RingPart.Wait, RingPart.Done)) {
        val tasks = view.board?.tasks.orEmpty().filterIndexed { i, _ -> parts[i] == part }
        if (tasks.isNotEmpty()) Group(part, tasks) { model.send(view.id, "task.handBack", mapOf("task" to it.id)) }
    }
    LineButton(stringResource(Res.string.project_talk), Modifier.fillMaxWidth()) { go(Place.Chat) }
    LineButton(stringResource(Res.string.project_stop_all), Modifier.fillMaxWidth(), enabled = state.reaches(view.id), ink = Look.current.colors.bad) { model.send(view.id, "stop.all") }
}

@Composable
private fun Group(part: RingPart, tasks: List<BoardTask>, handBack: (BoardTask) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Small(
        stringResource(
            when (part) {
                RingPart.You -> Res.string.group_you
                RingPart.Bad -> Res.string.group_bad
                RingPart.Run -> Res.string.group_run
                RingPart.Wait -> Res.string.group_wait
                RingPart.Done -> Res.string.group_done
            },
        ),
    )
    val c = Look.current.colors
    Panel(edge = if (part == RingPart.You) c.warn else if (part == RingPart.Bad) c.bad else c.line, padding = PaddingValues(0.dp), gap = 0) {
        tasks.forEachIndexed { i, t ->
            if (i > 0) HorizontalDivider(color = c.line)
            TaskRow(t) { handBack(t) }
        }
    }
}

/** A task; tapped, it shows why it stands where it is. */
@Composable
private fun TaskRow(t: BoardTask, handBack: () -> Unit) {
    var open by rememberSaveable(t.id) { mutableStateOf(false) }
    val more = t.reason ?: t.last
    val stands = t.status == "blocked" || t.status == "review"
    Column(Modifier.fillMaxWidth().clickable(enabled = more != null || stands) { open = !open }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Small(t.id)
            t.agent?.let { Small(it, Modifier.weight(1f), align = TextAlign.End) }
        }
        Text(t.title, color = Look.current.colors.strong)
        if (open) {
            more?.let { Text(it, fontSize = 14.sp) }
            if (stands) LineButton(stringResource(Res.string.task_hand_back), Modifier.fillMaxWidth(), onClick = handBack)
        }
    }
}
