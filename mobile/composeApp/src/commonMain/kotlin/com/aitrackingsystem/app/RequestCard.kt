package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.PlanChange
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Undecided
import com.aitrackingsystem.shared.about
import com.aitrackingsystem.shared.called
import com.aitrackingsystem.shared.seenText
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.stringResource

/** What happens when the person approves it; the first argument is the computer, the second the folder. The card and the page before the fingerprint say the same. */
fun requestWords(r: ChatRequest): Pair<StringResource, List<String>> = when (r.action) {
    RequestAction.Open -> Res.string.request_open
    RequestAction.Folder -> Res.string.request_folder
    RequestAction.Cowork -> if (r.shown.changes.isNullOrEmpty()) Res.string.request_cowork else Res.string.request_cowork_with
    RequestAction.Dispatch -> if (r.shown.auto == "on") Res.string.request_dispatch_on else Res.string.request_dispatch_off
    RequestAction.Remove -> Res.string.request_remove
} to listOf(r.computer, r.shown.folder.orEmpty())

/** The parts of what a task of the plan would get, each with what stands in it. */
fun changeWords(c: PlanChange): List<Pair<StringResource, String>> = listOfNotNull(
    c.allowedPaths?.ifEmpty { null }?.let { Res.string.request_change_paths to it.joinToString(", ") },
    c.dependsOn?.ifEmpty { null }?.let { Res.string.request_change_waits to it.joinToString(", ") },
    if (c.mainOnly == true) Res.string.request_change_main to "" else null,
)

/** Who asks: the chat with its project, and its computer when that is another one. */
fun askerWords(r: ChatRequest): Pair<StringResource, List<String>> = r.shown.by.let { by ->
    by.computer?.let { Res.string.request_from_there to listOf(by.called(), by.project, it) } ?: (Res.string.request_from to listOf(by.called(), by.project))
}

/** Why there are no buttons, and where it is decided; null: it is decided here. */
internal fun requestHint(r: ChatRequest, strong: StrongView?): StringResource? = when {
    r.not == Undecided.Cut -> Res.string.request_cut
    r.not == Undecided.Computer -> Res.string.request_computer
    strong?.on == true -> null
    strong?.able != Biometry.Ready -> Res.string.request_none
    strong.stage == StrongView.Stage.Waiting -> Res.string.request_key_waits
    else -> Res.string.request_key
}

/** What a chat prepared, with all that is approved, and the person's two answers. */
@Composable
fun RequestCard(view: ProjectView, r: ChatRequest, state: UiState, desk: Desk) = Panel(edge = Look.current.colors.warn) {
    val c = Look.current.colors
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            Small(state.about(view, r))
            val (who, args) = askerWords(r)
            Small(stringResource(who, *args.toTypedArray()))
        }
        Small(age(r.since))
    }
    // Letter for letter: a folder and a path are a part of what is approved.
    val (what, args) = requestWords(r)
    Text(stringResource(what, *args.toTypedArray()), color = c.strong, fontSize = 16.sp)
    for (change in r.shown.changes.orEmpty()) {
        val parts = changeWords(change).map { (text, arg) -> stringResource(text, arg) }
        Text((listOf(change.id) + parts).joinToString(" · "), color = c.strong, fontSize = 14.sp)
    }
    r.shown.why?.let(::seenText)?.ifEmpty { null }?.let {
        Column {
            Small(stringResource(Res.string.request_why))
            Text(it, fontSize = 14.sp)
        }
    }
    if (r.id in state.answered) return@Panel Small(stringResource(Res.string.answer_taken), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = c.strong)
    requestHint(r, state.strong)?.let { return@Panel Small(stringResource(it, r.computer)) }
    val busy = r.id in state.busy
    val on = state.link == Link.Live && !busy
    Pairs(2) { i, m ->
        if (i == 0) MainButton(stringResource(Res.string.choice_approve), m, on) { desk.decide(view.id, r, true) }
        else LineButton(stringResource(Res.string.request_reject), m, on, edge = c.main) { desk.decide(view.id, r, false) }
    }
    Small(stringResource(if (busy) Res.string.chat_sending else Res.string.request_finger))
}
