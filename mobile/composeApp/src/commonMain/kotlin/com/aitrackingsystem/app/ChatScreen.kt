package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.Talk
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.talksOf
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

/** The conversation with a project's manager. */
@Composable
fun ChatScreen(view: ProjectView?, state: UiState, model: AppModel) {
    val m = view?.manager
    val talks = remember(m) { talksOf(m ?: ManagerDoc()).asReversed() }
    val reaches = view != null && state.reaches(view.id)
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Eye(state.ring().ifEmpty { listOf(RingPart.Wait) }, if (state.away != null) EyeMood.Closed else if (m?.running == true) EyeMood.Busy else EyeMood.Watching, 72.dp, gaze = EyeGaze.Down, spoken = false)
            Column(Modifier.weight(1f)) {
                Title(stringResource(Res.string.nav_manager), 19.sp)
                view?.let { Small(it.name) }
                Small(
                    stringResource(
                        when {
                            state.away != null -> Res.string.away_title
                            m?.running == true && talks.any { it.canStop } -> Res.string.chat_reading
                            m?.running == true -> Res.string.chat_looking
                            m?.enabled == true -> Res.string.chat_watching
                            else -> Res.string.chat_off
                        },
                    ),
                )
            }
            if (m?.running == true && reaches) LineButton(stringResource(Res.string.chat_stop)) { model.stopLook(view.id) }
        }
        HorizontalDivider(color = Look.current.colors.line)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp), reverseLayout = true, verticalArrangement = Arrangement.spacedBy(14.dp, Alignment.Bottom)) {
            item { Box(Modifier.size(1.dp)) }
            items(talks, key = { it.key }) { Said(it) }
            if (talks.isEmpty()) item { Small(stringResource(Res.string.chat_empty)) }
        }
        HorizontalDivider(color = Look.current.colors.line)
        Writing(view, reaches, model)
    }
}

@Composable
private fun Said(t: Talk) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
    for (msg in t.messages) Mine(msg, t)
    val answer = t.run?.let { it.reply ?: it.summary }
    if (answer != null) Text(answer, Modifier.widthIn(max = 322.dp))
}

@Composable
private fun Mine(msg: PersonMessage, t: Talk) = Row(Modifier.fillMaxWidth(), Arrangement.End) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp)
    Column(Modifier.widthIn(max = 300.dp).clip(shape).background(c.mine).border(1.dp, c.line, shape).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
        if (msg.images.isNotEmpty()) Small(pluralStringResource(Res.plurals.chat_images, msg.images.size, msg.images.size))
        if (msg.text.isNotEmpty()) Text(msg.text, color = c.strong)
        val note = when {
            t.queued -> Res.string.chat_queued
            t.canStop -> Res.string.chat_reads
            t.run?.state == "stopped" -> Res.string.chat_stopped
            t.run?.state == "failed" -> Res.string.chat_failed
            else -> null
        }
        note?.let { Small(stringResource(it)) }
    }
}

/** What is written stays until the computer took it. */
@Composable
private fun Writing(view: ProjectView?, reaches: Boolean, model: AppModel) {
    var text by rememberSaveable(view?.id) { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val c = Look.current.colors
    val can = reaches && !sending && text.isNotBlank()
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
        if (!reaches) Small(stringResource(Res.string.chat_not_now), color = c.warn) else if (sending) Small(stringResource(Res.string.chat_sending))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            val label = stringResource(Res.string.chat_write)
            Field(text, { text = it }, label, Modifier.weight(1f), placeholder = label, enabled = !sending, lines = 5, labelShown = false)
            Box(
                Modifier.size(48.dp).alpha(if (can) 1f else 0.5f).clip(RoundedCornerShape(Look.current.buttonRadius)).background(c.main).clickable(can, role = Role.Button) {
                    sending = true
                    scope.launch {
                        if (model.write(view!!.id, text.trim())) text = ""
                        sending = false
                    }
                },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Send, stringResource(Res.string.chat_send), Modifier.size(20.dp), tint = c.ink) }
        }
    }
}
