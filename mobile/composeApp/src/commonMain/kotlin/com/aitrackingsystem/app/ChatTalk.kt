package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Talk
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.unsendKey
import kotlinx.coroutines.delay

/** What the person wrote and what came of it, with the day above the first of each. "before": what was said before this. */
@Composable
internal fun Said(t: Talk, before: Talk?, view: ProjectView, state: UiState, model: Phone, drafts: Drafts) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
    val c = Look.current.colors
    val at = t.at()
    if (at != null) {
        val day = dayText(at)
        if (before?.at()?.let { dayText(it) } != day) Small(if (day == dayText(LocalNow.current)) stringResource(Res.string.chat_today) else day, Modifier.fillMaxWidth().semantics { heading() }, align = TextAlign.Center)
    }
    for (msg in t.messages) Mine(msg, t, view, state, model, drafts)
    // For one that waits again: how the look that read it ended.
    val run = t.run ?: t.last ?: return@Column
    val answer = run.reply ?: run.summary
    if (run.state == "failed") run.error?.let { Small(it, Modifier.widthIn(max = 322.dp), color = c.bad) }
    if (answer != null && !t.queued) Answer(answer)
}

private fun Talk.at(): Long? = messages.firstOrNull()?.at?.let { epochMs(it) }

/** Something that can be done with what was said. */
private class Deed(val name: String, val free: Boolean = true, val act: () -> Unit)

/** What a long touch of something said opens: all that can be done with it. */
@Composable
private fun Deeds(all: List<Deed>, close: () -> Unit) = Sheet(close) {
    Title(stringResource(Res.string.chat_hold), 19.sp, align = TextAlign.Center)
    for (d in all) LineButton(d.name, Modifier.fillMaxWidth(), d.free) {
        close()
        d.act()
    }
    PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth(), onClick = close)
}

@Composable
private fun Modifier.held(open: () -> Unit): Modifier {
    val now by rememberUpdatedState(open)
    val haptic = LocalHapticFeedback.current
    return pointerInput(Unit) {
        detectTapGestures(onLongPress = {
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            now()
        })
    }
}

/** The same for whoever does not touch the screen for long: a screen reader opens it like a button, or does one of them at once from its own menu. */
private fun SemanticsPropertyReceiver.deeds(says: String, all: List<Deed>, open: () -> Unit) {
    onClick(says) { open(); true }
    onLongClick(says) { open(); true }
    customActions = all.filter { it.free }.map { d -> CustomAccessibilityAction(d.name) { d.act(); true } }
}

/** What the manager wrote. Its parts are read out one by one; what can be done with all of it has a place of its own before them. */
@Composable
private fun Answer(text: String) {
    var open by remember { mutableStateOf(false) }
    val (copy, copied) = copying()
    // What is copied is what was written, with its marks.
    val all = listOf(Deed(stringResource(Res.string.chat_copy)) { copy(text) })
    val (name, says) = stringResource(Res.string.chat_answer) to stringResource(Res.string.chat_hold)
    Column(Modifier.widthIn(max = 322.dp)) {
        Box(Modifier.held { open = true }) {
            Box(Modifier.matchParentSize().semantics { contentDescription = name; deeds(says, all) { open = true } })
            Marked(text, Modifier.padding(vertical = 4.dp))
        }
        if (copied) Copied()
    }
    if (open) Deeds(all) { open = false }
}

/** Copies, and says so for a moment. */
@Composable
private fun copying(): Pair<(String) -> Unit, Boolean> {
    val copy = rememberCopy()
    var times by remember { mutableIntStateOf(0) }
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(times) {
        if (shown) delay(2000)
        shown = false
    }
    return { it: String -> copy(it); shown = true; times++; Unit } to shown
}

@Composable
private fun Copied(modifier: Modifier = Modifier) = Small(stringResource(Res.string.chat_copied), modifier.semantics { liveRegion = LiveRegionMode.Polite })

@Composable
private fun Mine(msg: PersonMessage, t: Talk, view: ProjectView, state: UiState, model: Phone, drafts: Drafts) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.End) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp)
    val changing = drafts.of(view.id).editing == msg.id
    val live = view.manager?.live
    val reaches = state.reaches(view.id)
    val free = reaches && view.id !in state.writing && unsendKey(view.id, msg.id) !in state.busy
    // Sent once more, it counts as the key that signs it now.
    val again = free && !(drafts.finger(view.id) && state.strong?.on != true)
    val (copy, copied) = copying()
    // What is only possible for now stands below the message as well: nobody would look for it behind a long touch.
    val now = buildList {
        if (t.canUnsend) add(Deed(stringResource(Res.string.chat_unsend), free) { drafts.unsend(model, view.id, msg.id) })
        if (t.queued && t.last != null && !msg.brief) add(Deed(stringResource(Res.string.chat_retry), again) { drafts.again(model, view.id, msg, inPlace = true) })
        if (t.canResend && !msg.brief) add(Deed(stringResource(Res.string.chat_resend), again) { drafts.again(model, view.id, msg, inPlace = false) })
    }
    // What the app wrote for the person (a button) is not theirs to change, only to take back.
    val all = (if (msg.brief) emptyList() else listOfNotNull(
        Deed(stringResource(if (t.canEdit(live)) Res.string.chat_edit else Res.string.chat_edit_send), view.id !in state.writing) { drafts.edit(view.id, msg, t.canEdit(live)) },
        if (msg.text.isEmpty()) null else Deed(stringResource(Res.string.chat_copy)) { copy(msg.text) },
    )) + now
    var open by remember { mutableStateOf(false) }
    val says = stringResource(Res.string.chat_hold)
    // Dashed: it has not been read, so it can still be taken back.
    val outline = if (t.queued) Modifier.dashed(if (changing) c.warn else c.line) else if (changing) Modifier.border(1.dp, c.warn, shape) else Modifier
    val asks = if (all.isEmpty()) Modifier else Modifier.held { open = true }.semantics(mergeDescendants = true) { deeds(says, all) { open = true } }
    Column(Modifier.widthIn(max = 300.dp).clip(shape).background(c.mine).then(outline).then(asks).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
        if (msg.images.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            // Several: two in a row.
            val width = if (msg.images.size == 1) 132.dp else 126.dp
            for (id in msg.images) ChatImage(model, view.id, remember(id) { Attached.Kept(id) }, reaches, width)
        }
        if (msg.text.isNotEmpty()) Text(msg.text, color = c.strong)
        val note = when {
            t.queued && t.last != null -> Res.string.chat_failed_waits
            t.queued -> Res.string.chat_queued
            t.canStop -> Res.string.chat_reads
            t.run?.state == "stopped" -> Res.string.chat_stopped
            t.run?.state == "failed" -> Res.string.chat_failed
            else -> null
        }
        val notes = listOfNotNull(if (msg.edited) stringResource(Res.string.chat_edited) else null, note?.let { stringResource(it) })
        if (notes.isNotEmpty()) Small(notes.joinToString(", "))
    }
    if (now.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) { for (d in now) Tool(d.name, d.free, d.act) }
    if (copied) Copied()
    if (open) Deeds(all) { open = false }
}

private fun Modifier.dashed(color: Color) = drawBehind {
    val w = 1.dp.toPx()
    val r = CornerRadius(16.dp.toPx())
    val path = Path().apply { addRoundRect(RoundRect(Rect(w / 2, w / 2, size.width - w / 2, size.height - w / 2), r, r, CornerRadius(4.dp.toPx()), r)) }
    drawPath(path, color, style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
}

/** A small button of words under a message. */
@Composable
internal fun Tool(text: String, enabled: Boolean = true, onClick: () -> Unit) = Box(
    Modifier.alpha(if (enabled) 1f else 0.5f).clip(RoundedCornerShape(8.dp)).clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 44.dp).padding(horizontal = 4.dp),
    Alignment.Center,
) { Text(text, color = Look.current.colors.strong, fontSize = 13.sp, fontWeight = FontWeight.Medium) }
