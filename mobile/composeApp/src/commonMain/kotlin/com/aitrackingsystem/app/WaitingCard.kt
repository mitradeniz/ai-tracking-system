package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.Choice
import com.aitrackingsystem.shared.Need
import com.aitrackingsystem.shared.Part
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.busyKey
import com.aitrackingsystem.shared.parts
import com.aitrackingsystem.shared.plainLine
import org.jetbrains.compose.resources.StringResource

/** What waits for the person, whole: answered here, or a touch away from its task. */
@Composable
fun WaitingCard(view: ProjectView, waiting: Waiting, state: UiState, desk: Desk) {
    val c = Look.current.colors
    val task = view.taskOf(waiting)
    // More than one project: which one it is about.
    val project = if (state.projects.size > 1) view.shownName() else null
    if (waiting.kind == WaitingKind.SignIn) return SignInCard(view, waiting, task, project, state, desk)
    Panel(opens(view, task, desk), edge = c.warn) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                project?.let { Small(it) }
                Small("${waiting.task} · ${asker(view, waiting)}")
            }
            Small(age(waiting.since))
        }
        // Without the chat's own words the card says at least what the work is.
        if (waiting.question == null) task?.let { Text(it.title, color = c.strong, fontSize = 16.sp) }
        Said(waiting)
        Choices(view, waiting, task, state, desk)
        WayOn(view, waiting, task, state, desk)
    }
}

internal fun ProjectView.taskOf(w: Waiting): BoardTask? = board?.tasks?.find { it.id == w.task }

/** The whole card leads to its task, where the rest of what can be done stands. */
@Composable
private fun opens(view: ProjectView, task: BoardTask?, desk: Desk): Modifier =
    if (task == null) Modifier else Modifier.clickable(onClickLabel = stringResource(Res.string.task_open)) { desk.open(view.id, task.id) }

/** Where nothing can be picked: a button to the page where it is answered, or read. */
@Composable
private fun WayOn(view: ProjectView, w: Waiting, task: BoardTask?, state: UiState, desk: Desk) {
    if (task == null || w.offers(task, state.strong) || w.id in state.answered) return
    val answers = w.choices.isEmpty() && w.text && task.can("task.answer")
    LineButton(stringResource(if (answers) Res.string.task_answer else Res.string.task_open), Modifier.fillMaxWidth(), edge = Look.current.colors.main) { desk.open(view.id, task.id) }
}

/** How low the card may get: this many lines of the question stay. */
private const val LEAST_LINES = 2

/**
 * The first of them on the eye's screen. It gets no higher than there is room for: the detail gives way, then the question's end,
 * never the options; its page has all of it. What gives a right is not cut: it is all read before it is answered.
 */
@Composable
internal fun FirstCard(view: ProjectView, w: Waiting, state: UiState, desk: Desk) {
    val task = view.taskOf(w)
    if (w.exact) return WaitingCard(view, w, state, desk)
    val c = Look.current.colors
    val about = if (state.projects.size > 1) view.shownName() else w.task
    val detail = if (w.question == null) null else w.detail
    // In large type the options need the room.
    val short = detail?.takeIf { wide }
    val line = with(LocalDensity.current) { (16.sp * 1.4f).roundToPx() }
    Panel(opens(view, task, desk), edge = c.warn, padding = PaddingValues(14.dp)) {
        Layout({
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                Small("$about · ${asker(view, w)}", Modifier.weight(1f), lines = if (wide) 1 else 2)
                Small(age(w.since))
            }
            Text(w.question?.let { w.line(reasonText(it)) } ?: task?.title ?: stringResource(whatWords(w.kind)), color = c.strong, fontSize = 16.sp, lineHeight = 1.4.em, fontWeight = FontWeight.Medium, overflow = TextOverflow.Ellipsis)
            // Without the chat's own words: what is to be done with it.
            val told = short?.let { w.line(it) } ?: if (w.question == null && task != null) stringResource(whatWords(w.kind)) else null
            if (told == null) Spacer(Modifier) else Text(told, color = c.soft, fontSize = 14.sp, lineHeight = 1.4.em, overflow = TextOverflow.Ellipsis)
            Small(stringResource(Res.string.waits_read), color = c.strong)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Choices(view, w, task, state, desk)
                WayOn(view, w, task, state, desk)
            }
        }, measurePolicy = CardPolicy(line, left = (detail != null && short == null) || Part.Note in w.parts()))
    }
}

/**
 * A line about it, the question, its detail, the words that there is more to read, and what is touched. "line": how high one of the
 * question's is. "left": something is not here however much room there is.
 */
private class CardPolicy(private val line: Int, private val left: Boolean) : MeasurePolicy {
    private fun Density.gap() = 8.dp.roundToPx()

    override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult {
        val width = constraints.maxWidth
        val free = Constraints(maxWidth = width)
        val (about, question, detail, read, touch) = measurables
        val top = about.measure(free)
        val end = touch.measure(free)
        val asks = question.maxIntrinsicHeight(width)
        val more = detail.maxIntrinsicHeight(width)
        val room = if (constraints.hasBoundedHeight) constraints.maxHeight - top.height - end.height - 2 * gap() else Int.MAX_VALUE
        // Whatever is cut, or not here at all, is said to be there.
        val says = if (left || asks + (if (more > 0) more + gap() else 0) > room) read.measure(free) else null
        val texts = room - (says?.let { it.height + gap() } ?: 0)
        // Whole lines, so that none is cut through its middle.
        val asked = question.measure(Constraints(maxWidth = width, maxHeight = if (asks <= texts) asks else maxOf(texts / line, LEAST_LINES) * line))
        val rest = texts - asked.height - gap()
        val lines = if (rest >= more) more else rest / line * line
        val told = if (more == 0 || lines <= 0 || asked.height < asks) null else detail.measure(Constraints(maxWidth = width, maxHeight = lines))
        val parts = listOfNotNull(top, asked, told, says, end)
        val height = parts.sumOf { it.height } + gap() * (parts.size - 1)
        return layout(width, height) {
            var y = 0
            for (p in parts) {
                p.placeRelative(0, y)
                y += p.height + gap()
            }
        }
    }

    override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int {
        val (about, question, detail, read, touch) = measurables
        val asks = question.maxIntrinsicHeight(width)
        val less = left || asks > LEAST_LINES * line || detail.maxIntrinsicHeight(width) > 0
        return about.maxIntrinsicHeight(width) + minOf(asks, LEAST_LINES * line) + touch.maxIntrinsicHeight(width) + 2 * gap() + if (less) read.maxIntrinsicHeight(width) + gap() else 0
    }

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int {
        val (about, question, detail, read, touch) = measurables
        val more = detail.maxIntrinsicHeight(width)
        return listOfNotNull(about, question, touch).sumOf { it.maxIntrinsicHeight(width) } + 2 * gap() +
            (if (more > 0) more + gap() else 0) + if (left) read.maxIntrinsicHeight(width) + gap() else 0
    }
}

/** Nothing on the phone helps but bringing the window to the front, so it takes less room. */
@Composable
private fun SignInCard(view: ProjectView, waiting: Waiting, task: BoardTask?, project: String?, state: UiState, desk: Desk) = Panel(opens(view, task, desk), edge = Look.current.colors.warn, padding = PaddingValues(16.dp, 12.dp, 12.dp, 12.dp)) {
    val c = Look.current.colors
    val words = @Composable { m: Modifier ->
        Column(m, Arrangement.spacedBy(2.dp)) {
            project?.let { Small(it) }
            Small("${waiting.task} · ${asker(view, waiting)}")
            Question(waiting)
        }
    }
    val button = @Composable { m: Modifier ->
        if (task?.can("task.show") == true) LineButton(stringResource(Res.string.task_show), m, free(view, waiting, "task.show", state), edge = c.main) { desk.act(view.id, waiting.task, "task.show") }
        else if (task != null) LineButton(stringResource(Res.string.task_open), m) { desk.open(view.id, waiting.task) }
    }
    if (wide) Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        words(Modifier.weight(1f))
        button(Modifier)
    } else {
        words(Modifier)
        button(Modifier.fillMaxWidth())
    }
}

/** On the task's own screen: everything to read before it is answered. Its options are at the foot of the page; the manager's note is below. */
@Composable
internal fun WaitingPanel(w: Waiting, task: BoardTask, state: UiState) = Panel(edge = Look.current.colors.warn) {
    Said(w, w.parts() - Part.Note)
    if (w.id !in state.answered && !w.offers(task, state.strong)) ChoiceWords(w, task, state)
}

@Composable
internal fun asker(view: ProjectView, w: Waiting): String {
    val who = view.board?.chat(w.agent) ?: stringResource(Res.string.ask_someone)
    return stringResource(askWords(w.kind), who)
}

/**
 * Shown letter for letter. What asks for a right may have the command itself in it, where such marks are a part of what
 * is allowed; and a sign-in is the program's own line.
 */
private val Waiting.exact get() = strong || need != null || kind == WaitingKind.Approval || kind == WaitingKind.SignIn

/** Its words where there is room for a line only: a notification, a row of the project's page. */
internal fun Waiting?.line(text: String): String = if (this?.exact == true) text else plainLine(text)

/** Everything to read before it is answered. */
@Composable
private fun Said(w: Waiting, parts: List<Part> = w.parts()) {
    for (part in parts) when (part) {
        Part.Need -> w.need?.let { Small(stringResource(needWords(it))) }
        Part.Question -> Question(w)
        Part.Detail -> w.detail?.let { if (w.exact) Text(it, fontSize = 14.sp) else Marked(it, fontSize = 14.sp) }
        Part.Note -> w.note?.let {
            Column {
                Small(stringResource(Res.string.manager_note))
                Marked(it, fontSize = 14.sp)
            }
        }
    }
}

fun needWords(need: Need) = when (need) {
    Need.Command -> Res.string.need_command
    Need.Network -> Res.string.need_network
    Need.Folder -> Res.string.need_folder
    Need.ComputerUse -> Res.string.need_computer_use
}

fun askWords(kind: WaitingKind) = when (kind) {
    WaitingKind.Decision -> Res.string.ask_decision
    WaitingKind.Approval -> Res.string.ask_approval
    WaitingKind.SignIn -> Res.string.ask_sign_in
    WaitingKind.Review -> Res.string.ask_review
    WaitingKind.Failed -> Res.string.ask_failed
}

/** For when the chat's own words are not known. */
fun whatWords(kind: WaitingKind) = when (kind) {
    WaitingKind.Decision -> Res.string.what_decision
    WaitingKind.Approval -> Res.string.what_approval
    WaitingKind.SignIn -> Res.string.what_sign_in
    WaitingKind.Review -> Res.string.what_review
    WaitingKind.Failed -> Res.string.what_failed
}

@Composable
private fun Question(w: Waiting) {
    val c = Look.current.colors
    val question = w.question
    if (question == null) Text(stringResource(whatWords(w.kind)))
    else if (w.exact) Text(reasonText(question), color = c.strong, fontSize = if (w.kind == WaitingKind.SignIn) 15.sp else 16.sp)
    else Reasoned(question, c.strong)
    // There it is the program's own line, which does not say where: nobody signs in on the phone.
    if (w.question != null && w.kind == WaitingKind.SignIn) Small(stringResource(whatWords(w.kind)))
}

/** Its question is not being answered, nor this done to it, and the computer can be reached. */
private fun free(view: ProjectView, w: Waiting, action: String, state: UiState) =
    state.reaches(view.id) && w.id !in state.busy && w.id !in state.answered && busyKey(view.id, w.task, action) !in state.busy

/** Its options are buttons on this phone. What gives a right is offered only with the key the computers take it from. */
internal fun Waiting.offers(task: BoardTask?, key: StrongView?): Boolean = choices.isNotEmpty() && task?.can("task.answer") == true && (!strong || key?.on == true)

/** The options: buttons when this phone may pick one, else what they are and where it is answered. */
@Composable
private fun Choices(view: ProjectView, w: Waiting, task: BoardTask?, state: UiState, desk: Desk) =
    if (w.id in state.answered || w.offers(task, state.strong)) ChoiceButtons(view, w, state, desk) else ChoiceWords(w, task, state)

@Composable
private fun Choice.said() = if (approve) stringResource(Res.string.choice_approve) else label

/** For one that is offered here; or that its answer was taken. */
@Composable
internal fun ChoiceButtons(view: ProjectView, w: Waiting, state: UiState, desk: Desk) {
    val c = Look.current.colors
    if (w.id in state.answered) return Small(stringResource(Res.string.answer_taken), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = c.strong)
    val recommended = stringResource(Res.string.choice_recommended)
    val button = @Composable { i: Int, m: Modifier ->
        val x = w.choices[i]
        val on = free(view, w, "task.answer", state)
        if (x.recommended || w.choices.size == 1) MainButton(x.said(), if (x.recommended) m.semantics { stateDescription = recommended } else m, on) { desk.pick(view.id, w, i) }
        else LineButton(x.said(), m, on, edge = c.main) { desk.pick(view.id, w, i) }
    }
    // In the chat's order. Side by side only when they are short.
    if (w.choices.all { it.said().length <= 14 } && w.choices.size > 1) Pairs(w.choices.size, button)
    else Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { w.choices.indices.forEach { button(it, Modifier.fillMaxWidth()) } }
    if (w.id in state.busy) Small(stringResource(Res.string.chat_sending)) else if (w.strong && state.strong?.on == true) Small(stringResource(Res.string.choice_finger))
}

/** For one that is not: what could be picked, and where. */
@Composable
private fun ChoiceWords(w: Waiting, task: BoardTask?, state: UiState) {
    for (x in w.choices) Text("• " + if (x.recommended) stringResource(Res.string.choice_marked, x.said()) else x.said(), color = Look.current.colors.strong)
    choiceHint(w, task, state.strong)?.let { Small(stringResource(it)) }
}

/** Why the options are no buttons, and where the question is answered; null: nothing to say. */
internal fun choiceHint(w: Waiting, task: BoardTask?, strong: StrongView?): StringResource? {
    val answers = task?.can("task.answer") == true
    return when {
        w.strong -> when {
            !answers || w.choices.isEmpty() -> Res.string.choice_strong
            strong?.able == Biometry.Ready -> if (strong.stage == StrongView.Stage.Waiting) Res.string.choice_strong_waiting else Res.string.choice_strong_make
            strong != null -> Res.string.choice_strong_none
            else -> Res.string.choice_strong
        }
        w.choices.isNotEmpty() && task?.can("task.reply") == true -> Res.string.choice_write
        w.choices.isNotEmpty() || (!answers && task?.can("task.reply") != true && w.kind != WaitingKind.SignIn) ->
            // The computer takes no answer while the chat is at work, and does once it pauses.
            if (task?.can("task.stop") == true) Res.string.choice_working else Res.string.choice_computer
        else -> null
    }
}
