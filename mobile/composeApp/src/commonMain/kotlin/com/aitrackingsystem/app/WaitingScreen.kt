package com.aitrackingsystem.app

import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.about
import org.jetbrains.compose.resources.pluralStringResource

/** One of what waits for the person. "id" names it on the screens, "of" what it is counted by: a task may ask twice, and is one task. */
internal sealed class Ask(val view: ProjectView, val since: Long, val id: String, val of: String) {
    class Question(view: ProjectView, val waiting: Waiting) : Ask(view, waiting.since, waiting.id, waiting.task)
    class Request(view: ProjectView, val request: ChatRequest) : Ask(view, request.since, request.id, "${request.from} ${request.id}")
}

/**
 * All of it but the vault's: first what can be answered with a touch here, and of those the oldest. An answered one keeps its place
 * until the computer took it off the board, so that no other question comes under the finger.
 */
internal fun UiState.asks(): List<Ask> = projects.flatMap { p -> p.requests.map { Ask.Request(p, it) } + p.board?.waiting.orEmpty().map { Ask.Question(p, it) } }
    .sortedWith(compareBy({ !(it is Ask.Question && it.waiting.offers(it.view.taskOf(it.waiting), strong)) }, { it.since }))

internal fun List<Ask>.count(): Int = distinctBy { it.view.id to it.of }.size

/** Everything that waits, whole, of all projects or of one. "sought": the one to go to, once; "found": it was. */
@Composable
internal fun WaitingScreen(state: UiState, desk: Desk, sought: String? = null, found: () -> Unit = {}) = Scrolling(gap = 12) {
    val all = state.asks()
    var only by rememberSaveable { mutableStateOf<String?>(null) }
    // A project that is gone hides nothing.
    val project = state.projects.find { it.id == only }
    val wanted = desk.phone.vault?.view?.collectAsState()?.value?.wanted?.size ?: 0
    Title(stringResource(Res.string.waits_title), 24.sp)
    if (state.projects.size > 1) Row(Modifier.toTheEdges(20.dp).horizontalScroll(rememberScrollState()).selectableGroup().padding(horizontal = 20.dp), Arrangement.spacedBy(8.dp)) {
        Pill(stringResource(Res.string.waits_all), all.count() + wanted, project == null) { only = null }
        for (p in state.projects) Pill(p.shownName(), all.filter { it.view.id == p.id }.count(), project?.id == p.id) { only = p.id }
    }
    if (project == null) desk.phone.vault?.let { VaultNotice(it) { desk.go(Place.Vault) } }
    val shown = if (project == null) all else all.filter { it.view.id == project.id }
    if (shown.isEmpty() && (project != null || wanted == 0)) Text(stringResource(if (project == null) Res.string.eye_nothing else Res.string.waits_none))
    var later by remember { mutableStateOf<Pair<String, BoardTask>?>(null) }
    later?.let { (p, t) -> LaterSheet(t, { later = null }) { desk.later(p, t.id, it) } }
    for (a in shown) key(a.view.id, a.id) {
        val place = remember { BringIntoViewRequester() }
        // Before it has its place on the page there is nowhere to go to, and the asking would come to nothing.
        var placed by remember { mutableStateOf(false) }
        Box(Modifier.bringIntoViewRequester(place).onPlaced { placed = true }) {
            when (a) {
                is Ask.Request -> RequestCard(a.view, a.request, state, desk)
                is Ask.Question -> {
                    val task = a.view.taskOf(a.waiting)
                    val holds = a.holds(state)
                    SwipeLeft(stringResource(Res.string.task_later).takeIf { holds }, { task?.let { later = a.view.id to it } }) { WaitingCard(a.view, a.waiting, state, desk) }
                }
            }
        }
        if (a.id == sought && placed) LaunchedEffect(sought) {
            place.bringIntoView()
            found()
        }
    }
    val questions = shown.filterIsInstance<Ask.Question>()
    if (questions.isNotEmpty()) Small(stringResource(if (questions.any { it.holds(state) }) Res.string.waits_hint_later else Res.string.waits_hint), Modifier.fillMaxWidth(), align = TextAlign.Center)
}

/** It can be put off from here. */
private fun Ask.Question.holds(state: UiState) = view.taskOf(waiting)?.can("task.later") == true && state.reaches(view.id) && waiting.id !in state.answered

/** One of the others on the eye's screen, in a line; touched, it is shown whole among all of them. */
@Composable
internal fun AskLines(asks: List<Ask>, state: UiState, desk: Desk) = Panel(edge = Look.current.colors.warn, padding = PaddingValues(0.dp), gap = 0) {
    val c = Look.current.colors
    val lines = if (wide) 1 else 2
    // One more is as long as the line that would say so.
    val some = if (asks.size > MOST_LINES + 1) asks.take(MOST_LINES) else asks
    some.forEachIndexed { i, a ->
        if (i > 0) HorizontalDivider(color = c.line)
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { desk.seek(a.id) }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 9.dp),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Text(a.line(), color = c.strong, fontWeight = FontWeight.Medium, maxLines = lines, overflow = TextOverflow.Ellipsis)
                if (!wide) Small(a.about(state) + " · " + age(a.since).replace(' ', '\u00a0'), lines = 3)
                else Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    // Its age is not what is cut.
                    Small(a.about(state), Modifier.weight(1f, fill = false), lines = lines)
                    Small("· " + age(a.since))
                }
            }
            Icon(Icons.Down, null, Modifier.size(18.dp), tint = c.soft)
        }
    }
    if (some.size < asks.size) {
        HorizontalDivider(color = c.line)
        Box(Modifier.fillMaxWidth().clickable(role = Role.Button) { desk.go(Place.Waiting) }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 12.dp), Alignment.Center) {
            Text(pluralStringResource(Res.plurals.waits_more, asks.size - some.size, asks.size - some.size), color = c.strong, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
        }
    }
}

private const val MOST_LINES = 4

@Composable
private fun Ask.line(): String = when (this) {
    is Ask.Request -> requestWords(request).let { (what, args) -> stringResource(what, *args.toTypedArray()) }
    is Ask.Question -> waiting.question?.let { waiting.line(reasonText(it)) } ?: view.taskOf(waiting)?.title ?: stringResource(whatWords(waiting.kind))
}

@Composable
private fun Ask.about(state: UiState): String = when (this) {
    is Ask.Request -> askerWords(request).let { (who, args) -> state.about(view, request) + " · " + stringResource(who, *args.toTypedArray()) }
    is Ask.Question -> (if (state.projects.size > 1) view.shownName() else waiting.task) + " · " + asker(view, waiting)
}

/** One of what can be chosen from, with how many it has. */
@Composable
private fun Pill(text: String, n: Int, chosen: Boolean, choose: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    // The finger's room is higher than what is seen.
    Box(Modifier.clip(shape).selectable(chosen, role = Role.RadioButton, onClick = choose).heightIn(min = 48.dp), Alignment.Center) {
        Row(
            Modifier.clip(shape).background(if (chosen) c.main else c.bg).border(1.dp, if (chosen) c.main else c.line, shape).heightIn(min = 40.dp).padding(horizontal = 13.dp, vertical = 4.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Text(text, color = if (chosen) c.ink else c.strong, fontSize = 13.sp, fontWeight = if (chosen) FontWeight.Medium else null, maxLines = 1)
            Text("$n", color = if (chosen) c.ink else if (n > 0) c.barYou else c.strong, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

/** As wide as the screen on a page that has "edge" free at its sides: what is longer goes out of sight at the phone's edge. */
private fun Modifier.toTheEdges(edge: Dp) = layout { m, constraints ->
    val more = edge.roundToPx()
    val p = m.measure(Constraints.fixedWidth(constraints.maxWidth + 2 * more))
    layout(constraints.maxWidth, p.height) { p.place(-more, 0) }
}

/** Moved to the left by a finger it does this, and comes back. "says": what that is, also for whoever does not swipe; null: it does not move. */
@Composable
private fun SwipeLeft(says: String?, then: () -> Unit, content: @Composable () -> Unit) {
    if (says == null) return Box { content() }
    var x by remember { mutableFloatStateOf(0f) }
    val far = with(LocalDensity.current) { FAR.toPx() }
    Box(
        Modifier.semantics { customActions = listOf(CustomAccessibilityAction(says) { then(); true }) }.draggable(
            rememberDraggableState { d -> x = (x + d).coerceAtMost(0f) }, Orientation.Horizontal,
            onDragStopped = {
                if (x < -far) then()
                animate(x, 0f) { at, _ -> x = at }
            },
        ),
    ) {
        if (x < 0f) Small(says, Modifier.align(Alignment.CenterEnd).padding(end = 14.dp), color = Look.current.colors.strong)
        Box(Modifier.offset { IntOffset(x.toInt(), 0) }) { content() }
    }
}

/** A swipe that is meant, not the start of one. */
private val FAR = 88.dp
