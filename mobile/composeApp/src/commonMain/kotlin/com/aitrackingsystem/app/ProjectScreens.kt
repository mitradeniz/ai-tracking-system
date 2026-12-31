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
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Progress
import com.aitrackingsystem.shared.LeftOpen
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.STRONG_KEY
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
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

/** "22 left · 1 task waits for you": what is left, and what of it matters most now. */
@Composable
private fun leftWords(p: Progress): AnnotatedString {
    val c = Look.current.colors
    val waits = SpanStyle(c.barYou, fontWeight = FontWeight.Medium)
    val words = listOfNotNull(
        (if (p.left == 0) stringResource(Res.string.progress_all) else stringResource(Res.string.progress_left, p.left)) to null,
        if (p.you > 0) pluralStringResource(Res.plurals.eye_you, p.you, p.you) to waits else null,
        if (p.bad > 0) pluralStringResource(Res.plurals.eye_bad, p.bad, p.bad) to SpanStyle(c.bad) else null,
        if (p.run > 0) stringResource(Res.string.progress_running, p.run) to null else null,
        if (p.left > 0 && p.run + p.you + p.bad == 0) stringResource(Res.string.progress_still) to null else null,
    )
    return buildAnnotatedString {
        words.forEachIndexed { i, (text, style) ->
            if (i > 0) append(" · ")
            if (style == null) append(text) else withStyle(style) { append(text) }
        }
    }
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

@Composable
fun ProjectsScreen(state: UiState, desk: Desk) = Scrolling(gap = 14) {
    Title(stringResource(Res.string.nav_projects), 28.sp)
    if (state.projects.isEmpty()) {
        Text(stringResource(Res.string.home_no_projects), color = Look.current.colors.strong)
        Text(stringResource(Res.string.home_no_projects_hint))
    }
    for (p in state.projects) Panel(Modifier.clickable { desk.phone.select(p.id); desk.go(Place.Project) }) {
        val eye = @Composable { ProjectEye(p.progress(), p.eye(state), 84.dp, gaze = EyeGaze.Right) }
        // In large type the rest gets the whole width, below the eye and the name.
        if (wide) Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            eye()
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Title(p.shownName(), 17.sp)
                Facts(p, state)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                eye()
                Title(p.shownName(), 17.sp, Modifier.weight(1f))
            }
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) { Facts(p, state) }
        }
    }
    if (state.projects.any { it.progress()?.let { p -> p.total > 0 } == true }) Legend()
}

/** What a project's card says below its name. */
@Composable
private fun Facts(p: ProjectView, state: UiState) {
    val progress = p.progress()
    if (progress == null || progress.total == 0) Text(progressWords(progress))
    else {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(Res.string.progress_percent, progress.percent), Modifier.alignByBaseline(), color = Look.current.colors.strong, fontSize = 26.sp, fontWeight = FontWeight.Bold, lineHeight = 1.15.em)
            Text(pluralStringResource(Res.plurals.progress_of, progress.total, progress.done, progress.total), Modifier.alignByBaseline())
        }
        Text(leftWords(progress), color = Look.current.colors.soft, fontSize = 13.sp)
    }
    val busy = if (p.eye(state) == EyeMood.Busy) stringResource(Res.string.eye_looking) else null
    val by = p.computerName?.let { stringResource(Res.string.project_managed, it) }
    if (busy != null || by != null) Small(listOfNotNull(busy, by).joinToString(" · "))
    if (p.stale(state) || p.board?.newer == true) BoardAge(p, state)
}

/** What the ring's colours say. */
@Composable
private fun Legend() {
    val c = Look.current.colors
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(18.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(4.dp)) {
        for ((color, name) in listOf(c.barDone to Res.string.group_done, c.barRun to Res.string.group_run, c.barLeft to Res.string.progress_open)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(18.dp, 5.dp).background(color, CircleShape))
                Small(stringResource(name))
            }
        }
    }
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

/** How many tasks of a part that is shortened stand there at once. */
private const val NEXT_SHOWN = 2
private const val DONE_SHOWN = 5
private const val DONE_MORE = 20

/** "sought": the request to go to, once; "found": it was. */
@Composable
fun ProjectScreen(view: ProjectView, state: UiState, desk: Desk, sought: String? = null, found: () -> Unit = {}) = Scrolling {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        BackTo(stringResource(Res.string.nav_projects)) { desk.go(Place.Projects) }
        More(view, state, desk)
    }
    val progress = view.progress()
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        ProjectEye(progress, view.eye(state), 64.dp, gaze = EyeGaze.Down)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Title(view.shownName(), 21.sp)
            Small(stringResource(Res.string.nav_manager) + " · " + view.managerWords(state))
        }
    }
    BoardAge(view, state)
    if (state.left(view)) Left(view, state, desk)
    for (r in view.requests) key(r.from, r.id) {
        val place = remember { BringIntoViewRequester() }
        // Before it has its place on the page there is nowhere to go to, and the asking would come to nothing.
        var placed by remember { mutableStateOf(false) }
        Box(Modifier.bringIntoViewRequester(place).onPlaced { placed = true }) { RequestCard(view, r, state, desk) }
        if (r.id == sought && placed) LaunchedEffect(sought) {
            place.bringIntoView()
            found()
        }
    }
    if (progress == null || progress.total == 0) return@Scrolling Text(progressWords(progress), color = Look.current.colors.strong)
    HowFar(progress)
    val board = view.board ?: return@Scrolling
    val parts = board.needsPerson.orEmpty().let { needs -> board.tasks.groupBy { progressPart(it, needs) } }
    val open = { t: BoardTask -> desk.open(view.id, t.id) }
    for (t in parts[RingPart.You].orEmpty()) Card(RingPart.You, t, board.waiting?.find { it.task == t.id }, open)
    for (t in parts[RingPart.Bad].orEmpty()) Card(RingPart.Bad, t, null, open)
    parts[RingPart.Run]?.let { Group(RingPart.Run, it.size) { Rows(it, open) { t -> board.chat(t.agent) } } }
    parts[RingPart.Wait]?.let { all ->
        // One more is as long as the button that would show it.
        val short = all.size > NEXT_SHOWN + 1
        var whole by rememberSaveable(view.id) { mutableStateOf(false) }
        Group(RingPart.Wait, all.size) {
            Rows(nextUp(all).take(if (short && !whole) NEXT_SHOWN else all.size), open) { board.chat(it.agent) }
            if (short) RowButton(if (whole) stringResource(Res.string.tasks_fewer) else pluralStringResource(Res.plurals.tasks_more, all.size - NEXT_SHOWN, all.size - NEXT_SHOWN)) { whole = !whole }
        }
    }
    // Done stays done: they are among the finished ones too, and in no number of what waits for the person.
    doneAsking(board.tasks).takeIf { it.isNotEmpty() }?.let { Group(stringResource(Res.string.tasks_done_asks), it.size) { Rows(it, open, Look.current.colors.text) { t -> board.chat(t.agent) } } }
    parts[RingPart.Done]?.let { DoneTasks(view.id, it, open) }
}

/** No computer shares it any more: it can be deleted on the hub, with the key that asks for the person; without it, where that is done. */
@Composable
private fun Left(view: ProjectView, state: UiState, desk: Desk) = Panel {
    Text(stringResource(Res.string.project_left))
    if (view.name.isEmpty()) view.shownId()?.let { Small(stringResource(Res.string.project_hub_id, it)) }
    if (state.strong?.on != true) return@Panel Small(stringResource(Res.string.project_remove_computer))
    Sure(stringResource(Res.string.project_remove), { stringResource(Res.string.project_remove_text) }, stringResource(Res.string.project_remove_yes), STRONG_KEY !in state.busy) { desk.phone.removeProject(view.id) }
}

/** The percentage, what it comes from, and the same as a bar with a word for each of its colours. */
@Composable
private fun HowFar(p: Progress) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
    val c = Look.current.colors
    val much = @Composable { m: Modifier -> Text(stringResource(Res.string.progress_percent, p.percent), m, color = c.strong, fontSize = if (wide) 56.sp else 40.sp, fontWeight = FontWeight.Bold, lineHeight = 1.em, maxLines = 1) }
    val counts = @Composable { m: Modifier, align: TextAlign ->
        Column(m) {
            Text(pluralStringResource(Res.plurals.progress_done_of, p.total, p.done, p.total), Modifier.fillMaxWidth(), color = c.strong, fontWeight = FontWeight.Medium, textAlign = align)
            Small(if (p.left == 0) stringResource(Res.string.progress_all) else pluralStringResource(Res.plurals.progress_tasks_left, p.left, p.left), Modifier.fillMaxWidth(), align = align)
        }
    }
    if (wide) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.Bottom) {
        much(Modifier)
        counts(Modifier.weight(1f), TextAlign.End)
    } else {
        much(Modifier)
        counts(Modifier, TextAlign.Start)
    }
    ProgressBar(p, 10.dp)
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Arrangement.spacedBy(2.dp)) {
        for ((part, n) in p.parts()) if (part != RingPart.Done) {
            val words = when (part) {
                RingPart.Run -> stringResource(Res.string.progress_running, n)
                RingPart.You -> pluralStringResource(Res.plurals.progress_you, n, n)
                RingPart.Bad -> stringResource(Res.string.progress_bad, n)
                else -> stringResource(Res.string.progress_next, n)
            }
            val ink = when (part) { RingPart.You -> c.barYou; RingPart.Bad -> c.bad; else -> c.strong }
            val at = words.indexOf(n.toString())
            Text(buildAnnotatedString {
                append(words)
                if (at >= 0) addStyle(SpanStyle(ink, fontWeight = FontWeight.Bold), at, at + n.toString().length)
            }, color = c.soft, fontSize = 13.sp)
        }
    }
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
        Title(view.shownName(), 19.sp, align = TextAlign.Center)
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            LineButton(stringResource(Res.string.info_title), Modifier.fillMaxWidth()) { pick { desk.go(Place.Info) } }
            LineButton(stringResource(Res.string.access_chats), Modifier.fillMaxWidth()) { pick { desk.go(Place.Access) } }
            LineButton(stringResource(Res.string.project_stop_all), Modifier.fillMaxWidth(), enabled = state.reaches(view.id), ink = Look.current.colors.bad) { pick { desk.stop(listOf(view.id)) } }
            PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { open = false }
        }
    }
}

/** A task that stands still: what it waits for is on its own page, so the whole card goes there. */
@Composable
private fun Card(part: RingPart, t: BoardTask, asks: Waiting?, open: (BoardTask) -> Unit) {
    val c = Look.current.colors
    val ink = if (part == RingPart.You) c.barYou else c.bad
    Panel(Modifier.clickable { open(t) }, edge = ink, padding = PaddingValues(14.dp), gap = 6) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
            Text(stringResource(partName(part)), Modifier.weight(1f), color = ink, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            Text(t.id, color = ink, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
        Text(t.title, color = c.strong, fontWeight = FontWeight.Medium)
        TaskMarks(t)
        val more = (asks?.question ?: t.reason?.let { reasonText(it) })?.let { asks.line(it) }
        more?.let { Text(it, maxLines = 4, overflow = TextOverflow.Ellipsis) }
        if (part == RingPart.You) {
            // Some can only be answered at the computer; what then is to be done stands on the task's page.
            val answers = asks != null && t.can("task.answer")
            MainButton(stringResource(if (answers) Res.string.task_answer else Res.string.task_open), Modifier.fillMaxWidth()) { open(t) }
        }
    }
}

@Composable
private fun Group(part: RingPart, count: Int, rows: @Composable ColumnScope.() -> Unit) = Group(stringResource(partName(part)), count, rows)

@Composable
private fun Group(name: String, count: Int, rows: @Composable ColumnScope.() -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp), Arrangement.spacedBy(10.dp)) {
        Text(name, Modifier.weight(1f).semantics { heading() }, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        Small("$count")
    }
    Panel(padding = PaddingValues(0.dp), gap = 0, content = rows)
}

/** Closed: one line. Open: the last few, and older ones when they are asked for. */
@Composable
private fun DoneTasks(project: String, tasks: List<BoardTask>, open: (BoardTask) -> Unit) {
    val c = Look.current.colors
    var shown by rememberSaveable(project) { mutableIntStateOf(0) }
    val turn = { shown = if (shown == 0) DONE_SHOWN else 0 }
    Panel(padding = PaddingValues(0.dp), gap = 0) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = turn).semantics {
                heading()
                if (shown == 0) expand { turn(); true } else collapse { turn(); true }
            }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(Res.string.tasks_done), color = c.strong, fontWeight = FontWeight.Medium)
                // Seen while they are folded away as well.
                val left = tasks.mapNotNull { it.leftOpen }
                if (left.isNotEmpty()) Small(leftWords(LeftOpen(left.sumOf { it.n }, left.flatMap { it.asks })))
            }
            Text("${tasks.size}", color = c.soft)
            Icon(if (shown == 0) Icons.Right else Icons.Down, null, Modifier.size(18.dp), tint = c.soft)
        }
        if (shown > 0) {
            HorizontalDivider(color = c.line)
            Rows(lastDone(tasks).take(shown), open, c.text) { t -> t.at?.let(::epochMs)?.let(::clockText) }
            if (tasks.size > shown) RowButton(stringResource(Res.string.tasks_older)) { shown += DONE_MORE }
        }
    }
}

/** The last line of a list, that shows more of it. */
@Composable
private fun RowButton(text: String, onClick: () -> Unit) {
    val c = Look.current.colors
    HorizontalDivider(color = c.line)
    Box(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 12.dp), Alignment.Center) {
        Text(text, color = c.strong, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
    }
}

/** A line for each task: its title, and below that its number with "more": its chat, or when it was done. */
@Composable
private fun Rows(tasks: List<BoardTask>, open: (BoardTask) -> Unit, color: Color = Look.current.colors.strong, more: (BoardTask) -> String?) = tasks.forEachIndexed { i, t ->
    if (i > 0) HorizontalDivider(color = Look.current.colors.line)
    Column(Modifier.fillMaxWidth().clickable { open(t) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
        Text(t.title, color = color)
        Small(listOfNotNull(t.id, more(t)).joinToString(" · "))
        TaskMarks(t)
        t.away.firstOrNull()?.let { a ->
            val why = awayText(a, short = true)
            Small(if (t.away.size == 1) why else pluralStringResource(Res.plurals.elsewhere_more, t.away.size - 1, why, t.away.size - 1))
        }
    }
}
