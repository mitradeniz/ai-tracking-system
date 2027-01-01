package com.aitrackingsystem.app

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Progress
import com.aitrackingsystem.shared.LeftOpen
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.STRONG_KEY
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.barWidths
import com.aitrackingsystem.shared.doneAsking
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.lastDone
import com.aitrackingsystem.shared.nextUp
import com.aitrackingsystem.shared.progressOf
import com.aitrackingsystem.shared.progressPart
import com.aitrackingsystem.shared.ringOf
import com.aitrackingsystem.shared.shownId
import com.aitrackingsystem.shared.talksOf
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.pluralStringResource

fun ProjectView.ring() = ringOf(board?.tasks.orEmpty(), board?.needsPerson.orEmpty())

/** How far it is; null: no board of it has come yet. */
fun ProjectView.progress(): Progress? = board?.let { progressOf(it.tasks, it.needsPerson.orEmpty()) }

fun ProjectView.eye(state: UiState) = if (state.away != null || on == false) EyeMood.Closed else if (manager?.running == true) EyeMood.Busy else EyeMood.Watching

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

/** "85% · 1 task waits for you", for a line of its own in a list. */
@Composable
fun ProjectView.shortly(): String {
    val p = progress() ?: return stringResource(Res.string.project_no_board)
    if (p.total == 0) return stringResource(Res.string.progress_none)
    val then = when {
        p.left == 0 -> stringResource(Res.string.progress_all)
        p.you > 0 -> pluralStringResource(Res.plurals.eye_you, p.you, p.you)
        p.bad > 0 -> pluralStringResource(Res.plurals.eye_bad, p.bad, p.bad)
        p.run > 0 -> stringResource(Res.string.progress_running, p.run)
        else -> stringResource(Res.string.progress_still)
    }
    return stringResource(Res.string.progress_percent, p.percent) + " · " + then
}

/** Its name; before a board of it was opened the app's own words, as an id is only what the hub says. */
@Composable
fun ProjectView.shownName(): String = name.ifEmpty { stringResource(Res.string.project_unopened) }

/** What the manager of this project does now. */
@Composable
fun ProjectView.managerWords(state: UiState): String = stringResource(
    when {
        state.away != null -> Res.string.away_title
        manager?.running == true && talksOf(manager!!).any { it.canStop } -> Res.string.chat_reading
        manager?.running == true -> Res.string.chat_looking
        manager?.enabled == true -> Res.string.chat_watching
        else -> Res.string.chat_off
    },
)

/** How many of what comes next stand there at once, among all the others. */
private const val NEXT_SHOWN = 2
/** How many of a part that was chosen, and how many more each time. */
private const val STEP = 20

/** The page of one project, with the others a touch away above it. "sought": the request to go to, once; "found": it was. */
@Composable
fun ProjectScreen(view: ProjectView, state: UiState, desk: Desk, sought: String? = null, found: () -> Unit = {}) = Scrolling(gap = 12) {
    Picker(view, state, desk)
    val progress = view.progress()
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        ProjectEye(progress, view.eye(state), if (wide) 72.dp else 60.dp, gaze = EyeGaze.Down)
        if (progress == null || progress.total == 0) Text(progressWords(progress), Modifier.weight(1f), color = Look.current.colors.strong)
        else HowFar(progress, Modifier.weight(1f))
        // Its dots stand at the edge of the text, the finger's room goes on beyond it.
        Box(Modifier.width(36.dp).wrapContentWidth(Alignment.Start, unbounded = true)) { More(view, state, desk) }
    }
    if (view.stale(state) || view.board?.newer == true) BoardAge(view, state)
    if (state.left(view)) Left(view, state, desk)
    val board = view.board
    val parts = board?.let { b -> b.tasks.groupBy { progressPart(it, b.needsPerson.orEmpty()) } }.orEmpty()
    fun count(part: RingPart) = parts[part].orEmpty().size + if (part == RingPart.You) view.requests.size else 0
    var chosen by rememberSaveable { mutableStateOf<RingPart?>(null) }
    // What is looked for is not hidden, and a part that is not offered any more hides nothing.
    if (sought != null) chosen = null
    val only = chosen?.takeIf { it != RingPart.Bad || count(it) > 0 }
    if (progress != null && progress.total > 0) Strip(only) {
        for (part in FILTERS) if (part != RingPart.Bad || count(part) > 0) Pill(stringResource(filterName(part)), count(part), part == only, Role.Checkbox, hot = part == RingPart.You) { chosen = if (part == only) null else part }
    }
    if (only == null || only == RingPart.You) for (r in view.requests) key(r.from, r.id) {
        val place = remember { BringIntoViewRequester() }
        // Before it has its place on the page there is nowhere to go to, and the asking would come to nothing.
        var placed by remember { mutableStateOf(false) }
        Box(Modifier.bringIntoViewRequester(place).onPlaced { placed = true }) { RequestCard(view, r, state, desk) }
        if (r.id == sought && placed) LaunchedEffect(sought) {
            place.bringIntoView()
            found()
        }
    }
    if (board == null || board.tasks.isEmpty()) return@Scrolling
    val c = Look.current.colors
    val open = { t: BoardTask -> desk.open(view.id, t.id) }
    val chat = { t: BoardTask -> board.chat(t.agent) }
    val stands: @Composable (RingPart) -> Unit = { part -> parts[part]?.let { Standing(part, it, board, open) } }
    when (only) {
        null -> {
            stands(RingPart.You)
            if (count(RingPart.Bad) > 0) Group(stringResource(filterName(RingPart.Bad))) { stands(RingPart.Bad) }
            parts[RingPart.Run]?.let { Group(stringResource(filterName(RingPart.Run))) { Tasks { Rows(it, open, more = chat) } } }
            parts[RingPart.Wait]?.let { all ->
                // One more is as long as the button that would show it.
                val short = all.size > NEXT_SHOWN + 1
                var whole by rememberSaveable { mutableStateOf(false) }
                Group(stringResource(filterName(RingPart.Wait))) {
                    Tasks {
                        Rows(nextUp(all).take(if (short && !whole) NEXT_SHOWN else all.size), open, more = chat)
                        if (short) RowButton(if (whole) stringResource(Res.string.tasks_fewer) else pluralStringResource(Res.plurals.tasks_more, all.size - NEXT_SHOWN, all.size - NEXT_SHOWN)) { whole = !whole }
                    }
                }
            }
            // Done stays done: they are among the finished ones too, and in no number of what waits for the person.
            doneAsking(board.tasks).takeIf { it.isNotEmpty() }?.let { Group(stringResource(Res.string.tasks_done_asks)) { Tasks { Rows(it, open, c.text, chat) } } }
            // Nothing but what is done: then that is what there is to see.
            if (parts.keys == setOf(RingPart.Done)) Done(board.tasks, open)
        }
        RingPart.You, RingPart.Bad -> stands(only)
        RingPart.Run -> parts[only]?.let { Tasks { Rows(it, open, more = chat) } }
        RingPart.Wait -> parts[only]?.let { InSteps(nextUp(it), Res.string.tasks_further) { some -> Rows(some, open, more = chat) } }
        RingPart.Done -> if (only in parts) Done(board.tasks, open)
    }
    if (only != null) {
        if (count(only) == 0) Text(stringResource(Res.string.filter_none))
        PlainButton(stringResource(Res.string.filter_all), Modifier.fillMaxWidth()) { chosen = null }
    }
}

/** The one that was opened is gone, or there is none at all: its place is not left to another one. */
@Composable
fun NoProject(state: UiState, desk: Desk) = Scrolling {
    if (state.projects.isEmpty()) {
        Title(stringResource(Res.string.nav_projects), 28.sp)
        Text(stringResource(Res.string.home_no_projects), color = Look.current.colors.strong)
        Text(stringResource(Res.string.home_no_projects_hint))
    } else {
        Projects(null, state, desk)
        Text(stringResource(Res.string.project_gone), color = Look.current.colors.strong)
    }
}

/** Which project it is, and the way to the others. With one there is nothing to choose. */
@Composable
private fun Picker(view: ProjectView, state: UiState, desk: Desk) =
    if (state.projects.size > 1) Projects(view.id, state, desk) else Title(view.shownName(), 21.sp)

/** Each with how much of it waits for the person. */
@Composable
private fun Projects(chosen: String?, state: UiState, desk: Desk) = Strip(chosen) {
    val asks = state.asks()
    for (p in state.projects) Pill(p.shownName(), asks.filter { it.view.id == p.id }.count().takeIf { it > 0 }, p.id == chosen) {
        desk.phone.select(p.id)
        desk.go(Place.Project)
    }
}

/** What the tasks can be chosen by, in this order. "Blocked" only when something is. */
private val FILTERS = listOf(RingPart.You, RingPart.Bad, RingPart.Run, RingPart.Wait, RingPart.Done)

private fun filterName(part: RingPart) = when (part) {
    RingPart.You -> Res.string.filter_you
    RingPart.Bad -> Res.string.group_bad
    RingPart.Run -> Res.string.filter_run
    RingPart.Wait -> Res.string.group_wait
    RingPart.Done -> Res.string.filter_done
}

/** No computer shares it any more: it can be deleted on the hub, with the key that asks for the person; without it, where that is done. */
@Composable
private fun Left(view: ProjectView, state: UiState, desk: Desk) = Panel {
    Text(stringResource(Res.string.project_left))
    if (view.name.isEmpty()) view.shownId()?.let { Small(stringResource(Res.string.project_hub_id, it)) }
    if (state.strong?.on != true) return@Panel Small(stringResource(Res.string.project_remove_computer))
    Sure(stringResource(Res.string.project_remove), { stringResource(Res.string.project_remove_text) }, stringResource(Res.string.project_remove_yes), STRONG_KEY !in state.busy) { desk.phone.removeProject(view.id) }
}

/** The percentage, what it comes from, and the same as a bar. */
@Composable
private fun HowFar(p: Progress, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(6.dp)) {
    val c = Look.current.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(stringResource(Res.string.progress_percent, p.percent), Modifier.alignByBaseline(), color = c.strong, fontSize = if (wide) 28.sp else 22.sp, fontWeight = FontWeight.Bold, lineHeight = 1.15.em, maxLines = 1)
        Small(pluralStringResource(Res.plurals.progress_done_of, p.total, p.done, p.total), Modifier.alignByBaseline())
    }
    ProgressBar(p, 8.dp)
}

/** How far it is, a part for each colour; without a board only the empty bar. Silent for a screen reader: the words around it say all of it. */
@Composable
internal fun ProgressBar(p: Progress?, height: Dp) {
    val c = Look.current.colors
    val parts = p?.parts().orEmpty().ifEmpty { listOf(RingPart.Wait to 1) }
    fun color(part: RingPart) = when (part) {
        RingPart.Done -> c.barDone
        RingPart.Run -> c.barRun
        RingPart.You -> c.barYou
        RingPart.Bad -> c.bad
        RingPart.Wait -> c.barLeft
    }
    Canvas(Modifier.fillMaxWidth().height(height).clip(CircleShape)) {
        val gap = 2.dp.toPx()
        var x = 0f
        barWidths(parts.map { it.second }, size.width - gap * (parts.size - 1), 4.dp.toPx()).forEachIndexed { i, w ->
            drawRect(color(parts[i].first), Offset(x, 0f), Size(w, size.height))
            x += w + gap
        }
    }
}

/** What is about the project itself, behind the three dots. */
@Composable
private fun More(view: ProjectView, state: UiState, desk: Desk) {
    var open by rememberSaveable { mutableStateOf(false) }
    fun pick(what: () -> Unit) {
        open = false
        what()
    }
    IconButton(Icons.More, stringResource(Res.string.project_more)) { open = true }
    if (open) Sheet({ open = false }) {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            Title(view.shownName(), 19.sp, align = TextAlign.Center)
            Small(listOfNotNull(stringResource(Res.string.nav_manager) + ": " + view.managerWords(state), view.computerName?.let { stringResource(Res.string.project_managed, it) }).joinToString(" · "), align = TextAlign.Center)
            BoardAge(view, state)
        }
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            LineButton(stringResource(Res.string.info_title), Modifier.fillMaxWidth()) { pick { desk.go(Place.Info) } }
            LineButton(stringResource(Res.string.access_chats), Modifier.fillMaxWidth()) { pick { desk.go(Place.Access) } }
            LineButton(stringResource(Res.string.project_stop_all), Modifier.fillMaxWidth(), enabled = state.reaches(view.id), ink = Look.current.colors.bad) { pick { desk.stop(listOf(view.id)) } }
            PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { open = false }
        }
    }
}

/** What waits for the person, or is blocked: a line for each with what it asks, or why. What is to be done stands on its page. */
@Composable
private fun Standing(part: RingPart, tasks: List<BoardTask>, board: BoardDoc, open: (BoardTask) -> Unit) {
    val c = Look.current.colors
    Panel(edge = if (part == RingPart.You) c.barYou else c.bad, padding = PaddingValues(0.dp), gap = 0) {
        tasks.forEachIndexed { i, t ->
            if (i > 0) HorizontalDivider(color = c.line)
            val asks = board.waiting?.find { it.task == t.id }.takeIf { part == RingPart.You }
            val says = (asks?.question ?: t.reason?.let { reasonText(it) })?.let { asks.line(it) } ?: asks?.let { stringResource(whatWords(it.kind)) }
            val words = @Composable { m: Modifier ->
                Column(m, Arrangement.spacedBy(3.dp)) {
                    Text(t.title, color = c.strong, fontWeight = FontWeight.Medium)
                    Small(listOfNotNull(t.id, says).joinToString(" · "), lines = 4)
                    TaskMarks(t)
                }
            }
            val row = Modifier.fillMaxWidth().clickable { open(t) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp)
            // Some can only be answered at the computer; what then is to be done stands on the task's page.
            if (asks == null || !t.can("task.answer")) Row(row, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                words(Modifier.weight(1f))
                Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
            } else {
                val answer = @Composable { m: Modifier -> SmallPill(stringResource(Res.string.task_answer), m) { open(t) } }
                // Beside it as long as the title keeps the larger half of the line.
                if (LocalDensity.current.fontScale <= 1.6f) Row(row, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    words(Modifier.weight(1f))
                    answer(Modifier)
                } else Column(row, Arrangement.spacedBy(10.dp)) {
                    words(Modifier)
                    answer(Modifier.fillMaxWidth())
                }
            }
        }
    }
}

/** Smaller than the buttons that answer: it leads to them. */
@Composable
internal fun SmallPill(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    Box(modifier.clip(shape).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp), Alignment.Center, propagateMinConstraints = true) {
        Box(Modifier.wrapContentHeight().clip(shape).background(c.main).heightIn(min = 40.dp).padding(horizontal = 14.dp, vertical = 6.dp), Alignment.Center) {
            Text(text, color = c.ink, fontSize = 13.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun Group(name: String, content: @Composable () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(name, Modifier.padding(horizontal = 2.dp).semantics { heading() }, color = Look.current.colors.soft, fontSize = 13.sp)
    content()
}

@Composable
private fun Tasks(rows: @Composable ColumnScope.() -> Unit) = Panel(padding = PaddingValues(0.dp), gap = 0, content = rows)

/** The first of them, and more each time they are asked for. */
@Composable
private fun InSteps(tasks: List<BoardTask>, more: StringResource, rows: @Composable (List<BoardTask>) -> Unit) {
    var shown by rememberSaveable { mutableIntStateOf(STEP) }
    Tasks {
        rows(tasks.take(shown))
        if (tasks.size > shown) RowButton(stringResource(more)) { shown += STEP }
    }
}

/** What is done, the last first, and what of it was left open. */
@Composable
private fun Done(tasks: List<BoardTask>, open: (BoardTask) -> Unit) {
    val left = tasks.mapNotNull { it.leftOpen }
    if (left.isNotEmpty()) Small(leftWords(LeftOpen(left.sumOf { it.n }, left.flatMap { it.asks })))
    InSteps(lastDone(tasks), Res.string.tasks_older) { some -> Rows(some, open, Look.current.colors.text) { t -> t.at?.let(::epochMs)?.let(::clockText) } }
}

/** The last line of a list, that shows more of it. */
@Composable
internal fun RowButton(text: String, onClick: () -> Unit) {
    val c = Look.current.colors
    HorizontalDivider(color = c.line)
    Box(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 12.dp), Alignment.Center) {
        Text(text, color = c.strong, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
    }
}

/** A line for each task: its title, and below that its number with "more": its chat, or when it was done. */
@Composable
internal fun Rows(tasks: List<BoardTask>, open: (BoardTask) -> Unit, color: Color = Look.current.colors.strong, more: (BoardTask) -> String?) = tasks.forEachIndexed { i, t ->
    val c = Look.current.colors
    if (i > 0) HorizontalDivider(color = c.line)
    Row(Modifier.fillMaxWidth().clickable { open(t) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(t.title, color = color, fontWeight = FontWeight.Medium)
            Small(listOfNotNull(t.id, more(t)).joinToString(" · "))
            TaskMarks(t)
            t.away.firstOrNull()?.let { a ->
                val why = awayText(a, short = true)
                Small(if (t.away.size == 1) why else pluralStringResource(Res.plurals.elsewhere_more, t.away.size - 1, why, t.away.size - 1))
            }
        }
        Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
    }
}
