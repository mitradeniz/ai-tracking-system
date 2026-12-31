package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.BrowserAsk
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.isFor
import com.aitrackingsystem.shared.near
import org.jetbrains.compose.resources.StringResource

/*
 * What the person's own browser on the Mac asks for: what goes into one form, and keeping a new password. Address and code stand first, the
 * same as in the browser. Only items for that address are offered, or for another one of the same site, which then stands with them; there is no
 * way here to any other.
 */

@Composable
private fun Head(title: StringResource, q: BrowserAsk) {
    val c = Look.current.colors
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        Text(stringResource(title), Modifier.weight(1f).semantics { heading() }, color = c.strong, fontWeight = FontWeight.Bold)
        Small(age(q.at))
    }
    Exact(Res.string.vault_ask_where, q.host, size = 18)
    Exact(Res.string.vault_browser_code, q.code, size = 24)
    Small(stringResource(Res.string.vault_browser_same))
}

/** One of several, or the only one there is. "near": it is for this other address of the same site. */
@Composable
private fun Vaulted.Pick(picked: Boolean, name: String, note: String, near: String? = null, pick: () -> Unit) = Row(Modifier.fillMaxWidth().selectable(picked, role = Role.RadioButton) { pick(); touched() }.heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    RadioButton(picked, null)
    Column(Modifier.weight(1f)) {
        Text(name, color = Look.current.colors.strong)
        if (note.isNotEmpty()) Small(note)
        near?.let { Small(stringResource(Res.string.fill_near, it)) }
    }
}

/** The yes, if there is one to give, and the no, which needs no finger and no open vault. */
@Composable
private fun Vaulted.Answer(q: BrowserAsk, yes: StringResource?, ready: Boolean = true, asks: StringResource? = null, work: suspend () -> Unit = {}) {
    HorizontalDivider(color = Look.current.colors.line)
    val no = @Composable { m: Modifier -> LineButton(stringResource(Res.string.request_reject), m, !v.busy, edge = Look.current.colors.main) { start { model.deny(q.req) } } }
    if (yes == null) no(Modifier.fillMaxWidth()) else Pairs(2) { i, m -> if (i == 1) no(m) else MainButton(stringResource(yes), m, ready && !v.busy) { start(work) } }
    Small(listOfNotNull(asks?.let { stringResource(it) }, stringResource(Res.string.vault_ask_until, clockText(q.until))).joinToString(" "))
}

@Composable
internal fun Vaulted.FormCard(q: BrowserAsk, calm: Boolean) = Panel(edge = Look.current.colors.warn) {
    Head(Res.string.vault_form, q)
    if (!v.open) {
        Small(stringResource(Res.string.vault_form_locked))
        return@Panel Answer(q, Res.string.vault_unlock) { model.unlock() }
    }
    val items = v.items.isFor(q.place, password = true)
    if (items.isEmpty()) {
        Text(stringResource(Res.string.fill_nothing), color = Look.current.colors.warn)
        Small(stringResource(Res.string.fill_nothing_site))
        return@Panel Answer(q, null)
    }
    // Of several the person picks one: none is chosen before, nor when it changes or the others go meanwhile.
    var picked by remember { mutableStateOf<String?>(null) }
    var several by remember { mutableStateOf(false) }
    if (items.size > 1) several = true
    val e = items.find { it.sides.single().ver == picked } ?: items.singleOrNull()?.takeIf { !several }
    var code by remember(e?.sides) { mutableStateOf(false) }
    Column(Modifier.selectableGroup()) {
        Small(stringResource(Res.string.vault_form_item))
        for (i in items) Pick(i == e, i.text.title, i.text.account, i.text.near(q.place)) { picked = i.sides.single().ver }
    }
    if (e?.text?.near(q.place) != null) Text(stringResource(Res.string.fill_near_text), color = Look.current.colors.warn)
    val hasCode = e != null && SecretKind.Code in e.sides.single().parts
    if (hasCode) Check(stringResource(Res.string.vault_form_code), code) { code = it; touched() }
    Answer(q, Res.string.vault_form_yes, calm && e != null && v.writes, if (hasCode && code) Res.string.vault_form_finger_code else Res.string.vault_form_finger) { e?.let { model.fillForm(q.req, it.item, it.sides.single().ver, hasCode && code) } }
}

@Composable
internal fun Vaulted.OfferCard(q: BrowserAsk, calm: Boolean) = Panel(edge = Look.current.colors.warn) {
    Head(Res.string.vault_offer, q)
    if (!v.open) {
        Small(stringResource(Res.string.vault_offer_locked))
        return@Panel Answer(q, Res.string.vault_unlock) { model.unlock() }
    }
    val o = v.offered?.takeIf { it.req == q.req } ?: return@Panel Answer(q, Res.string.vault_offer_look, calm && v.writes, Res.string.vault_offer_finger) { model.openOffer(q.req) }
    Fact(Res.string.vault_ask_account, o.account.ifEmpty { stringResource(Res.string.vault_offer_no_account) })
    val items = v.items.isFor(q.place, password = true)
    // Whether it is a new sign-in or another password for one that is there, only the person knows.
    var asNew by remember { mutableStateOf(items.isEmpty()) }
    var over by remember { mutableStateOf<String?>(null) }
    var title by remember { mutableStateOf(q.host) }
    val e: VaultEntry? = items.find { it.sides.single().ver == over }
    if (items.isNotEmpty() || !asNew) Column(Modifier.selectableGroup()) {
        Small(stringResource(Res.string.vault_offer_where))
        for (i in items) Pick(i == e, i.text.title, i.text.account, i.text.near(q.place)) { over = i.sides.single().ver; asNew = false }
        Pick(asNew, stringResource(Res.string.vault_offer_new), "") { over = null; asNew = true }
    }
    if (asNew) Field(title, { title = it; touched() }, stringResource(Res.string.vault_title), Modifier.fillMaxWidth())
    if (e != null) {
        if (e.text.near(q.place) != null) Text(stringResource(Res.string.fill_near_text), color = Look.current.colors.warn)
        Small(stringResource(Res.string.vault_offer_old))
        if (o.account.isNotEmpty() && o.account != e.text.account) Text(stringResource(Res.string.vault_offer_account), color = Look.current.colors.warn)
    }
    Answer(q, Res.string.vault_offer_keep, calm && v.writes && (e != null || asNew && title.isNotBlank()), if (e == null) Res.string.vault_offer_keep_finger else Res.string.vault_offer_over_finger) { model.keepOffer(q.req, title, e?.let { it.item to it.sides.single().ver }) }
}
