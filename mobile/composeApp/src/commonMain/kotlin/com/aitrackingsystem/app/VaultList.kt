package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultHub
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.search
import kotlinx.coroutines.delay

/** When the person comes to this page, and when the app is in front again with it. Not after a dialog of the system, such as the one that asks for the finger. */
@Composable
internal fun Arriving(work: () -> Unit) {
    var here by remember { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { here = false }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (!here) work()
        here = true
    }
}

/** What was copied from the list: its item's title, for as long as it is in the clipboard. */
internal class CopiedOf {
    var title by mutableStateOf<String?>(null)
    var until by mutableStateOf(0L)
}

// --- the list ----------------------------------------------------------------------------------

/** Locking it is one touch away, as on all pages of the open vault. */
@Composable
internal fun Vaulted.Head() {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Title(stringResource(Res.string.vault), 28.sp, Modifier.weight(1f))
        IconButton(Icons.Lock, stringResource(Res.string.vault_lock)) { model.lock() }
        IconButton(Icons.Plus, stringResource(Res.string.vault_add), enabled = v.writes) { pages.item = null; pages.form = pages.form?.takeIf { it.entry == null } ?: VaultForm(null); pages.page = VaultPages.Page.Form }
        More()
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Dot(Look.current.colors.warn)
        Small(stringResource(Res.string.vault_trial_short), color = Look.current.colors.strong)
    }
}

/** What is not done every day. */
@Composable
private fun Vaulted.More() {
    var open by remember { mutableStateOf(false) }
    IconButton(Icons.More, stringResource(Res.string.vault_more)) { open = true }
    if (open) Sheet({ open = false }) {
        fun pick(page: VaultPages.Page) {
            open = false
            touched()
            model.dismissProblem()
            pages.page = page
        }
        Title(stringResource(Res.string.vault), 19.sp, align = TextAlign.Center)
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            LineButton(stringResource(Res.string.fill), Modifier.fillMaxWidth()) { pick(VaultPages.Page.Fills) }
            LineButton(stringResource(Res.string.vault_take), Modifier.fillMaxWidth(), v.writes) { pick(VaultPages.Page.Take) }
            LineButton(stringResource(Res.string.vault_chats), Modifier.fillMaxWidth()) { pick(VaultPages.Page.Chats) }
            LineButton(stringResource(Res.string.vault_about), Modifier.fillMaxWidth()) { pick(VaultPages.Page.About) }
            PlainButton(stringResource(Res.string.cancel), Modifier.fillMaxWidth()) { open = false }
        }
    }
}

@Composable
internal fun Vaulted.All() {
    val searching = pages.typed.isNotBlank()
    // Whoever searches sees what is found; that something waits still stands above it (Body).
    if (!searching) {
        Asks()
        Marks()
        if (v.hub != VaultHub.Same || v.waiting > 0 && !v.again) Small(hubWords(v), color = if (v.hub == VaultHub.Same || v.hub == VaultHub.Unreached) Look.current.colors.soft else Look.current.colors.warn)
        if (v.recent.isNotEmpty()) {
            Small(stringResource(Res.string.vault_recent), Modifier.semantics { heading() })
            Entries(v.recent)
            Small(stringResource(Res.string.vault_all, v.items.size), Modifier.semantics { heading() })
        }
    }
    val found = v.items.search(pages.typed)
    if (found.isEmpty()) Small(stringResource(if (v.items.isEmpty()) Res.string.vault_empty else Res.string.vault_not_found)) else Entries(found)
    if (v.toChange.isNotEmpty() && !searching) ToChange()
}

/** In reach of the thumb, and what was copied beside it: there it is seen wherever the list stands. */
@Composable
internal fun Vaulted.Foot() {
    LaunchedEffect(done.until) {
        delay(done.until - nowMillis())
        done.title = null
    }
    val said = if (v.busy) stringResource(Res.string.vault_working) else done.title?.let { stringResource(Res.string.vault_copied_of, it) }
    if (said != null) Small(said, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = Look.current.colors.strong)
    Field(pages.typed, { pages.typed = it; touched() }, stringResource(Res.string.vault_search), Modifier.fillMaxWidth(), placeholder = stringResource(Res.string.vault_search), labelShown = false, keys = PRIVATE, start = Icons.Find)
}

internal fun Vaulted.open(e: VaultEntry) {
    model.dismissProblem()
    pages.item = e.item
    pages.page = VaultPages.Page.Item
}

@Composable
private fun Vaulted.Entries(all: List<VaultEntry>) = Panel(padding = PaddingValues(0.dp), gap = 0) {
    all.forEachIndexed { i, e ->
        if (i > 0) HorizontalDivider(color = Look.current.colors.line)
        Entry(e)
    }
}

/** What of an item is copied from the list. Of one in conflict nothing: which of the two it is, is seen on its page. A note is read there, too. */
internal fun VaultEntry.copies(): SecretKind? = if (conflict) null else listOf(SecretKind.Password, SecretKind.Code, SecretKind.Api).find { it in sides.single().parts }

@Composable
private fun Vaulted.Entry(e: VaultEntry) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f).clickable(role = Role.Button) { open(e) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
        Text(e.text.title, color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
        if (e.text.account.isNotEmpty()) Small(e.text.account)
        if (e.conflict) Small(stringResource(Res.string.vault_conflict), color = Look.current.colors.warn)
        if (!e.conflict && e.sides.any { it.open }) Small(stringResource(Res.string.vault_open_items))
        if (e.waits) Small(stringResource(Res.string.vault_waits))
        if (e.trial) Small(stringResource(Res.string.vault_trial_item))
    }
    val kind = e.copies()
    if (kind == null) Icon(Icons.Right, null, Modifier.padding(horizontal = 16.dp).size(16.dp), tint = Look.current.colors.soft)
    else IconButton(Icons.Copy, stringResource(copyName(kind), e.text.title), Modifier.padding(end = 2.dp), enabled = !v.busy) { start { copyOf(e, kind) } }
}

private fun copyName(kind: SecretKind) = when (kind) {
    SecretKind.Code -> Res.string.vault_copy_code
    SecretKind.Api -> Res.string.vault_copy_api
    else -> Res.string.vault_copy_password
}

/** After the finger, and without showing it. Locked meanwhile, nothing is copied. */
private suspend fun Vaulted.copyOf(e: VaultEntry, kind: SecretKind) {
    val text = model.copied(e.item, e.sides.single().ver, kind) ?: return
    if (!model.view.value.open) return
    copy(text)
    done.title = e.text.title
    done.until = nowMillis() + CLIP_MS
}

@Composable
internal fun Vaulted.ToChange() = Panel(edge = Look.current.colors.warn) {
    Text(stringResource(Res.string.vault_change_these), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
    Small(stringResource(Res.string.vault_change_these_text))
    for (e in v.toChange) Text(e.text.title, Modifier.fillMaxWidth().clickable(role = Role.Button) { open(e) }.heightIn(min = 40.dp).padding(vertical = 8.dp), color = Look.current.colors.strong)
    Do(Res.string.vault_not_lost) { model.notLost() }
}
