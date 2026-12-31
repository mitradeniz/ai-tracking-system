package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AwayWait
import com.aitrackingsystem.shared.AwayWhy
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.LeftOpen
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Reason
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.busyKey
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.partOf
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.pluralStringResource

private val known = setOf("waiting", "ready", "dispatched", "in_progress", "blocked", "review", "done", "failed", "watching", "needs_you")

/** One task: how it stands, what it asks, and what can be done about it from here (only what the computer names). */
@Composable
fun TaskScreen(view: ProjectView, task: BoardTask, state: UiState, desk: Desk) = Scrolling {
    val c = Look.current.colors
    val board = view.board
    val part = partOf(task, board?.needsPerson.orEmpty())
    BackTo(view.shownName()) { desk.go(Place.Project) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp), Alignment.Top) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Small(listOfNotNull(task.id, board?.chat(task.agent)).joinToString(" · "))
            Title(task.title, 24.sp)
            // A status from a later version is said as it is.
            Text(if ((task.shown ?: task.status) in known) stringResource(partName(part)) else task.shown ?: task.status, color = if (part == RingPart.You) c.warn else if (part == RingPart.Bad) c.bad else c.text, fontWeight = FontWeight.Medium)
        }
        val mood = if (state.away != null || view.on == false) EyeMood.Closed else if (part == RingPart.Run) EyeMood.Busy else EyeMood.Watching
        Eye(listOf(part), mood, 76.dp, gaze = EyeGaze.Left, spoken = false)
    }
    val asks = board?.waiting.orEmpty().filter { it.task == task.id }
    for (w in asks) WaitingPanel(view, w, task, state, desk)
    task.withPerson?.let { w ->
        val who = board?.chat(w.agent) ?: w.agent
        Fact(stringResource(Res.string.with_you), *listOfNotNull(stringResource(if (w.kept) Res.string.with_you_kept else Res.string.with_you_text, who), w.since?.let { stringResource(Res.string.with_you_since, clockText(it)) }).toTypedArray())
    }
    task.watching?.takeIf { it.still(LocalNow.current) }?.let { w ->
        Fact(stringResource(Res.string.watch_title), w.what ?: stringResource(Res.string.watch_unsaid), w.until?.let { stringResource(Res.string.watch_until, clockText(it)) } ?: stringResource(Res.string.watch_open))
    }
    task.later?.let { l -> epochMs(l.at)?.let { Fact(stringResource(Res.string.task_held), listOfNotNull(clockText(it), l.note).joinToString("\n")) } }
    // A question says it already.
    if (task.reason != null && asks.none { it.question == task.reason }) Heard(stringResource(Res.string.task_reason)) { Reasoned(task.reason!!) }
    if (task.away.isNotEmpty()) Fact(stringResource(Res.string.task_elsewhere), *task.away.map { awayText(it) }.toTypedArray())
    if (task.waitsFor.isNotEmpty()) Fact(stringResource(Res.string.task_waits_for), task.waitsFor.joinToString("\n") { id -> listOfNotNull(id, board?.tasks?.find { it.id == id }?.title).joinToString(" · ") })
    task.leftOpen?.let { Left(it) }
    task.last?.let { Heard(stringResource(Res.string.task_last)) { Marked(it) } }
    task.at?.let { epochMs(it) }?.let { Small(stringResource(Res.string.task_changed, ago(it))) }
    val reaches = state.reaches(view.id)
    if (task.can("task.reply")) {
        val key = busyKey(view.id, task.id, "task.reply")
        WriteTo(key, stringResource(Res.string.task_write), reaches, key in state.busy, desk) { desk.reply(view.id, task.id) }
    }
    var later by rememberSaveable { mutableStateOf(false) }
    if (later) LaterSheet(task, { later = false }) { desk.later(view.id, task.id, it) }
    val buttons = listOf(
        Triple("task.run", if (task.status == "failed") Res.string.task_run_again else Res.string.task_run, c.strong),
        Triple("task.handBack", Res.string.task_hand_back, c.strong),
        Triple("task.later", Res.string.task_later, c.strong),
        Triple("task.show", Res.string.task_show, c.strong),
        Triple("task.stop", Res.string.task_stop, c.bad),
    ).filter { task.can(it.first) }
    Pairs(buttons.size) { i, m ->
        val (action, name, ink) = buttons[i]
        LineButton(stringResource(name), m, reaches && busyKey(view.id, task.id, action) !in state.busy, ink) {
            if (action == "task.later") later = true else desk.act(view.id, task.id, action)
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
private fun Heard(name: String, words: @Composable () -> Unit) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
    Small(name)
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
