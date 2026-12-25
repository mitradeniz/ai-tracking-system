package com.aitrackingsystem.app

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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Access
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.NoAccess
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.accessKey
import com.aitrackingsystem.shared.called
import org.jetbrains.compose.resources.stringResource

fun accessName(access: Access) = when (access) {
    Access.ReadOnly -> Res.string.access_readonly
    Access.Edit -> Res.string.access_edit
    Access.Full -> Res.string.access_full
}

/** What that means for the computer. */
fun accessWords(access: Access) = when (access) {
    Access.ReadOnly -> Res.string.access_readonly_text
    Access.Edit -> Res.string.access_edit_text
    Access.Full -> Res.string.access_full_text
}

/** How much each chat may do: a page of its own, from the project's menu. */
@Composable
fun AccessScreen(view: ProjectView, state: UiState, desk: Desk) = Scrolling {
    BackTo(view.shownName()) { desk.go(Place.Project) }
    Title(stringResource(Res.string.access_chats), 22.sp)
    BoardAge(view, state)
    AccessPanel(view, state, desk)
}

/** The chats, and a button to change what one may do where the computer takes that. */
@Composable
private fun AccessPanel(view: ProjectView, state: UiState, desk: Desk) {
    val chats = view.board?.chats.orEmpty().filter { it.access != null || it.without != null }
    if (chats.isEmpty()) return Text(stringResource(if (view.board == null) Res.string.project_no_board else Res.string.access_unknown))
    val c = Look.current.colors
    val finger = state.strong?.on == true
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // It goes by itself when the computer does not take it any more.
    if (finger) chats.find { it.id == open && it.changes }?.let { chat ->
        AccessSheet(view, chat, state.reaches(view.id), { open = null }) { desk.access(view.id, chat.id, it) }
    }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Panel(padding = PaddingValues(0.dp), gap = 0) {
            chats.forEachIndexed { i, chat ->
                if (i > 0) HorizontalDivider(color = c.line)
                val busy = accessKey(view.id, chat.id) in state.busy
                val row = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp)
                val button = @Composable { m: Modifier ->
                    if (finger && chat.changes) {
                        val says = stringResource(Res.string.access_change_of, chat.called())
                        LineButton(stringResource(Res.string.access_change), m.semantics { contentDescription = says }, state.reaches(view.id) && !busy) { open = chat.id }
                    }
                }
                if (wide) Row(row, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    About(chat, busy, Modifier.weight(1f))
                    button(Modifier)
                } else Column(row, Arrangement.spacedBy(8.dp)) {
                    About(chat, busy, Modifier)
                    button(Modifier.fillMaxWidth())
                }
            }
        }
        val hint = when {
            chats.none { it.access != null } || finger && chats.any { it.changes } -> null
            chats.none { it.changes } -> Res.string.access_off
            state.strong?.able != Biometry.Ready -> Res.string.access_none
            state.strong?.stage == StrongView.Stage.Waiting -> Res.string.access_waiting
            else -> Res.string.access_make
        }
        hint?.let { Small(stringResource(it)) }
    }
}

@Composable
private fun About(chat: BoardChat, busy: Boolean, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(2.dp)) {
    Text(chat.name.ifEmpty { chat.id }, color = Look.current.colors.strong)
    val says = if (busy) Res.string.access_changing else when (chat.without) {
        NoAccess.Manual -> Res.string.access_manual
        NoAccess.Custom -> Res.string.access_custom
        NoAccess.Elsewhere -> Res.string.access_elsewhere
        null -> chat.access?.let(::accessName)
    }
    says?.let { Small(stringResource(it)) }
}

/** Before the fingerprint: which chat, what it may do now and then, and that what it does now goes on as it began. */
@Composable
private fun AccessSheet(view: ProjectView, chat: BoardChat, reaches: Boolean, close: () -> Unit, change: (Access) -> Unit) = Sheet(close) {
    val c = Look.current.colors
    val now = chat.access ?: return@Sheet
    var picked by rememberSaveable(chat.id) { mutableStateOf(now) }
    Title(stringResource(Res.string.access_title), 22.sp, align = TextAlign.Center)
    Text(chat.called(), color = c.strong, textAlign = TextAlign.Center)
    Small(listOfNotNull(view.shownName(), view.computerName).joinToString(" · "), align = TextAlign.Center)
    OneOf(Access.entries, picked, { picked = it }) { a ->
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(if (a == now) stringResource(Res.string.access_is_now, stringResource(accessName(a))) else stringResource(accessName(a)), color = c.strong)
            Small(stringResource(accessWords(a)), color = if (a == Access.Full) c.warn else c.soft)
        }
    }
    if (picked != now) {
        Text(stringResource(Res.string.access_from_to, stringResource(accessName(now)), stringResource(accessName(picked))), color = c.strong, textAlign = TextAlign.Center)
        Text(stringResource(Res.string.access_goes_on), textAlign = TextAlign.Center)
        // Whoever takes a right away may want it gone at once.
        if (picked < now) Text(stringResource(Res.string.access_less), textAlign = TextAlign.Center)
    }
    if (!reaches) Small(stringResource(Res.string.chat_not_now), color = c.warn)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        MainButton(stringResource(Res.string.access_sign), Modifier.fillMaxWidth(), reaches && picked != now) {
            change(picked)
            close()
        }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth(), onClick = close)
    }
}
