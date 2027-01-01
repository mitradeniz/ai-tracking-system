package com.aitrackingsystem.app

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AwayWait
import com.aitrackingsystem.shared.AwayWhy
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.LeftOpen
import com.aitrackingsystem.shared.Part
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Reason
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.busyKey
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.partOf
import com.aitrackingsystem.shared.parts
import com.aitrackingsystem.shared.plainLine
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.pluralStringResource

private val known = setOf("waiting", "ready", "dispatched", "in_progress", "blocked", "review", "done", "failed", "watching", "needs_you")

/**
 * One task: how it stands, what it asks, and what can be done about it from here (only what the computer names). What is answered stands at
 * the foot, in sight however long the text above it is; everything that can be done is behind the three dots.
 */
@Composable
fun TaskScreen(view: ProjectView, task: BoardTask, state: UiState, desk: Desk) {
    val asks = view.board?.waiting.orEmpty().filter { it.task == task.id }
    // One after the other: the first that can be answered here.
    val asked = asks.firstOrNull { it.offers(task, state.strong) && it.id !in state.answered } ?: asks.firstOrNull()
    // Words go to exactly this question where the chat itself takes none.
    val words = when {
        task.can("task.reply") -> Words(busyKey(view.id, task.id, "task.reply"), Res.string.task_write) { desk.reply(view.id, task.id) }
        asked != null && asked.text && task.can("task.answer") && asked.id !in state.answered -> Words(asked.id, Res.string.answer_write) { desk.answer(view.id, asked) }
        else -> null
    }
    // Half written it is open: nothing that was begun is out of sight.
    var writing by rememberSaveable { mutableStateOf(words != null && !desk.drafts[words.key].isNullOrBlank()) }
    var later by rememberSaveable { mutableStateOf(false) }
    if (later) LaterSheet(task, { later = false }) { desk.later(view.id, task.id, it) }
    WithFoot({
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { BackTo(view.shownName() + " · " + task.id) { desk.go(Place.Project) } }
            Box(Modifier.width(36.dp).wrapContentWidth(Alignment.Start, unbounded = true)) { Menu(view, task, state, desk, words, { writing = true }) { later = true } }
        }
        About(view, task, asks, state, desk)
    }) {
        // More than one: which of them it is.
        if (asked != null && asks.size > 1 && asked.offers(task, state.strong)) asked.question?.let { Small(asked.line(reasonText(it)), lines = 2) }
        val offered = asked != null && (asked.id in state.answered || asked.offers(task, state.strong))
        if (offered) ChoiceButtons(view, asked, state, desk)
        // Where nothing can be picked: the one thing that helps.
        else mainAction(task, asked)?.let { action -> MainButton(stringResource(actionName(action, task)), Modifier.fillMaxWidth(), state.takes(view, task, action)) { desk.act(view.id, task.id, action) } }
        if (writing && words != null) Writing(words, state.reaches(view.id), words.key in state.busy, desk) { writing = false }
        else {
            val beside = listOfNotNull(
                words?.let { Triple(it.name, Icons.Chat, true) to { writing = true } },
                if (task.can("task.later")) Triple(Res.string.task_later, Icons.Clock, state.takes(view, task, "task.later")) to { later = true } else null,
            )
            // Their words grow only a little with the phone's type, as in the bar below: the answers and the text need the room.
            val density = LocalDensity.current
            if (beside.isNotEmpty()) CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(8.dp)) {
                    // In large type the longer word gets more of the line.
                    for ((what, act) in beside) stringResource(what.first).let { SideButton(what.second, it, Modifier.weight(if (density.fontScale <= 1.3f) 1f else it.length + 4f).fillMaxHeight(), what.third, act) }
                }
            }
        }
    }
}

/** Where words about a task go: under which key they are kept, and what the button says. */
private class Words(val key: String, val name: StringResource, val send: () -> Unit)

/** The computer can be reached, and this is not being done already. */
private fun UiState.takes(view: ProjectView, task: BoardTask, action: String) = reaches(view.id) && busyKey(view.id, task.id, action) !in busy

private fun mainAction(task: BoardTask, asked: Waiting?): String? = when {
    // Nobody signs in on the phone: the window is brought to the front there.
    asked?.kind == WaitingKind.SignIn && task.can("task.show") -> "task.show"
    task.can("task.run") -> "task.run"
    else -> null
}

private fun actionName(action: String, task: BoardTask) = when (action) {
    "task.run" -> if (task.status == "failed") Res.string.task_run_again else Res.string.task_run
    "task.handBack" -> Res.string.task_hand_back
    "task.later" -> Res.string.task_later
    "task.show" -> Res.string.task_show
    else -> Res.string.task_stop
}

/** Everything that can be done with the task now, and what is about its project. */
@Composable
private fun Menu(view: ProjectView, task: BoardTask, state: UiState, desk: Desk, words: Words?, write: () -> Unit, later: () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    IconButton(Icons.More, stringResource(Res.string.task_more)) { open = true }
    if (open) Sheet({ open = false }) {
        fun pick(what: () -> Unit) {
            open = false
            what()
        }
        Title(task.id + " · " + task.title, 19.sp, align = TextAlign.Center)
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            @Composable
            fun act(action: String, what: () -> Unit = { desk.act(view.id, task.id, action) }) {
                if (task.can(action)) LineButton(stringResource(actionName(action, task)), Modifier.fillMaxWidth(), state.takes(view, task, action), if (action == "task.stop") Look.current.colors.bad else Look.current.colors.strong) { pick(what) }
            }
            act("task.run")
            if (words != null) LineButton(stringResource(words.name), Modifier.fillMaxWidth()) { pick(write) }
            act("task.later", later)
            act("task.handBack")
            act("task.show")
            act("task.stop")
            LineButton(stringResource(Res.string.info_title), Modifier.fillMaxWidth()) { pick { desk.go(Place.Info) } }
            LineButton(stringResource(Res.string.access_chats), Modifier.fillMaxWidth()) { pick { desk.go(Place.Access) } }
            PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { open = false }
        }
    }
}

/** What is known of it, from the title down. */
@Composable
private fun About(view: ProjectView, task: BoardTask, asks: List<Waiting>, state: UiState, desk: Desk) {
    val c = Look.current.colors
    val board = view.board
    val part = partOf(task, board?.needsPerson.orEmpty())
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Title(task.title, 24.sp)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            // A status from a later version is said as it is.
            Text(if ((task.shown ?: task.status) in known) stringResource(partName(part)) else task.shown ?: task.status, Modifier.alignByBaseline(), color = if (part == RingPart.You) c.warn else if (part == RingPart.Bad) c.bad else c.text, fontWeight = FontWeight.Medium)
            val since = asks.firstOrNull()?.since?.let { age(it) }
            listOfNotNull(board?.chat(task.agent), since).takeIf { it.isNotEmpty() }?.let { Small(it.joinToString(" · "), Modifier.alignByBaseline()) }
        }
    }
    for (w in asks) WaitingPanel(w, task, state)
    // Each a row of one list; a list without a row is none.
    val rows = buildList<@Composable () -> Unit> {
        for (w in asks) if (Part.Note in w.parts()) add { Heard(stringResource(Res.string.manager_note)) { Marked(w.note!!, fontSize = 14.sp) } }
        task.withPerson?.let { w ->
            add {
                val who = board?.chat(w.agent) ?: w.agent
                Fact(stringResource(Res.string.with_you), *listOfNotNull(stringResource(if (w.kept) Res.string.with_you_kept else Res.string.with_you_text, who), w.since?.let { stringResource(Res.string.with_you_since, clockText(it)) }).toTypedArray())
            }
        }
        val now = LocalNow.current
        task.watching?.takeIf { it.still(now) }?.let { w ->
            add { Fact(stringResource(Res.string.watch_title), w.what ?: stringResource(Res.string.watch_unsaid), w.until?.let { stringResource(Res.string.watch_until, clockText(it)) } ?: stringResource(Res.string.watch_open)) }
        }
        task.later?.let { l -> epochMs(l.at)?.let { add { Fact(stringResource(Res.string.task_held), listOfNotNull(clockText(it), l.note).joinToString("\n")) } } }
        // A question says it already.
        if (task.reason != null && asks.none { it.question == task.reason }) add { Heard(stringResource(Res.string.task_reason)) { Reasoned(task.reason!!) } }
        if (task.away.isNotEmpty()) add { Fact(stringResource(Res.string.task_elsewhere), *task.away.map { awayText(it) }.toTypedArray()) }
        task.leftOpen?.let { add { Left(it) } }
        // Closed below a question, which is what the page is read for then.
        task.last?.let { add { Folded(stringResource(Res.string.task_last), it, asks.isEmpty()) } }
    }
    if (rows.isNotEmpty()) Panel(padding = PaddingValues(0.dp), gap = 0) {
        rows.forEachIndexed { i, row ->
            if (i > 0) HorizontalDivider(color = c.line)
            row()
        }
    }
    if (task.waitsFor.isNotEmpty()) Others(stringResource(Res.string.task_waits_for), task.waitsFor.map { id -> board?.tasks?.find { it.id == id } ?: BoardTask(id, id, "") }, view, desk)
    board?.tasks?.filter { task.id in it.waitsFor && it.status != "done" }?.takeIf { it.isNotEmpty() && task.status != "done" }?.let { Others(stringResource(Res.string.task_blocks), it, view, desk) }
    task.at?.let { epochMs(it) }?.let { Small(stringResource(Res.string.task_changed, ago(it))) }
}

/** How many of them stand there at once. */
private const val OTHERS_SHOWN = 3

/** Tasks that this one has to do with, each a touch away. One that is not on the board has no title and no page. */
@Composable
private fun Others(name: String, tasks: List<BoardTask>, view: ProjectView, desk: Desk) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    val c = Look.current.colors
    Text(name, Modifier.padding(horizontal = 2.dp).semantics { heading() }, color = c.soft, fontSize = 13.sp)
    val short = tasks.size > OTHERS_SHOWN + 1
    var whole by rememberSaveable { mutableStateOf(false) }
    Panel(padding = PaddingValues(0.dp), gap = 0) {
        tasks.take(if (short && !whole) OTHERS_SHOWN else tasks.size).forEachIndexed { i, t ->
            if (i > 0) HorizontalDivider(color = c.line)
            val there = t.status.isNotEmpty()
            Row((if (there) Modifier.clickable { desk.open(view.id, t.id) } else Modifier).fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Text(if (there) t.id + " · " + t.title else t.id, Modifier.weight(1f), color = c.strong)
                if (there) Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
            }
        }
        if (short) RowButton(if (whole) stringResource(Res.string.tasks_fewer) else pluralStringResource(Res.plurals.tasks_more, tasks.size - OTHERS_SHOWN, tasks.size - OTHERS_SHOWN)) { whole = !whole }
    }
}

/** What was written, in two lines until it is touched. */
@Composable
private fun Folded(name: String, text: String, opened: Boolean) {
    val c = Look.current.colors
    var open by rememberSaveable { mutableStateOf(opened) }
    val turn = { open = !open }
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = turn).semantics { if (open) collapse { turn(); true } else expand { turn(); true } }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Text(name, color = c.strong, fontWeight = FontWeight.Medium)
                if (!open) Small(plainLine(text), lines = 2)
            }
            Icon(if (open) Icons.Down else Icons.Right, null, Modifier.size(16.dp), tint = c.soft)
        }
        if (open) Box(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp)) { Column { Marked(text) } }
    }
}

/** The least that is left of the page above its foot. */
private const val PAGE_LEAST = 0.25f

/** A page that scrolls, and what stays below it. When that is too high for both, it scrolls by itself; without content it is not there. */
@Composable
internal fun WithFoot(page: @Composable ColumnScope.() -> Unit, gap: Int = 12, at: ScrollState = rememberScrollState(), foot: @Composable ColumnScope.() -> Unit) = Layout({
    Scrolling(gap, at = at, content = page)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), Arrangement.spacedBy(8.dp), content = foot)
    HorizontalDivider(color = Look.current.colors.line)
}) { (above, below, line), constraints ->
    val room = constraints.maxHeight
    val edge = 8.dp.roundToPx()
    val high = below.maxIntrinsicHeight(constraints.maxWidth)
    val kept = if (high == 0) null else below.measure(constraints.copy(minHeight = 0, maxHeight = (room * (1 - PAGE_LEAST)).toInt() - 2 * edge))
    val taken = kept?.let { it.height + 2 * edge } ?: 0
    val seen = above.measure(constraints.copy(minHeight = room - taken, maxHeight = room - taken))
    val rule = line.measure(constraints.copy(minHeight = 0))
    layout(constraints.maxWidth, room) {
        seen.place(0, 0)
        kept?.let {
            rule.place(0, room - taken)
            it.place(0, room - taken + edge)
        }
    }
}

/** One of the two beside the answers. */
@Composable
private fun SideButton(icon: ImageVector, text: String, modifier: Modifier, enabled: Boolean, onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(Look.current.buttonRadius)
    Row(
        modifier.alpha(if (enabled) 1f else 0.5f).clip(shape).border(1.dp, c.line, shape).clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 8.dp),
        Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(18.dp), tint = c.strong)
        Text(text, color = c.strong, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

/** The field in the place of the two buttons. It goes when the computer took what was written; what was not sent stays for the next time. */
@Composable
private fun Writing(words: Words, reaches: Boolean, busy: Boolean, desk: Desk, close: () -> Unit) {
    var sent by remember { mutableStateOf(false) }
    val empty = desk.drafts[words.key].isNullOrBlank()
    LaunchedEffect(busy, empty) { if (sent && !busy) if (empty) close() else sent = false }
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.Bottom) {
        IconButton(Icons.Close, stringResource(Res.string.say_close)) { close() }
        Box(Modifier.weight(1f)) {
            WriteTo(words.key, stringResource(words.name), reaches, busy, desk) {
                sent = true
                words.send()
            }
        }
    }
}

/** What a finished task still asks, whole, and that it is answered at the computer; of the other notes how many there are. */
@Composable
private fun Left(left: LeftOpen) = Heard(leftWords(left)) {
    for (a in left.asks) Panel(padding = PaddingValues(14.dp), gap = 6) {
        val detail = a.detail
        if (a.question != null) Marked(a.question!!, color = Look.current.colors.strong)
        else Text(stringResource(if (detail != null) Res.string.left_steps else Res.string.left_unsaid), color = Look.current.colors.strong)
        detail?.let { Marked(it) }
    }
    Small(stringResource(if (left.asks.isEmpty()) Res.string.left_read else Res.string.left_answer))
}

/** "2 open notes · 1 question for you". */
@Composable
fun leftWords(left: LeftOpen): String = listOfNotNull(
    pluralStringResource(Res.plurals.left_notes, left.n, left.n),
    left.asks.size.takeIf { it > 0 }?.let { pluralStringResource(Res.plurals.left_asks, it, it) },
).joinToString(" · ")

fun partName(part: RingPart) = when (part) {
    RingPart.You -> Res.string.group_you
    RingPart.Bad -> Res.string.group_bad
    RingPart.Run -> Res.string.group_run
    RingPart.Wait -> Res.string.group_wait
    RingPart.Done -> Res.string.group_done
}

/** Why a task stands still: the computer's own reasons in the phone's language, a chat's as it wrote them. */
@Composable
fun reasonText(text: String): String = reasonWords(text).let { (r, args) -> if (r == null) text else stringResource(r, *args.toTypedArray()) }

/** The same on a screen: a chat's own words with their marks, the computer's as they are. */
@Composable
fun Reasoned(text: String, color: Color = Look.current.colors.text) =
    if (reasonWords(text).first == null) Marked(text, color = color) else Text(reasonText(text), color = color)

/** The text of a reason and what goes into it; null: it is a chat's own words. */
fun reasonWords(text: String): Pair<StringResource?, List<Any>> = when (val r = Reason.of(text)) {
    Reason.Stopped -> Res.string.reason_stopped to emptyList()
    Reason.AppClosed -> Res.string.reason_closed to emptyList()
    Reason.YourReply -> Res.string.reason_reply to emptyList()
    is Reason.Limit -> Res.string.reason_limit to listOf(r.cli, clockText(r.until))
    is Reason.Own -> null to emptyList()
}

/** On a task's card and its line in the list: that it is with the person, what it left open when it was done, and what its chat waits for while that counts. Nothing for all others. */
@Composable
fun TaskMarks(t: BoardTask) {
    if (t.withPerson != null) Text(stringResource(Res.string.with_you), color = Look.current.colors.strong, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    t.leftOpen?.let { Small(leftWords(it)) }
    t.watching?.takeIf { it.still(LocalNow.current) }?.let { w ->
        val what = w.what ?: stringResource(Res.string.watch_unsaid)
        // The time first: a long text is cut at its end.
        Text(w.until?.let { stringResource(Res.string.watch_short_until, what, clockText(it)) } ?: stringResource(Res.string.watch_short, what), color = Look.current.colors.soft, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** Why a ready task waits for another computer. "short": for the task's line in the list. */
@Composable
fun awayText(a: AwayWait, short: Boolean = false): String {
    val until = a.until?.takeIf { it > LocalNow.current }
    val name = a.name ?: stringResource(Res.string.elsewhere_other)
    return stringResource(awayWords(a.why, until != null, short), *listOfNotNull(name, until?.let(::clockText).takeIf { a.why == AwayWhy.Limit }).toTypedArray())
}

private fun awayWords(why: AwayWhy?, timed: Boolean, short: Boolean): StringResource = when (why) {
    AwayWhy.Setup -> if (short) Res.string.elsewhere_setup_short else Res.string.elsewhere_setup
    AwayWhy.Auto -> if (short) Res.string.elsewhere_auto_short else Res.string.elsewhere_auto
    AwayWhy.Busy -> if (short) Res.string.elsewhere_busy_short else Res.string.elsewhere_busy
    AwayWhy.Full -> if (short) Res.string.elsewhere_full_short else Res.string.elsewhere_full
    // Without a time, or with one that is over: the limit alone.
    AwayWhy.Limit -> if (timed) (if (short) Res.string.elsewhere_limit_short else Res.string.elsewhere_limit) else if (short) Res.string.elsewhere_limit_open_short else Res.string.elsewhere_limit_open
    AwayWhy.Access -> if (short) Res.string.elsewhere_access_short else Res.string.elsewhere_access
    AwayWhy.Main -> if (short) Res.string.elsewhere_main_short else Res.string.elsewhere_main
    AwayWhy.Apart -> if (short) Res.string.elsewhere_apart_short else Res.string.elsewhere_apart
    AwayWhy.Failed -> if (short) Res.string.elsewhere_failed_short else Res.string.elsewhere_failed
    AwayWhy.Load -> if (short) Res.string.elsewhere_load_short else Res.string.elsewhere_load
    AwayWhy.Paths -> if (short) Res.string.elsewhere_paths_short else Res.string.elsewhere_paths
    AwayWhy.Asked -> if (short) Res.string.elsewhere_asked_short else Res.string.elsewhere_asked
    AwayWhy.Sent -> if (short) Res.string.elsewhere_sent_short else Res.string.elsewhere_sent
    AwayWhy.Off -> if (short) Res.string.elsewhere_off_short else Res.string.elsewhere_off
    AwayWhy.Refused -> if (short) Res.string.elsewhere_refused_short else Res.string.elsewhere_refused
    AwayWhy.Old -> if (short) Res.string.elsewhere_old_short else Res.string.elsewhere_old
    AwayWhy.Hub -> if (short) Res.string.elsewhere_hub_short else Res.string.elsewhere_hub
    // From a later version of the computer's app.
    null -> if (short) Res.string.elsewhere_unknown_short else Res.string.elsewhere_unknown
}

@Composable
private fun Fact(name: String, vararg texts: String) = Heard(name) { for (text in texts) Text(text) }

@Composable
private fun Heard(name: String, words: @Composable () -> Unit) = Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(4.dp)) {
    Text(name, color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
    words()
}

/** A field with its button. What is written stays until the computer took it. */
@Composable
fun WriteTo(key: String, label: String, reaches: Boolean, busy: Boolean, desk: Desk, send: () -> Unit) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
    val text = desk.drafts[key].orEmpty()
    if (!reaches) Small(stringResource(Res.string.chat_not_now), color = Look.current.colors.warn) else if (busy) Small(stringResource(Res.string.chat_sending))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        Field(text, { desk.drafts[key] = it }, label, Modifier.weight(1f), placeholder = label, enabled = !busy, lines = 5, labelShown = false)
        if (text.isNotBlank()) SendButton(reaches && !busy, onClick = send)
    }
}

@Composable
internal fun LaterSheet(task: BoardTask, close: () -> Unit, hold: (Long?) -> Unit) = Sheet(close) {
    Title(stringResource(Res.string.later_title), 22.sp, align = TextAlign.Center)
    Text(stringResource(Res.string.later_text), textAlign = TextAlign.Center)
    val hour = 3_600_000L
    val times = listOf(Res.string.later_hour to { nowMillis() + hour }, Res.string.later_hours to { nowMillis() + 3 * hour }, Res.string.later_tomorrow to { morningIn(1) }, Res.string.later_week to { morningIn(7) })
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        for ((name, at) in times) LineButton(stringResource(name), Modifier.fillMaxWidth()) {
            hold(at())
            close()
        }
        if (task.later != null) LineButton(stringResource(Res.string.later_go), Modifier.fillMaxWidth()) {
            hold(null)
            close()
        }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth(), onClick = close)
    }
}

/** Before everything stops: what that does, and that it is turned on again at the computer. */
@Composable
fun StopSheet(state: UiState, projects: List<String>, close: () -> Unit, stop: (List<String>) -> Unit) = Sheet(close) {
    val (reached, others) = state.projects.filter { it.id in projects }.partition { state.reaches(it.id) }
    val running = reached.sumOf { p -> p.board?.tasks.orEmpty().count { it.status == "in_progress" || it.status == "dispatched" } }
    Eye(reached.flatMap { it.ring() }.ifEmpty { listOf(RingPart.Wait) }, EyeMood.Half, 120.dp, gaze = EyeGaze.Down, spoken = false)
    Title(stringResource(Res.string.stop_title), 22.sp, align = TextAlign.Center)
    val now = if (running > 0) pluralStringResource(Res.plurals.stop_running, running, running) else stringResource(Res.string.stop_none)
    Text(now + " " + stringResource(Res.string.stop_text), textAlign = TextAlign.Center)
    if (others.isNotEmpty()) Text(stringResource(Res.string.stop_not, others.map { it.shownName() }.joinToString(", ")), color = Look.current.colors.warn, textAlign = TextAlign.Center)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        BadButton(stringResource(Res.string.stop_yes), Modifier.fillMaxWidth(), reached.isNotEmpty()) {
            stop(reached.map { it.id })
            close()
        }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth(), onClick = close)
    }
}
