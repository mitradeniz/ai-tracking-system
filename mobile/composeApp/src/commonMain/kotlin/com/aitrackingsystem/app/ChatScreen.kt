package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.MAX_ANSWER_CHARS
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.Talk
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.stopKey
import com.aitrackingsystem.shared.talksOf
import org.jetbrains.compose.resources.pluralStringResource

/** A look that has gone on for this long is worth stopping for an answer, as on the desktop. */
private const val LONG_LOOK_MS = 2 * 60_000L

/** The conversation with a project's manager: what the eye's chat does on the desktop, by the same rules (Talk). "seek": to one of what waits for the person. */
@Composable
fun ChatScreen(view: ProjectView?, state: UiState, model: Phone, drafts: Drafts, seek: (ask: String) -> Unit = {}) = BoxWithConstraints(Modifier.fillMaxSize()) {
    // On a phone that lies on its side, or in very large type, the keyboard leaves room for the field and nothing else.
    Conversation(view, state, model, drafts, seek, low = maxHeight < 220.dp * LocalDensity.current.fontScale.coerceAtLeast(1f))
}

/** "low": without the choice of a project; whom the message goes to stands above the field then. */
@Composable
private fun Conversation(view: ProjectView?, state: UiState, model: Phone, drafts: Drafts, seek: (String) -> Unit, low: Boolean) {
    val m = view?.manager
    val talks = remember(m) { talksOf(m ?: ManagerDoc()).asReversed() }
    val list = rememberLazyListState()
    // What was just sent, and its answer, come into view.
    val newest = talks.firstOrNull()?.let { "${it.key}/${it.run?.state}" }
    LaunchedEffect(view?.id, newest) { list.animateScrollToItem(0) }
    Column(Modifier.fillMaxSize()) {
        if (!low) Head(view, state, model, drafts)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp), list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(14.dp, Alignment.Bottom)) {
            item { Box(Modifier.size(1.dp)) }
            if (view != null) {
                // How it stands now, so below all that was said.
                val asks = state.asks().filter { it.view.id == view.id }
                if (asks.isNotEmpty()) item("what waits") { Waits(asks) { seek(asks.first().id) } }
                itemsIndexed(talks, key = { _, t -> t.key }) { i, t -> Said(t, talks.getOrNull(i + 1), view, state, model, drafts) }
            }
            if (talks.isEmpty()) item { Small(stringResource(Res.string.chat_empty)) }
            item { Box(Modifier.size(1.dp)) }
        }
        HorizontalDivider(color = Look.current.colors.line)
        if (view != null) Writing(view, talks, state, model, drafts, low)
    }
}

/** Whose manager this is, with the others a touch away; below, what it does now, and the button that ends its look. */
@Composable
private fun Head(view: ProjectView?, state: UiState, model: Phone, drafts: Drafts) = Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 6.dp), Arrangement.spacedBy(4.dp)) {
    if (view != null && state.projects.size > 1) Strip(view.id) {
        val asks = state.asks()
        // What is half written stays with its project when another one is chosen, and is found again by this.
        for (p in state.projects) Pill(p.shownName(), asks.filter { it.view.id == p.id }.count().takeIf { it > 0 }, p.id == view.id, half = drafts.of(p.id).begun) { model.select(p.id) }
    } else view?.let { Title(it.shownName(), 21.sp) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Small(listOfNotNull(stringResource(Res.string.nav_manager), view?.managerWords(state)).joinToString(" · "), Modifier.weight(1f).semantics { heading(); liveRegion = LiveRegionMode.Polite })
        // While it carries out what it decided it cannot be stopped; that ends in a moment.
        val m = view?.manager
        if (m?.running == true && m.live?.acting != true && state.reaches(view.id)) StopButton(stopKey(view.id) !in state.busy) { drafts.stop(model, view.id) }
    }
}

/** What of this project waits for the person, and the way to the first of it. */
@Composable
private fun Waits(asks: List<Ask>, go: () -> Unit) = Panel(edge = Look.current.colors.warn, padding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
    val n = asks.count()
    val beside = LocalDensity.current.fontScale <= 1.6f
    val words = @Composable { m: Modifier ->
        Column(m, Arrangement.spacedBy(2.dp)) {
            Text(pluralStringResource(Res.plurals.eye_you, n, n), color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
            Small(asks.map { it.line() }.distinct().joinToString(" · "), lines = 2)
        }
    }
    val answer = stringResource(if (asks.first() is Ask.Question) Res.string.task_answer else Res.string.waits_look)
    if (beside) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        words(Modifier.weight(1f))
        SmallPill(answer, onClick = go)
    } else Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
        words(Modifier.fillMaxWidth())
        SmallPill(answer, Modifier.fillMaxWidth(), go)
    }
}

/** As in the bar, its word grows only a little with the phone's type: what the manager does now needs the room. */
@Composable
private fun StopButton(enabled: Boolean, onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
        Box(Modifier.alpha(if (enabled) 1f else 0.5f).clip(shape).clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 48.dp), Alignment.Center) {
            Row(Modifier.border(1.dp, c.line, shape).heightIn(min = 40.dp).padding(horizontal = 14.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Box(Modifier.size(9.dp).background(c.main, RoundedCornerShape(2.dp)))
                Text(stringResource(Res.string.chat_stop), color = c.strong, fontSize = 13.sp, maxLines = 1)
            }
        }
    }
}

/** The field, its images and what goes on with them. What is written stays until the computer took it. */
@Composable
private fun Writing(view: ProjectView, talks: List<Talk>, state: UiState, model: Phone, drafts: Drafts, low: Boolean) {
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
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState(), reverseScrolling = true).padding(horizontal = 20.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp)) {
        if ((d.editing != null || d.anew) && sending == null) Beside { m ->
            Small(stringResource(if (d.anew) Res.string.chat_editing_anew else if (changed == null) Res.string.chat_editing_new else if (changed.queued) Res.string.chat_editing_waits else Res.string.chat_editing_reading), m, color = c.warn)
            Tool(stringResource(Res.string.cancel)) { drafts.drop(view.id) }
        } else if (looksFor != null && looksFor >= LONG_LOOK_MS && ready) Beside { m ->
            Small(stringResource(Res.string.chat_long_look, (looksFor / 60_000).toInt()), m)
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
        if (finger) state.strong?.let { WhatItNeeds(it) }
        // Elsewhere the chosen project stands at the top.
        if (low && state.projects.size > 1) Small(stringResource(Res.string.chat_to, view.shownName()), color = c.text)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            AttachButton(view, d.room, sending == null, drafts)
            val label = stringResource(Res.string.chat_write_to, view.shownName())
            // A field of its own for each project: a word the keyboard has not finished would else go on in the next one's.
            key(view.id) {
                Field(d.text, { t -> drafts.change(view.id) { it.copy(text = t.take(MAX_ANSWER_CHARS)) } }, label, Modifier.weight(1f), placeholder = label, enabled = sending == null, lines = 5, hintLines = 1, labelShown = false) {
                    if (state.strong != null) Finger(finger, sending == null) { on -> drafts.finger(view.id, on) }
                }
            }
            SendButton(ready, stringResource(if (changed != null) Res.string.chat_save else Res.string.chat_send)) { drafts.send(model, view.id, d.editing.takeIf { changed != null }) }
        }
    }
}

/** Words and the button that goes with them; in large type it stands below them. */
@Composable
private fun Beside(content: @Composable (words: Modifier) -> Unit) =
    if (wide) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { content(Modifier.weight(1f)) }
    else Column(Modifier.fillMaxWidth()) { content(Modifier.fillMaxWidth()) }

/** In the field: whether what goes is signed with the key that asks for the person, and so counts like something written at the computer. */
@Composable
private fun Finger(on: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    val c = Look.current.colors
    val says = stringResource(Res.string.chat_finger)
    // Larger to the finger than to the eye.
    Box(Modifier.size(48.dp).clip(CircleShape).toggleable(on, enabled, Role.Switch, onValueChange = change).semantics { contentDescription = says }, Alignment.Center) {
        Box(Modifier.size(34.dp).clip(CircleShape).background(if (on) c.main else Color.Transparent), Alignment.Center) { Icon(Icons.Finger, null, Modifier.size(20.dp), tint = if (on) c.ink else c.soft) }
    }
}

/** What the fingerprint means for the message. Without its key: how to get it. */
@Composable
private fun WhatItNeeds(key: StrongView) {
    val c = Look.current.colors
    Small(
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
        Modifier.size(48.dp).alpha(if (on) 1f else 0.5f).clip(RoundedCornerShape(Look.current.buttonRadius)).background(c.panel).border(1.dp, c.line, RoundedCornerShape(Look.current.buttonRadius))
            .clickable(on, role = Role.Button) { if (photos.camera == null) open { photos.pick(room) } else asking = true },
        Alignment.Center,
    ) { Icon(Icons.Plus, says, Modifier.size(20.dp), tint = c.strong) }
    if (asking) Sheet({ asking = false }) {
        Title(says, 19.sp)
        LineButton(stringResource(Res.string.chat_pick), Modifier.fillMaxWidth()) { open { photos.pick(room) } }
        photos.camera?.let { take -> LineButton(stringResource(Res.string.chat_camera), Modifier.fillMaxWidth()) { open(take) } }
        PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { asking = false }
    }
}
