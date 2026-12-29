package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AskScope
import com.aitrackingsystem.shared.AskState
import com.aitrackingsystem.shared.BrowserAsk
import com.aitrackingsystem.shared.ChatRules
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.VaultAsk
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultSaid
import com.aitrackingsystem.shared.VaultSide
import com.aitrackingsystem.shared.exactText
import com.aitrackingsystem.shared.parseDeviceCode
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.StringResource

/*
 * What the vault has to do with chats and with the service on the Mac: the chats' requests, which the person approves here and nowhere else; the service on the Mac that
 * makes them; and for which requests of an item they may ask.
 */

@Composable
internal fun Vaulted.Asks() {
    val calm = calm(v.wanted.keys, v.said, v.problem, v.open, v.offered, v.items)
    // The person sits in front of the browser, and a form waits two minutes only.
    for (q in v.browser) key(q.req) { if (q is BrowserAsk.Form) FormCard(q, calm) else OfferCard(q, calm) }
    for (a in v.asks) key(a.question.req) { AskCard(a, calm) }
}

/** Whether none of this changed for a moment. Until then no yes is taken: a request that comes just now may have slid under the finger. */
@Composable
private fun calm(vararg what: Any?): Boolean {
    var calm by remember(*what) { mutableStateOf(false) }
    LaunchedEffect(*what) {
        delay(CALM_MS)
        calm = true
    }
    return calm
}
private const val CALM_MS = 1_000L

/** What the site is usually asked to do; the word of the request stands beside it. */
private fun actionWord(method: String) = when (method) {
    "GET", "HEAD" -> Res.string.vault_ask_get
    "POST" -> Res.string.vault_ask_post
    "DELETE" -> Res.string.vault_ask_delete
    else -> Res.string.vault_ask_put
}

@Composable
private fun timeText(seconds: Long) = if (seconds % 60 == 0L) stringResource(Res.string.vault_minutes, (seconds / 60).toInt()) else stringResource(Res.string.vault_secs, seconds.toInt())

@Composable
private fun scopeText(count: Long, s: AskScope) = if (count == 1L) stringResource(Res.string.vault_ask_once, timeText(s.seconds)) else stringResource(Res.string.vault_ask_times, count.toInt(), timeText(s.seconds))

/** A part of what is approved, letter for letter. */
@Composable
internal fun Exact(name: StringResource, value: String, note: String? = null, size: Int = 15) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Small(stringResource(name))
    Text(value, color = Look.current.colors.strong, fontSize = size.sp, fontFamily = monoFont(), style = LocalTextStyle.current.copy(fontFeatureSettings = PLAIN))
    note?.let { Text(it, color = Look.current.colors.strong) }
}

/**
 * First where the request goes and what it does there, of which this phone is sure; what the chat says of itself comes after that, under
 * its own heading. The account is only known while the vault is open, and only then it can be approved.
 */
@Composable
private fun Vaulted.AskCard(a: VaultAsk, calm: Boolean) = Panel(edge = Look.current.colors.warn) {
    val c = Look.current.colors
    val q = a.question
    var count by remember { mutableStateOf(1L) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        Text(stringResource(Res.string.vault_ask), Modifier.weight(1f).semantics { heading() }, color = c.strong, fontWeight = FontWeight.Bold)
        Small(age(q.at))
    }
    Exact(Res.string.vault_ask_where, q.target.host, size = 18)
    Exact(Res.string.vault_ask_what, "${q.target.method} ${q.target.path}", stringResource(actionWord(q.target.method)))
    q.body?.let { b ->
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Small(stringResource(Res.string.vault_ask_body, b.type))
            Text(exactText(b.text), color = c.strong, fontSize = 13.sp, fontFamily = monoFont(), style = LocalTextStyle.current.copy(fontFeatureSettings = PLAIN))
        }
    }
    val title = a.title
    if (title != null) Fact(Res.string.vault_ask_account, listOf(title, a.account.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · "))
    else if (a.state == AskState.Locked) Fact(Res.string.vault_ask_account, stringResource(Res.string.vault_ask_account_locked))
    val fits = a.state == AskState.Fits
    Column(Modifier.selectableGroup()) {
        Small(stringResource(Res.string.vault_ask_scope))
        // More than once is the person's choice, and is never chosen before.
        if (fits && q.scope.count > 1 && !a.single) for (n in listOf(1L, q.scope.count)) Row(Modifier.fillMaxWidth().selectable(count == n, role = Role.RadioButton) { count = n; touched() }.heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            RadioButton(count == n, null)
            Text(scopeText(n, q.scope), Modifier.weight(1f), color = c.strong)
        } else Text(scopeText(q.scope.count, q.scope), color = c.strong)
    }
    HorizontalDivider(color = c.line)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Small(stringResource(Res.string.vault_ask_by), Modifier.semantics { heading() })
        Text(stringResource(Res.string.vault_ask_by_line, q.chat.ifEmpty { "?" }, q.project.ifEmpty { "?" }, q.task.ifEmpty { "?" }))
        Small(stringResource(Res.string.vault_ask_by_text))
    }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Small(stringResource(Res.string.vault_ask_why), Modifier.semantics { heading() })
        Text(if (q.why.isEmpty()) stringResource(Res.string.vault_ask_no_why) else "“${q.why}”")
    }
    HorizontalDivider(color = c.line)
    when (a.state) {
        AskState.Closed -> Res.string.vault_ask_closed
        AskState.Changed -> Res.string.vault_ask_changed
        AskState.Outside -> Res.string.vault_ask_outside
        else -> null
    }?.let { Text(stringResource(it), color = c.warn) }
    val decline = @Composable { m: Modifier -> LineButton(stringResource(Res.string.request_reject), m, !v.busy, edge = c.main) { start { model.deny(q.req) } } }
    if (fits || a.state == AskState.Locked) Pairs(2) { i, m ->
        if (i == 1) decline(m)
        else if (fits) MainButton(stringResource(Res.string.choice_approve), m, calm && !v.busy && v.writes) { start { model.approve(q.req, count) } }
        else MainButton(stringResource(Res.string.vault_unlock), m, !v.busy) { start { model.unlock() } }
    } else decline(Modifier.fillMaxWidth())
    Small(listOfNotNull(if (fits) stringResource(Res.string.vault_ask_finger) else null, stringResource(Res.string.vault_ask_until, clockText(q.until))).joinToString(" "))
}

/** What came of the last answer to the service. */
@Composable
internal fun Said(s: VaultSaid) = Panel(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
    Text(
        when (s.what) {
            VaultSaid.What.Approved -> stringResource(Res.string.vault_said_approved, s.host.orEmpty())
            VaultSaid.What.Denied -> stringResource(Res.string.vault_said_denied, s.host.orEmpty())
            VaultSaid.What.Filled -> stringResource(Res.string.vault_said_filled, s.host.orEmpty())
            VaultSaid.What.Kept -> stringResource(Res.string.vault_said_kept, s.host.orEmpty())
            VaultSaid.What.Ended -> stringResource(Res.string.vault_said_ended, s.host.orEmpty())
            VaultSaid.What.Locked -> stringResource(Res.string.vault_said_locked)
            VaultSaid.What.Unlocked -> stringResource(Res.string.vault_said_unlocked)
        },
        color = Look.current.colors.strong,
    )
}

// --- the service on the Mac --------------------------------------------------------------------

private val CODE = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii)

@Composable
internal fun Vaulted.Chats() {
    Title(stringResource(Res.string.vault_chats), 24.sp)
    Text(stringResource(Res.string.vault_chats_text))
    val s = v.service
    Part(Res.string.vault_service) {
        if (s == null) {
            Text(stringResource(Res.string.vault_service_none))
            Field(pages.code, { pages.code = it; touched() }, stringResource(Res.string.vault_service_code), Modifier.fillMaxWidth(), mono = true, keys = CODE)
            Small(stringResource(Res.string.vault_service_learns))
            Do(Res.string.vault_service_let, parseDeviceCode(pages.code) != null && v.writes, main = true) { if (model.letServiceIn(pages.code)) pages.code = "" }
            return@Part
        }
        Small(stringResource(Res.string.vault_service_since, clockText(s.at)))
        Text(stringResource(Res.string.vault_service_type))
        Code(v.code)
        HorizontalDivider(color = Look.current.colors.line)
        Small(stringResource(Res.string.vault_service_lock_text))
        Pairs(2) { i, m ->
            if (i == 0) LineButton(stringResource(Res.string.vault_service_lock), m, !v.busy) { start { model.lockService() } } else LineButton(stringResource(Res.string.vault_service_unlock), m, !v.busy) { start { model.unlockService() } }
        }
        Sure(stringResource(Res.string.vault_service_out), { stringResource(Res.string.vault_service_out_text) }, stringResource(Res.string.vault_take_out_yes), !v.busy && v.writes) { model.takeServiceOut() }
    }
    if (s != null) Part(Res.string.vault_open_items) {
        val open = v.items.filter { e -> !e.conflict && e.sides.any { it.open } }
        if (open.isEmpty()) Small(stringResource(Res.string.vault_open_none))
        for (e in open) Text(e.text.title, Modifier.fillMaxWidth().clickable(role = Role.Button) { open(e) }.heightIn(min = 48.dp).padding(vertical = 12.dp), color = Look.current.colors.strong)
    }
}

// --- one item and chats ------------------------------------------------------------------------

/** On the item's page: only an API key can be used by a chat, and only the person's own hand opens it to them. */
@Composable
internal fun Vaulted.ToChats(e: VaultEntry, s: VaultSide) {
    if (SecretKind.Api !in s.parts || e.trial) return
    if (v.service == null) return Small(stringResource(Res.string.vault_to_chats_service))
    val was = s.text.chats?.takeIf { s.open }
    fun go(close: Boolean) {
        model.dismissProblem()
        model.hideShown()
        pages.rules = RulesForm(e.item, s.ver, s.text.title, was, s.text.sites, close)
        pages.page = VaultPages.Page.Rules
    }
    LineButton(stringResource(if (was == null) Res.string.vault_to_chats else Res.string.vault_to_chats_change), Modifier.fillMaxWidth(), v.writes && !v.busy) { go(false) }
    if (was != null) LineButton(stringResource(Res.string.vault_to_chats_close), Modifier.fillMaxWidth(), v.writes && !v.busy) { go(true) }
}

@Composable
internal fun Vaulted.Rules(f: RulesForm) {
    fun typed(work: () -> Unit) { work(); touched() }
    Title(f.title, 24.sp)
    val will = f.will
    if (!f.close) {
        Small(stringResource(Res.string.vault_rules_text))
        val wrong = f.wrong
        val bad = @Composable { here: Boolean, text: StringResource -> if (here) Small(stringResource(text), color = Look.current.colors.bad) }
        Field(f.hosts, { typed { f.hosts = it } }, stringResource(Res.string.vault_rules_hosts), Modifier.fillMaxWidth(), "api.example.com", mono = true, lines = 2, keys = LINES)
        bad(f.hosts.isNotBlank() && wrong == ChatRules.Field.Hosts, Res.string.vault_rules_bad_hosts)
        Column {
            Small(stringResource(Res.string.vault_rules_methods), Modifier.semantics { heading() })
            for (m in ChatRules.Methods) Check("$m · ${stringResource(actionWord(m))}", m in f.methods) { on -> typed { f.methods = if (on) f.methods + m else f.methods - m } }
        }
        Field(f.paths, { typed { f.paths = it } }, stringResource(Res.string.vault_rules_paths), Modifier.fillMaxWidth(), "/v1/", mono = true, lines = 2, keys = LINES)
        bad(f.paths.isNotBlank() && wrong == ChatRules.Field.Paths, Res.string.vault_rules_bad_paths)
        Field(f.once, { typed { f.once = it } }, stringResource(Res.string.vault_rules_once), Modifier.fillMaxWidth(), "/v1/payments/", mono = true, lines = 2, keys = LINES)
        bad(wrong == ChatRules.Field.Once, Res.string.vault_rules_bad_paths)
        Check(stringResource(Res.string.vault_rules_bearer), f.bearer) { typed { f.bearer = it } }
        if (!f.bearer) {
            Field(f.header, { typed { f.header = it } }, stringResource(Res.string.vault_rules_header), Modifier.fillMaxWidth(), "X-Api-Key", mono = true, keys = CODE)
            Field(f.prefix, { typed { f.prefix = it } }, stringResource(Res.string.vault_rules_prefix), Modifier.fillMaxWidth(), mono = true, keys = CODE)
            bad(f.header.isNotBlank() && (wrong == ChatRules.Field.Header || wrong == ChatRules.Field.Prefix), Res.string.vault_rules_bad_header)
        }
    }
    Compare(f.was, will)
    Do(if (f.close) Res.string.vault_rules_close else if (f.was == null) Res.string.vault_rules_open else Res.string.vault_rules_change, f.ready && v.writes, main = true) {
        if (model.openToChats(f.item, f.ver, will)) {
            pages.rules = null
            pages.page = VaultPages.Page.Item
        }
    }
}

private val LINES = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii)

/** The old and the new value of each part beside each other, before the finger: what stays the same is there too, only not as strong. */
@Composable
private fun Compare(was: ChatRules?, will: ChatRules?) = Part(Res.string.vault_rules_compare) {
    val c = Look.current.colors
    val rows: List<Pair<StringResource, (ChatRules) -> String>> = listOf(
        Res.string.vault_rules_hosts to { it.hosts.joinToString("\n") },
        Res.string.vault_rules_methods to { it.methods.joinToString(", ") },
        Res.string.vault_rules_paths to { it.paths.joinToString("\n") },
        Res.string.vault_rules_one to { it.once.joinToString("\n") },
        Res.string.vault_rules_key to { "${it.header}: ${it.prefix}•••" },
    )
    val row = @Composable { name: StringResource, old: String, new: String ->
        HorizontalDivider(color = c.line)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Small(stringResource(name), Modifier.semantics { heading() })
            Pairs(2) { i, m ->
                val changed = old != new
                Column(m) {
                    Small(stringResource(if (i == 0) Res.string.vault_now else Res.string.vault_after))
                    Text((if (i == 0) old else new).ifEmpty { "–" }, color = if (changed) c.strong else c.soft, fontWeight = if (changed && i == 1) FontWeight.Bold else null)
                }
            }
        }
    }
    val (no, yes) = stringResource(Res.string.vault_rules_no) to stringResource(Res.string.vault_rules_yes)
    row(Res.string.vault_rules_chats, if (was == null) no else yes, if (will == null) no else yes)
    for ((name, of) in rows) row(name, was?.let(of).orEmpty(), will?.let(of).orEmpty())
}
