package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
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
import org.jetbrains.compose.resources.stringResource

/** What waits for the person, on the eye's screen: answered here, or a step away from its task. */
@Composable
fun WaitingCard(view: ProjectView, waiting: Waiting, state: UiState, desk: Desk) {
    val c = Look.current.colors
    val task = view.board?.tasks?.find { it.id == waiting.task }
    // More than one project: which one it is about.
    val project = if (state.projects.size > 1) view.shownName() else null
    if (waiting.kind == WaitingKind.SignIn) return SignInCard(view, waiting, task, project, state, desk)
    Panel(edge = c.warn) {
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
        // One below the other when both do not fit, as in large type.
        FlowRow(Modifier.fillMaxWidth(), if (task?.can("task.handBack") == true) Arrangement.SpaceBetween else Arrangement.End) {
            if (task?.can("task.handBack") == true) PlainButton(stringResource(Res.string.task_hand_back), enabled = free(view, waiting, "task.handBack", state)) { desk.act(view.id, waiting.task, "task.handBack") }
            if (task != null) PlainButton(stringResource(Res.string.task_open)) { desk.open(view.id, waiting.task) }
        }
    }
}

/** Nothing on the phone helps but bringing the window to the front, so it takes less room. */
@Composable
private fun SignInCard(view: ProjectView, waiting: Waiting, task: BoardTask?, project: String?, state: UiState, desk: Desk) = Panel(padding = PaddingValues(16.dp, 12.dp, 12.dp, 12.dp)) {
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

/** On the task's own screen: with everything the chat and the manager wrote about it. */
@Composable
fun WaitingPanel(view: ProjectView, waiting: Waiting, task: BoardTask, state: UiState, desk: Desk) = Panel(edge = Look.current.colors.warn) {
    Said(waiting)
    Choices(view, waiting, task, state, desk)
    // Words go to exactly this question; without that they go to the chat, below on the screen.
    if (waiting.text && task.can("task.answer") && !task.can("task.reply") && waiting.id !in state.answered) {
        WriteTo(waiting.id, stringResource(Res.string.answer_write), state.reaches(view.id), waiting.id in state.busy, desk) { desk.answer(view.id, waiting) }
    }
}

@Composable
private fun asker(view: ProjectView, w: Waiting): String {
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
private fun Said(w: Waiting) {
    for (part in w.parts()) when (part) {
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

/** The options: buttons when this phone may pick one, else what they are and where it is answered. */
@Composable
private fun Choices(view: ProjectView, w: Waiting, task: BoardTask?, state: UiState, desk: Desk) {
    val c = Look.current.colors
    if (w.id in state.answered) return Small(stringResource(Res.string.answer_taken), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = c.strong)
    val label = @Composable { x: Choice -> if (x.approve) stringResource(Res.string.choice_approve) else x.label }
    val answers = task?.can("task.answer") == true
    // What gives a right is offered here only with the key the computers take it from.
    val finger = w.strong && state.strong?.on == true
    if (w.choices.isNotEmpty() && answers && (!w.strong || finger)) {
        val recommended = stringResource(Res.string.choice_recommended)
        val button = @Composable { i: Int, m: Modifier ->
            val x = w.choices[i]
            val on = free(view, w, "task.answer", state)
            if (x.recommended || w.choices.size == 1) MainButton(label(x), if (x.recommended) m.semantics { stateDescription = recommended } else m, on) { desk.pick(view.id, w, i) }
            else LineButton(label(x), m, on, edge = c.main) { desk.pick(view.id, w, i) }
        }
        // In the chat's order. Side by side only when they are short.
        if (w.choices.all { label(it).length <= 14 } && w.choices.size > 1) Pairs(w.choices.size, button)
        else Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { w.choices.indices.forEach { button(it, Modifier.fillMaxWidth()) } }
        if (w.id in state.busy) Small(stringResource(Res.string.chat_sending)) else if (finger) Small(stringResource(Res.string.choice_finger))
        return
    }
    for (x in w.choices) Text("• " + if (x.recommended) stringResource(Res.string.choice_marked, label(x)) else label(x), color = c.strong)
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
