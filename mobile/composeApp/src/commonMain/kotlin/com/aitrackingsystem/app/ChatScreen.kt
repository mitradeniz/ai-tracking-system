package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.MAX_ANSWER_CHARS
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.Talk
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.stopKey
import com.aitrackingsystem.shared.talksOf
import com.aitrackingsystem.shared.unsendKey
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.stringResource

/** A look that has gone on for this long is worth stopping for an answer, as on the desktop. */
private const val LONG_LOOK_MS = 2 * 60_000L

/** The conversation with a project's manager: what the eye's chat does on the desktop, by the same rules (Talk). */
@Composable
fun ChatScreen(view: ProjectView?, state: UiState, model: Phone, drafts: Drafts) = BoxWithConstraints(Modifier.fillMaxSize()) {
    // On a phone that lies on its side the keyboard leaves room for the field and nothing else.
    Conversation(view, state, model, drafts, low = maxHeight < 220.dp)
}

/** "low": without who it is with. */
@Composable
private fun Conversation(view: ProjectView?, state: UiState, model: Phone, drafts: Drafts, low: Boolean) {
    val m = view?.manager
    val talks = remember(m) { talksOf(m ?: ManagerDoc()).asReversed() }
    val reaches = view != null && state.reaches(view.id)
    val list = rememberLazyListState()
    // What was just sent, and its answer, come into view.
    val newest = talks.firstOrNull()?.let { "${it.key}/${it.run?.state}" }
    LaunchedEffect(view?.id, newest) { list.animateScrollToItem(0) }
    Column(Modifier.fillMaxSize()) {
        if (!low) Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Eye(state.ring().ifEmpty { listOf(RingPart.Wait) }, if (state.away != null) EyeMood.Closed else if (m?.running == true) EyeMood.Busy else EyeMood.Watching, 72.dp, gaze = EyeGaze.Down, spoken = false)
            Column(Modifier.weight(1f)) {
                Title(stringResource(Res.string.nav_manager), 19.sp)
                view?.let { Small(it.shownName()) }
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
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            // While it carries out what it decided it cannot be stopped; that ends in a moment.
            if (m?.running == true && m.live?.acting != true && reaches) StopButton(stopKey(view.id) !in state.busy) { drafts.stop(model, view.id) }
        }
        HorizontalDivider(color = Look.current.colors.line)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp), list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(14.dp, Alignment.Bottom)) {
            item { Box(Modifier.size(1.dp)) }
            if (view != null) items(talks, key = { it.key }) { Said(it, view, state, model, drafts) }
            if (talks.isEmpty()) item { Small(stringResource(Res.string.chat_empty)) }
            item { Box(Modifier.size(1.dp)) }
        }
        HorizontalDivider(color = Look.current.colors.line)
        if (view != null) Writing(view, talks, state, model, drafts)
    }
}

@Composable
private fun StopButton(enabled: Boolean, onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    Row(
        Modifier.alpha(if (enabled) 1f else 0.5f).clip(shape).border(1.dp, c.line, shape).clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(10.dp).background(c.main, RoundedCornerShape(2.dp)))
        Text(stringResource(Res.string.chat_stop), color = c.strong, fontSize = 14.sp)
    }
}

@Composable
private fun Said(t: Talk, view: ProjectView, state: UiState, model: Phone, drafts: Drafts) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
    val c = Look.current.colors
    for (msg in t.messages) Mine(msg, t, view, state, model, drafts)
    // For one that waits again: how the look that read it ended.
    val run = t.run ?: t.last ?: return@Column
    val answer = run.reply ?: run.summary
    if (run.state == "failed") run.error?.let { Small(it, Modifier.widthIn(max = 322.dp), color = c.bad) }
    if (answer != null && !t.queued) Column(Modifier.widthIn(max = 322.dp)) {
        Text(answer)
        // Its picture stands under the first letter, not its edge.
        Copy(answer, Modifier.offset(x = (-14).dp))
    }
}

@Composable
private fun Mine(msg: PersonMessage, t: Talk, view: ProjectView, state: UiState, model: Phone, drafts: Drafts) = Row(Modifier.fillMaxWidth(), Arrangement.End) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp)
    val edge = if (drafts.of(view.id).editing == msg.id) c.warn else c.line
    val live = view.manager?.live
    val reaches = state.reaches(view.id)
    val free = reaches && view.id !in state.writing && unsendKey(view.id, msg.id) !in state.busy
    // Sent once more, it counts as the key that signs it now.
    val again = free && !(drafts.finger(view.id) && state.strong?.on != true)
    // Dashed: it has not been read, so it can still be taken back.
    val outline = if (t.queued) Modifier.dashed(edge) else Modifier.border(1.dp, edge, shape)
    Column(Modifier.widthIn(max = 300.dp).clip(shape).background(c.mine).then(outline).padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 2.dp), Arrangement.spacedBy(6.dp)) {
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
        // With two things to do there is no room for it beside them.
        val above = t.canUnsend || t.canResend
        if (above && notes.isNotEmpty()) Small(notes.joinToString(", "))
        Row(Modifier.align(Alignment.End), verticalAlignment = Alignment.Bottom) {
            FlowRow(Modifier.weight(1f, fill = false), Arrangement.spacedBy(8.dp, Alignment.End), itemVerticalAlignment = Alignment.CenterVertically) {
                if (!above && notes.isNotEmpty()) Small(notes.joinToString(", "))
                // What the app wrote for the person (a button) is not theirs to change, only to take back.
                if (!msg.brief) Tool(stringResource(if (t.run?.state == "done") Res.string.chat_edit_send else Res.string.chat_edit), view.id !in state.writing) { drafts.edit(view.id, msg, t.canEdit(live)) }
                if (t.canUnsend) Tool(stringResource(Res.string.chat_unsend), free) { drafts.unsend(model, view.id, msg.id) }
                if (t.queued && t.last != null && !msg.brief) Tool(stringResource(Res.string.chat_retry), again) { drafts.again(model, view.id, msg, inPlace = true) }
                if (t.canResend && !msg.brief) Tool(stringResource(Res.string.chat_resend), again) { drafts.again(model, view.id, msg, inPlace = false) }
            }
            if (msg.text.isNotEmpty() && !msg.brief) Copy(msg.text)
        }
    }
}

private fun Modifier.dashed(color: Color) = drawBehind {
    val w = 1.dp.toPx()
    val r = CornerRadius(16.dp.toPx())
    val path = Path().apply { addRoundRect(RoundRect(Rect(w / 2, w / 2, size.width - w / 2, size.height - w / 2), r, r, CornerRadius(4.dp.toPx()), r)) }
    drawPath(path, color, style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
}

/** A small button of words under a message. */
@Composable
private fun Tool(text: String, enabled: Boolean = true, onClick: () -> Unit) = Box(
    Modifier.alpha(if (enabled) 1f else 0.5f).clip(RoundedCornerShape(8.dp)).clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 44.dp).padding(horizontal = 4.dp),
    Alignment.Center,
) { Text(text, color = Look.current.colors.strong, fontSize = 13.sp, fontWeight = FontWeight.Medium) }

/** A picture and not a word: with a word the buttons would not fit in one line. */
@Composable
private fun Copy(text: String, modifier: Modifier = Modifier) {
    val copy = rememberCopy()
    var done by remember { mutableStateOf(false) }
    LaunchedEffect(done) {
        if (done) delay(1500)
        done = false
    }
    val says = stringResource(if (done) Res.string.chat_copied else Res.string.chat_copy)
    Box(
        modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { copy(text); done = true }
            .semantics { contentDescription = says; liveRegion = LiveRegionMode.Polite },
        Alignment.Center,
    ) { Icon(if (done) Icons.Check else Icons.Copy, null, Modifier.size(16.dp), tint = if (done) Look.current.colors.main else Look.current.colors.soft) }
}

/** The field, its images and what goes on with them. What is written stays until the computer took it. */
@Composable
private fun Writing(view: ProjectView, talks: List<Talk>, state: UiState, model: Phone, drafts: Drafts) {
    val c = Look.current.colors
    val d = drafts.of(view.id)
    val live = view.manager?.live
    val sending = state.writing[view.id]
    val reaches = state.reaches(view.id)
    // It may have been answered, or taken back on the desktop, while it was being changed here.
    val changed = d.editing?.let { id -> talks.find { t -> t.messages.any { it.id == id } }?.takeIf { it.canEdit(live) } }
    val looksFor = live?.takeIf { view.manager?.running == true && !it.acting }?.let { epochMs(it.startedAt) }?.let { LocalNow.current - it }
    val finger = drafts.finger(view.id)
    // Chosen, and there is no key for it: nothing goes with the other one instead.
    val ready = reaches && sending == null && !d.empty && d.preparing.isEmpty() && (!finger || state.strong?.on == true)
    // Where it does not fit, its end stays in view: the field and the button.
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState(), reverseScrolling = true).padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
        if ((d.editing != null || d.anew) && sending == null) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Small(stringResource(if (d.anew) Res.string.chat_editing_anew else if (changed == null) Res.string.chat_editing_new else if (changed.queued) Res.string.chat_editing_waits else Res.string.chat_editing_reading), Modifier.weight(1f), color = c.warn)
            Tool(stringResource(Res.string.cancel)) { drafts.drop(view.id) }
        } else if (looksFor != null && looksFor >= LONG_LOOK_MS && ready) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Small(stringResource(Res.string.chat_long_look, (looksFor / 60_000).toInt()), Modifier.weight(1f))
            Tool(stringResource(Res.string.chat_answer_first)) { drafts.send(model, view.id, null, answerFirst = true) }
        }
        val says = when {
            !reaches && sending == null -> stringResource(Res.string.chat_not_now)
            sending != null && sending.confirming -> stringResource(Res.string.chat_confirming)
            sending != null && sending.asked -> stringResource(Res.string.chat_asked)
            sending != null && sending.images > 0 -> stringResource(Res.string.chat_uploading, (sending.sent + 1).coerceAtMost(sending.images), sending.images)
            sending != null -> stringResource(Res.string.chat_sending)
            d.preparing.isNotEmpty() -> stringResource(Res.string.chat_preparing)
            d.problem == Draft.Problem.TooMany -> stringResource(Res.string.say_too_many_images)
            d.problem == Draft.Problem.Unreadable -> stringResource(Res.string.say_not_an_image)
            else -> null
        }
        says?.let { Small(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = if (!reaches || d.problem != null) c.warn else c.soft) }
        if (d.images.isNotEmpty()) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
            for (shot in d.images) key(shot.key) {
                Box {
                    ChatImage(model, view.id, shot.attached, reaches, 104.dp, 72.dp)
                    if (sending == null) RemoveImage(Modifier.align(Alignment.TopEnd)) { drafts.remove(view.id, shot) }
                }
            }
        }
        state.strong?.let { WithFinger(it, finger, sending == null) { on -> drafts.finger(view.id, on) } }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            AttachButton(view, d.room, sending == null, drafts)
            val label = stringResource(Res.string.chat_write)
            Field(d.text, { t -> drafts.change(view.id) { it.copy(text = t.take(MAX_ANSWER_CHARS)) } }, label, Modifier.weight(1f), placeholder = label, enabled = sending == null, lines = 5, labelShown = false)
            SendButton(ready, stringResource(if (changed != null) Res.string.chat_save else Res.string.chat_send)) { drafts.send(model, view.id, d.editing.takeIf { changed != null }) }
        }
    }
}

/** Signed with the key that asks for the person, a message counts like one written at the computer. Without that key: how to get it. */
@Composable
private fun WithFinger(key: StrongView, on: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    Row(
        Modifier.alpha(if (enabled) 1f else 0.5f).clip(shape).background(if (on) c.panel else Color.Transparent).border(1.dp, if (on) c.main else c.line, shape)
            .toggleable(on, enabled, Role.Switch, onValueChange = change).heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        Icon(if (on) Icons.Check else Icons.Finger, null, Modifier.size(18.dp), tint = if (on) c.main else c.soft)
        Text(stringResource(Res.string.chat_finger), color = c.strong, fontSize = 14.sp)
    }
    if (on) Small(
        stringResource(
            when {
                key.on -> Res.string.chat_finger_on
                key.stage == StrongView.Stage.Waiting -> Res.string.chat_finger_waiting
                key.able == Biometry.None -> Res.string.chat_finger_none
                else -> Res.string.chat_finger_make
            },
        ),
        Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = if (key.on) c.soft else c.warn,
    )
}

@Composable
private fun RemoveImage(modifier: Modifier, onClick: () -> Unit) {
    val c = Look.current.colors
    val says = stringResource(Res.string.chat_image_remove)
    // Larger to the finger than to the eye.
    Box(modifier.size(44.dp).clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = says }.padding(6.dp), Alignment.TopEnd) {
        Box(Modifier.size(24.dp).clip(CircleShape).background(c.bg).border(1.dp, c.line, CircleShape), Alignment.Center) { Icon(Icons.Close, null, Modifier.size(14.dp), tint = c.strong) }
    }
}

@Composable
private fun AttachButton(view: ProjectView, room: Int, enabled: Boolean, drafts: Drafts) {
    // The project it was opened for, also when the app was ended behind the camera and starts with another one.
    var target by rememberSaveable { mutableStateOf(view.id) }
    val photos = rememberPhotos { drafts.attach(target, it) } ?: return
    var asking by rememberSaveable { mutableStateOf(false) }
    val c = Look.current.colors
    val on = enabled && room > 0
    val says = stringResource(Res.string.chat_attach)
    fun open(from: () -> Unit) {
        asking = false
        target = view.id
        from()
    }
    Box(
        Modifier.size(48.dp).alpha(if (on) 1f else 0.5f).clip(RoundedCornerShape(Look.current.buttonRadius)).background(c.panel)
            .clickable(on, role = Role.Button) { if (photos.camera == null) open { photos.pick(room) } else asking = true },
        Alignment.Center,
    ) { Icon(Icons.Image, says, Modifier.size(22.dp), tint = c.strong) }
    if (asking) Sheet({ asking = false }) {
        Title(says, 19.sp)
        LineButton(stringResource(Res.string.chat_pick), Modifier.fillMaxWidth()) { open { photos.pick(room) } }
        photos.camera?.let { take -> LineButton(stringResource(Res.string.chat_camera), Modifier.fillMaxWidth()) { open(take) } }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { asking = false }
    }
}
