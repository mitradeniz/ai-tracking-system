package com.aitrackingsystem.app

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalTextToolbar
import androidx.compose.ui.platform.TextToolbar
import androidx.compose.ui.platform.TextToolbarStatus
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.FoundVault
import com.aitrackingsystem.shared.FreshKit
import com.aitrackingsystem.shared.HeldBack
import com.aitrackingsystem.shared.KitWords
import com.aitrackingsystem.shared.PasswordRule
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.Totp
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultAble
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultHub
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VaultPhone
import com.aitrackingsystem.shared.VaultShown
import com.aitrackingsystem.shared.VaultSide
import com.aitrackingsystem.shared.VaultView
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.packageIn
import com.aitrackingsystem.shared.search
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.StringResource

/** What the parts of the vault's screen share. "nameOf": what a phone is called, by its id. */
internal class Vaulted(val model: VaultModel, val v: VaultView, val pages: VaultPages, val nameOf: @Composable (String) -> String, val copy: (String) -> Unit, val files: KitFiles, val filler: Filler?, val start: (suspend () -> Unit) -> Unit)

/** The person is here: the vault stays open, and what they have begun stays. */
internal fun Vaulted.touched() {
    model.touched()
    pages.touched(nowMillis())
}

/**
 * The person's passwords. Nothing of it can be pictured, by the person neither, nor stands in the list of recent apps; none of it is
 * in what the system saves of the app (no rememberSaveable here). "back": null where the person came by the bar; its own pages have theirs.
 */
@Composable
fun VaultScreen(model: VaultModel, pages: VaultPages, state: UiState, settings: () -> Unit, filler: Filler? = rememberFiller(), back: (() -> Unit)?) {
    Unpictured()
    val v by model.view.collectAsState()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val nameOf = @Composable { kid: String ->
        if (v.phones.any { it.kid == kid && it.own }) stringResource(Res.string.vault_here) else state.devices.find { it.kid == kid && it.known }?.name ?: stringResource(Res.string.vault_a_phone)
    }
    val x = Vaulted(model, v, pages, nameOf, rememberSecretCopy(), rememberKitFiles(), filler) { work ->
        // What it says next is not to stand behind the keyboard.
        focus.clearFocus()
        scope.launch { work() }
    }
    var pictured by remember { mutableStateOf(false) }
    val watched = watchedScreen {
        pictured = v.shown != null || v.fresh != null || pages.form != null || pages.take != null || pages.kitWords.isNotEmpty()
        model.hideShown()
    }
    LaunchedEffect(model) { model.look() }
    LaunchedEffect(v.open) { if (!v.open) pages.locked() }
    fun up() {
        model.dismissProblem()
        model.hideShown()
        when {
            v.found != null -> model.dropKit()
            pages.page == VaultPages.Page.List -> back?.invoke()
            pages.page == VaultPages.Page.Kit -> { pages.forgetKit(); pages.page = if (v.open && v.stage != VaultView.Stage.Out) VaultPages.Page.About else VaultPages.Page.List }
            pages.page == VaultPages.Page.Another -> { model.dropPhone(); pages.code = ""; pages.page = VaultPages.Page.About }
            pages.page == VaultPages.Page.Rules -> { pages.rules = null; pages.page = if (pages.item == null) VaultPages.Page.List else VaultPages.Page.Item }
            pages.page == VaultPages.Page.Form -> { pages.form = null; pages.page = if (pages.item == null) VaultPages.Page.List else VaultPages.Page.Item }
            pages.page == VaultPages.Page.Take -> { pages.taken = null; pages.forgetTake(); pages.page = VaultPages.Page.List }
            else -> { pages.item = null; pages.page = VaultPages.Page.List }
        }
    }
    SystemBack(v.found != null || (v.fresh == null && pages.page != VaultPages.Page.List)) { up() }
    // Every touch keeps it open for a while longer.
    Box(Modifier.fillMaxSize().pointerInput(model, pages) { awaitPointerEventScope { while (true) { awaitPointerEvent(PointerEventPass.Initial); x.touched() } } }) {
        // Each page from its top. Choosing a file locks the vault: what is asked for then stays as it was.
        val steady = v.fresh != null || v.found != null || pages.page == VaultPages.Page.Kit || pages.page == VaultPages.Page.Take
        key(pages.page, v.fresh != null, v.found != null && v.fresh == null, steady || v.open) {
            val at = rememberScrollState()
            // It stands at the top, and the button that was pressed may be far below.
            LaunchedEffect(v.problem) { if (v.problem != null) at.animateScrollTo(0) }
            Scrolling(at = at) {
                val first = pages.page == VaultPages.Page.List && v.found == null
                if (!first || back != null || v.open && v.fresh == null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    if (!first || back != null) BackTo(stringResource(if (first) Res.string.back else Res.string.vault)) { up() }
                    Spacer(Modifier.weight(1f))
                    if (v.open && v.fresh == null) PlainButton(stringResource(Res.string.vault_lock)) { model.lock() }
                }
                if (pages.page == VaultPages.Page.List || v.fresh != null || !v.open) Title(stringResource(Res.string.vault), 28.sp)
                Warn(stringResource(Res.string.vault_trial_only))
                if (v.soft) Warn(stringResource(Res.string.vault_soft))
                v.problem?.let {
                    Panel(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.clickable(onClickLabel = stringResource(Res.string.say_close)) { model.dismissProblem() }, edge = Look.current.colors.bad) { Text(stringResource(noticeText(it)), color = Look.current.colors.strong) }
                }
                v.said?.let { Said(it) }
                if (v.busy) Small(stringResource(Res.string.vault_working), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (pictured) Panel(Modifier.clickable(onClickLabel = stringResource(Res.string.say_close)) { pictured = false }, edge = Look.current.colors.bad) { Text(stringResource(Res.string.vault_pictured), color = Look.current.colors.strong) }
                if (watched) Text(stringResource(Res.string.vault_watched), color = Look.current.colors.strong) else x.Body(settings)
            }
        }
    }
}

@Composable
private fun Vaulted.Body(settings: () -> Unit) {
    val fresh = v.fresh
    val found = v.found
    val entry = v.items.find { it.item == pages.item }
    // What a chat or the browser asks for stands on the list, and before the vault is unlocked. Whoever is elsewhere is told, and stays there.
    if (v.wanted.isNotEmpty() && v.open && fresh == null && found == null && pages.page != VaultPages.Page.List && pages.page != VaultPages.Page.Kit) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_asks_wait), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault_asks_open), Modifier.fillMaxWidth()) { model.hideShown(); pages.page = VaultPages.Page.List }
    }
    when {
        v.stage == VaultView.Stage.Loading -> Small(stringResource(Res.string.vault_working))
        fresh != null -> SaveKit(fresh)
        found != null -> Found(found, settings)
        pages.page == VaultPages.Page.Kit && (v.stage == VaultView.Stage.None || v.stage == VaultView.Stage.Out) -> KitForm(stringResource(Res.string.vault_open_text), stringResource(Res.string.vault_open_yes)) { text, words -> model.openKit(text, words) }
        (v.stage == VaultView.Stage.None || v.stage == VaultView.Stage.Out) && v.signer && (v.asked != null || pages.page == VaultPages.Page.Join) -> Joining()
        v.stage == VaultView.Stage.None || v.stage == VaultView.Stage.Out -> Begin(settings)
        v.needsKit -> KitForm(stringResource(Res.string.vault_needs_kit), stringResource(Res.string.vault_open_yes)) { text, words -> model.openKit(text, words) }
        v.stage == VaultView.Stage.Setup && (v.count == 0 || pages.page == VaultPages.Page.Kit) -> TryFirst()
        // Also while it is locked: choosing the file locks it, and trying the page asks for the finger by itself.
        pages.page == VaultPages.Page.Kit -> TryKit(Res.string.vault_try_again_text)
        // As above: what was picked waits there.
        pages.page == VaultPages.Page.Take -> Take()
        !v.open -> Locked()
        pages.page == VaultPages.Page.About -> About()
        pages.page == VaultPages.Page.Another -> Another()
        pages.page == VaultPages.Page.Chats -> Chats()
        pages.page == VaultPages.Page.Fills -> Fills()
        pages.page == VaultPages.Page.Rules && pages.rules != null -> Rules(pages.rules!!)
        pages.page == VaultPages.Page.Form && pages.form != null -> Form(pages.form!!)
        pages.page == VaultPages.Page.Item && entry != null -> Item(entry)
        else -> All()
    }
}

@Composable
internal fun Warn(text: String) = Panel(edge = Look.current.colors.warn, padding = PaddingValues(12.dp)) { Small(text, color = Look.current.colors.strong) }

/** A button whose work goes on for as long as the screen is there; none while something else of the vault is done. */
@Composable
internal fun Vaulted.Do(text: StringResource, enabled: Boolean = true, main: Boolean = false, work: suspend () -> Unit) {
    val m = Modifier.fillMaxWidth()
    if (main) MainButton(stringResource(text), m, enabled && !v.busy) { start(work) } else LineButton(stringResource(text), m, enabled && !v.busy) { start(work) }
}

// --- there is none yet -------------------------------------------------------------------------

@Composable
private fun Vaulted.Begin(settings: () -> Unit) {
    val out = v.stage == VaultView.Stage.Out
    if (out) Warn(stringResource(Res.string.vault_out)) else Text(stringResource(Res.string.vault_what))
    val able = when (v.able) {
        VaultAble.Ready -> null
        VaultAble.NoFinger -> Res.string.vault_no_finger
        VaultAble.TooOld -> Res.string.vault_too_old
        VaultAble.None -> Res.string.vault_none
    }
    if (able != null) return Panel { Text(stringResource(able), color = Look.current.colors.strong) }
    if (NoSigner(settings)) return
    if (v.unsure) Warn(stringResource(Res.string.vault_unsure))
    val first = out || v.unsure
    val open = @Composable { Do(Res.string.vault_recover, main = first) { model.dismissProblem(); pages.page = VaultPages.Page.Kit } }
    if (first) open()
    Do(Res.string.vault_join) { model.dismissProblem(); pages.code = ""; pages.page = VaultPages.Page.Join }
    Panel {
        Text(stringResource(if (out) Res.string.vault_anew_text else Res.string.vault_make_text))
        Small(stringResource(Res.string.vault_ends))
        Do(Res.string.vault_make, main = !first) {
            // Nothing was set up, as this phone may be in a vault already: there the page helps, and the reason stands above it.
            if (!model.setUp() && model.view.value.problem.let { it == Say.VaultThere || it == Say.VaultUnsure }) pages.page = VaultPages.Page.Kit
        }
    }
    if (!first) open()
}

/** Whether the key that signs is missing, or was in this vault before; then it says so, and leads to where another one is made. */
@Composable
private fun Vaulted.NoSigner(settings: () -> Unit): Boolean {
    if (v.signer && !v.signerUsed) return false
    Panel {
        Text(stringResource(if (v.signer) Res.string.say_vault_signer_used else Res.string.vault_signer), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault_to_settings), Modifier.fillMaxWidth(), onClick = settings)
    }
    return true
}

/** The only time the words and the page are there. */
@Composable
private fun Vaulted.SaveKit(kit: FreshKit) {
    var saved by remember(kit) { mutableStateOf<Boolean?>(null) }
    var written by remember(kit) { mutableStateOf(false) }
    Panel {
        Text(stringResource(Res.string.vault_words), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Text(stringResource(Res.string.vault_words_text))
        kit.words.forEachIndexed { i, w -> Text("${i + 1}. $w", color = Look.current.colors.strong, fontSize = 20.sp, fontFamily = monoFont()) }
        Check(stringResource(Res.string.vault_words_written), written) { written = it }
    }
    Panel {
        Text(stringResource(Res.string.vault_kit), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Text(stringResource(Res.string.vault_page_text))
        val head = stringResource(Res.string.vault_kit_head, dayText(nowMillis()))
        // Each page under a name of its own, so that no file browser puts it in the place of one that may still count.
        val name = stringResource(Res.string.vault_kit_name) + "-" + kit.mark + ".txt"
        LineButton(stringResource(Res.string.vault_page_save), Modifier.fillMaxWidth()) { files.save(name, "$head\n\n${kit.text}\n") { saved = it } }
        saved?.let { Small(stringResource(if (it) Res.string.vault_page_saved else Res.string.vault_page_failed), color = if (it) Look.current.colors.text else Look.current.colors.bad) }
    }
    MainButton(stringResource(Res.string.vault_try), Modifier.fillMaxWidth(), written && saved == true) {
        pages.forgetKit()
        if (v.count > 0) pages.page = VaultPages.Page.Kit
        model.kitSaved()
    }
}

@Composable
internal fun Check(text: String, on: Boolean, change: (Boolean) -> Unit) =
    Row(Modifier.fillMaxWidth().toggleable(on, role = Role.Checkbox, onValueChange = change).heightIn(min = 48.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        val c = Look.current.colors
        Box(Modifier.size(24.dp).border(2.dp, if (on) c.main else c.soft, RoundedCornerShape(5.dp)), Alignment.Center) { if (on) Icon(Icons.Check, null, Modifier.size(16.dp), tint = c.main) }
        Text(text, Modifier.weight(1f), color = c.strong)
    }

/** The page and the words, as the person has them. "go": true, and what was typed is forgotten. */
@Composable
private fun Vaulted.KitForm(text: String, yes: String, more: @Composable () -> Unit = {}, go: suspend (String, List<String>) -> Boolean) {
    var none by remember { mutableStateOf(false) }
    Panel {
        Text(text)
        LineButton(stringResource(Res.string.vault_page_open), Modifier.fillMaxWidth()) { files.open { none = it == null; pages.touched(nowMillis()); if (it != null) pages.kitText = it } }
        if (pages.kitText != null) Small(stringResource(Res.string.vault_page_there), color = Look.current.colors.strong) else if (none) Small(stringResource(Res.string.vault_page_none), color = Look.current.colors.bad)
        Secret(pages.kitWords, { pages.kitWords = it; touched() }, stringResource(Res.string.vault_words_field), lines = 3)
        val words = KitWords.read(pages.kitWords)
        // Only of those that are finished: the last one may still be on its way.
        val unknown = KitWords.unknown(if (words.size < KitWords.COUNT) words.dropLast(1) else words)
        if (unknown.isNotEmpty()) Small(stringResource(Res.string.vault_words_unknown, unknown.joinToString(", ")), color = Look.current.colors.bad)
        MainButton(yes, Modifier.fillMaxWidth(), !v.busy && pages.kitText != null && words.size == KitWords.COUNT && unknown.isEmpty()) {
            start { if (go(pages.kitText!!, words)) pages.forgetKit() }
        }
        more()
    }
}

@Composable
private fun Vaulted.TryFirst() = TryKit(Res.string.vault_try_text) { Sure(stringResource(Res.string.vault_lost_kit), { stringResource(Res.string.vault_kit_new_text) }, stringResource(Res.string.vault_kit_new_yes), !v.busy) { model.newKit() } }

@Composable
private fun Vaulted.TryKit(text: StringResource, more: @Composable () -> Unit = {}) {
    val trial = stringResource(Res.string.vault_trial_name)
    KitForm(stringResource(text), stringResource(Res.string.vault_try_yes), more) { page, words -> model.tryKit(page, words, trial).also { if (it) pages.page = VaultPages.Page.List } }
}

@Composable
private fun Vaulted.Found(f: FoundVault, settings: () -> Unit) {
    // All are taken for lost until the person says otherwise.
    var stays by remember(f) { mutableStateOf(emptySet<String>()) }
    Panel {
        Text(stringResource(Res.string.vault_found), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Text(stringResource(Res.string.vault_found_items, f.items))
        f.at?.let { Text(stringResource(Res.string.vault_found_last, clockText(it), nameOf(f.by.orEmpty())), color = Look.current.colors.strong) }
        Small(stringResource(Res.string.vault_found_page, clockText(f.kitAt)))
        if (f.unsent > 0) Text(stringResource(Res.string.vault_found_unsent, f.unsent), color = Look.current.colors.warn)
    }
    if (NoSigner(settings)) return
    Panel {
        if (f.inside) Text(stringResource(Res.string.vault_found_inside)) else {
            Text(stringResource(Res.string.vault_which_gone))
            for (p in f.phones) Check(nameOf(p.kid) + "\n" + stringResource(Res.string.vault_since, clockText(p.at)), p.kid !in stays) { stays = if (it) stays - p.kid else stays + p.kid }
            Small(stringResource(Res.string.vault_recover_text))
            Small(stringResource(Res.string.vault_ends))
        }
        Do(Res.string.vault_recover_yes, main = true) { if (model.recover(f.phones.map { it.kid }.toSet() - stays)) pages.clear() }
    }
}

// --- locked, and the list ----------------------------------------------------------------------

@Composable
private fun Vaulted.Locked() {
    Asks()
    Marks()
    Panel {
        Text(stringResource(Res.string.vault_locked), color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Small(stringResource(Res.string.vault_locked_count, v.count))
        if (v.hub == VaultHub.Old || v.hub == VaultHub.Full || v.hub == VaultHub.Refused) Text(hubWords(v), color = Look.current.colors.warn)
        Do(Res.string.vault_unlock, main = true) { model.unlock() }
    }
}

/** The service held back an answer: what happened, and what to do about the key. */
@Composable
private fun Vaulted.Held(h: HeldBack) = Panel(edge = if (h.times > 1) Look.current.colors.bad else Look.current.colors.warn) {
    val at = clockText(h.at)
    Text(h.title?.let { stringResource(Res.string.vault_held, it, at) } ?: stringResource(if (v.open) Res.string.vault_held_unknown else Res.string.vault_held_locked, at), color = Look.current.colors.strong)
    Text(if (h.times > 1) stringResource(Res.string.vault_held_often, h.times) else stringResource(Res.string.vault_held_once))
    // Not before it could be read which item it was.
    if (v.open) Do(Res.string.vault_held_seen) { model.heldSeen(h.reqs) }
}

/** Twice a year: a page that cannot be found any more, or words that were forgotten, are noticed while the phone is still there. */
private const val TRY_AGAIN_MS = 182 * 24 * 3_600_000L

/** What the person has to know of the vault as a whole, on its list and before it is unlocked. Without a recovery that was tried everything can be looked at, and nothing written. */
@Composable
private fun Vaulted.Marks() {
    v.kitUsed?.let {
        Panel(edge = Look.current.colors.bad) {
            Text(stringResource(Res.string.vault_kit_used, clockText(it)), color = Look.current.colors.strong)
            Do(Res.string.vault_kit_was_me) { model.kitUseSeen() }
        }
    }
    for (h in v.held) key(h.item) { Held(h) }
    if (v.stage == VaultView.Stage.Setup) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_untried), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault_untried_try), Modifier.fillMaxWidth(), !v.busy) { pages.forgetKit(); pages.page = VaultPages.Page.Kit }
    }
    v.tried?.let {
        if (v.stage == VaultView.Stage.Ready && nowMillis() - it > TRY_AGAIN_MS) Panel(edge = Look.current.colors.warn) {
            Text(stringResource(Res.string.vault_try_due, clockText(it)), color = Look.current.colors.strong)
            LineButton(stringResource(Res.string.vault_kit_again), Modifier.fillMaxWidth(), !v.busy) { pages.forgetKit(); pages.page = VaultPages.Page.Kit }
        }
    }
    if (v.stage == VaultView.Stage.Split) TwoLists()
    if (v.stage == VaultView.Stage.Behind) Warn(stringResource(Res.string.vault_behind, v.missing.map { nameOf(it) }.joinToString(", ").ifEmpty { stringResource(Res.string.vault_behind_hub) }))
    if (v.again) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_again, v.waiting), color = Look.current.colors.strong)
        Do(Res.string.vault_again_yes) { model.again() }
    }
    if (v.stuck > 0) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_stuck, v.stuck), color = Look.current.colors.strong)
        if (!v.again) Sure(stringResource(Res.string.vault_stuck_forget), { stringResource(Res.string.vault_stuck_text) }, stringResource(Res.string.vault_stuck_yes), !v.busy) { model.forgetStuck() }
    }
    v.full?.let { Warn(stringResource(if (it.room) Res.string.vault_full_items else Res.string.vault_full_history, it.percent)) }
    if (v.unclosed > 0) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_unclosed, v.unclosed), color = Look.current.colors.strong)
        Do(Res.string.vault_unclosed_yes) { model.closeRest() }
    }
    if (v.shut.isNotEmpty()) Warn(stringResource(Res.string.vault_shut, v.shut.joinToString(", ") { it.text.title }))
}

@Composable
private fun hubWords(v: VaultView): String = when (v.hub) {
    VaultHub.Same -> if (v.waiting > 0) stringResource(Res.string.vault_hub_waits, v.waiting) else stringResource(Res.string.vault_hub_same)
    VaultHub.Unreached -> stringResource(Res.string.vault_hub_unreached)
    VaultHub.Old -> stringResource(Res.string.vault_hub_old)
    VaultHub.Full -> stringResource(Res.string.vault_hub_full)
    VaultHub.Refused -> stringResource(Res.string.vault_hub_refused)
}

@Composable
private fun Vaulted.All() {
    Asks()
    Marks()
    if (v.hub != VaultHub.Same || v.waiting > 0) Small(hubWords(v), color = if (v.hub == VaultHub.Same || v.hub == VaultHub.Unreached) Look.current.colors.soft else Look.current.colors.warn)
    Field(pages.typed, { pages.typed = it; touched() }, stringResource(Res.string.vault_search), Modifier.fillMaxWidth(), placeholder = stringResource(Res.string.vault_search), labelShown = false, keys = PRIVATE)
    MainButton(stringResource(Res.string.vault_add), Modifier.fillMaxWidth(), v.writes) { pages.item = null; pages.form = pages.form?.takeIf { it.entry == null } ?: VaultForm(null); pages.page = VaultPages.Page.Form }
    val found = v.items.search(pages.typed)
    if (found.isEmpty()) Small(stringResource(if (v.items.isEmpty()) Res.string.vault_empty else Res.string.vault_not_found)) else Panel(padding = PaddingValues(0.dp), gap = 0) {
        found.forEachIndexed { i, e ->
            if (i > 0) HorizontalDivider(color = Look.current.colors.line)
            Entry(e)
        }
    }
    if (v.toChange.isNotEmpty()) ToChange()
    LineButton(stringResource(Res.string.fill), Modifier.fillMaxWidth()) { model.dismissProblem(); pages.page = VaultPages.Page.Fills }
    LineButton(stringResource(Res.string.vault_take), Modifier.fillMaxWidth(), v.writes) { model.dismissProblem(); pages.page = VaultPages.Page.Take }
    LineButton(stringResource(Res.string.vault_chats), Modifier.fillMaxWidth()) { model.dismissProblem(); pages.page = VaultPages.Page.Chats }
    LineButton(stringResource(Res.string.vault_about), Modifier.fillMaxWidth()) { pages.page = VaultPages.Page.About }
}

internal fun Vaulted.open(e: VaultEntry) {
    model.dismissProblem()
    pages.item = e.item
    pages.page = VaultPages.Page.Item
}

@Composable
private fun Vaulted.Entry(e: VaultEntry) = Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { open(e) }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(e.text.title, color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
        if (e.text.account.isNotEmpty()) Small(e.text.account)
        if (e.conflict) Small(stringResource(Res.string.vault_conflict), color = Look.current.colors.warn)
        if (!e.conflict && e.sides.any { it.open }) Small(stringResource(Res.string.vault_open_items))
        if (e.waits) Small(stringResource(Res.string.vault_waits))
        if (e.trial) Small(stringResource(Res.string.vault_trial_item))
    }
    Icon(Icons.Right, null, Modifier.size(16.dp), tint = Look.current.colors.soft)
}

@Composable
private fun Vaulted.ToChange() = Panel(edge = Look.current.colors.warn) {
    Text(stringResource(Res.string.vault_change_these), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
    Small(stringResource(Res.string.vault_change_these_text))
    for (e in v.toChange) Text(e.text.title, Modifier.fillMaxWidth().clickable(role = Role.Button) { open(e) }.heightIn(min = 40.dp).padding(vertical = 8.dp), color = Look.current.colors.strong)
    Do(Res.string.vault_not_lost) { model.notLost() }
}

// --- one item ----------------------------------------------------------------------------------

private fun kindName(k: SecretKind) = when (k) {
    SecretKind.Password -> Res.string.vault_kind_password
    SecretKind.Code -> Res.string.vault_kind_code
    SecretKind.Api -> Res.string.vault_kind_api
    SecretKind.Note -> Res.string.vault_kind_note
}

@Composable
private fun Vaulted.Item(e: VaultEntry) {
    Title(e.text.title, 24.sp)
    // In conflict it is closed to chats until the person chose.
    Small(stringResource(if (!e.conflict && e.sides.single().open) Res.string.vault_is_open else Res.string.vault_personal))
    e.deletedBy?.let { Warn(stringResource(Res.string.vault_deleted_there, nameOf(it))) }
    if (e.conflict) {
        Warn(stringResource(Res.string.vault_choose_text))
        if (e.sides.map { it.text.chats }.distinct().size > 1) Small(stringResource(Res.string.vault_choose_chats))
        for (s in e.sides) {
            Small(stringResource(Res.string.vault_side, nameOf(s.by), clockText(s.at)), Modifier.semantics { heading() })
            Text(s.text.title, color = Look.current.colors.strong)
            Side(e, s)
            Do(Res.string.vault_choose_this, v.writes) { model.choose(e.item, s.ver, false) }
            Do(Res.string.vault_choose_both, v.writes) { model.choose(e.item, s.ver, true) }
        }
        return
    }
    Side(e, e.sides.single())
    ToChats(e, e.sides.single())
    LineButton(stringResource(Res.string.vault_edit), Modifier.fillMaxWidth(), v.writes && !v.busy) { model.hideShown(); pages.form = VaultForm(e); pages.page = VaultPages.Page.Form }
    Panel {
        Text(stringResource(Res.string.vault_history), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        for (h in e.history) Small(clockText(h.at) + " · " + stringResource(if (h.gone) Res.string.vault_gone else Res.string.vault_changed, nameOf(h.by)))
    }
    Sure(stringResource(Res.string.vault_delete), { stringResource(Res.string.vault_delete_text) }, stringResource(Res.string.vault_yes_delete), v.writes && !v.busy) {
        model.delete(e.item, e.sides.map { it.ver }).also { if (it) { pages.item = null; pages.page = VaultPages.Page.List } }
    }
}

@Composable
private fun Vaulted.Side(e: VaultEntry, s: VaultSide) {
    if (s.text.account.isNotEmpty() || s.text.sites.isNotEmpty() || s.text.apps.isNotEmpty() || s.text.tags.isNotEmpty()) Panel {
        Fact(Res.string.vault_account, s.text.account)
        if (s.text.account.isNotEmpty()) PlainButton(stringResource(Res.string.vault_copy_account)) { copy(s.text.account); touched() }
        Fact(Res.string.vault_sites, s.text.sites.joinToString("\n"))
        Fact(Res.string.vault_apps, s.text.apps.joinToString("\n", transform = ::packageIn))
        Fact(Res.string.vault_tags, s.text.tags.joinToString(", "))
    }
    for ((kind, part) in s.parts) Panel {
        Small(stringResource(kindName(kind)))
        val shown = v.shown?.takeIf { it.part == part }
        if (shown == null) Do(Res.string.vault_show) { model.reveal(e.item, s.ver, kind) } else Shown(shown, e, s)
    }
}

@Composable
internal fun Fact(name: StringResource, value: String) {
    if (value.isEmpty()) return
    Column {
        Small(stringResource(name))
        Text(value, color = Look.current.colors.strong)
    }
}

/** A secret for as long as it is shown. It is read to whoever has the screen read out only when they go there. */
@Composable
private fun Vaulted.Shown(shown: VaultShown, e: VaultEntry, s: VaultSide) {
    val c = Look.current.colors
    var now by remember { mutableStateOf(nowMillis()) }
    LaunchedEffect(shown) { while (true) { now = nowMillis(); delay(500) } }
    var copied by remember(shown) { mutableStateOf(false) }
    val code = if (shown.kind == SecretKind.Code) Totp(shown.secret.secret, shown.secret.digits, shown.secret.period) else null
    val text = code?.code(now) ?: shown.secret.secret
    Text(text, color = c.strong, fontSize = if (code != null) 30.sp else if (shown.kind == SecretKind.Note) 15.sp else 18.sp, fontFamily = if (shown.kind == SecretKind.Note) null else monoFont())
    if (code != null) Small(stringResource(Res.string.vault_code_seconds, ((code.left(now) + 999) / 1000).toInt()))
    Pairs(2) { i, m ->
        if (i == 0) MainButton(stringResource(Res.string.vault_copy), m) { copy(text); copied = true; touched() } else LineButton(stringResource(Res.string.vault_hide), m) { model.hideShown() }
    }
    if (copied) Small(stringResource(Res.string.vault_copied), color = c.strong)
    Small(stringResource(Res.string.vault_seconds, ((shown.until - now).coerceAtLeast(0) / 1000).toInt()))
    if (shown.secret.old.isNotEmpty()) {
        HorizontalDivider(color = c.line)
        Small(stringResource(Res.string.vault_old), Modifier.semantics { heading() })
        for (o in shown.secret.old) Column {
            Text(o.secret, color = c.text, fontFamily = monoFont())
            Small(stringResource(Res.string.vault_old_until, clockText(o.ended)))
        }
        if (!e.conflict) Sure(stringResource(Res.string.vault_old_forget), { stringResource(Res.string.vault_old_forget_text) }, stringResource(Res.string.vault_yes_delete), v.writes && !v.busy) { model.forgetOld(e.item, s.ver) }
    }
}

// --- writing one -------------------------------------------------------------------------------

/** No keyboard learns from it or completes it. */
internal val PRIVATE = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done)

/** What is typed in such a field can be pasted in, but not copied out: only the button for it knows to empty the clipboard again. */
private class PasteOnly(private val of: TextToolbar) : TextToolbar {
    override val status: TextToolbarStatus get() = of.status
    override fun hide() = of.hide()
    override fun showMenu(rect: Rect, onCopyRequested: (() -> Unit)?, onPasteRequested: (() -> Unit)?, onCutRequested: (() -> Unit)?, onSelectAllRequested: (() -> Unit)?) = of.showMenu(rect, null, onPasteRequested, null, onSelectAllRequested)
}

/** A longer one is a note: the last key of the keyboard begins a line there, elsewhere it closes the keyboard. */
@Composable
private fun Secret(value: String, change: (String) -> Unit, label: String, lines: Int = 1, placeholder: String = "") {
    val of = LocalTextToolbar.current
    CompositionLocalProvider(LocalTextToolbar provides remember(of) { PasteOnly(of) }) { Field(value, change, label, Modifier.fillMaxWidth(), placeholder, mono = lines == 1, lines = lines, keys = if (lines > 3) PRIVATE.copy(imeAction = ImeAction.Default) else PRIVATE) }
}

@Composable
private fun Vaulted.Form(f: VaultForm) {
    fun typed(work: () -> Unit) { work(); touched() }
    Title(if (f.entry == null) stringResource(Res.string.vault_new) else f.entry.text.title, 24.sp)
    Small(stringResource(if (f.entry?.sides?.singleOrNull()?.open == true) Res.string.vault_is_open else Res.string.vault_personal))
    Small(stringResource(Res.string.vault_not_these))
    Field(f.title, { typed { f.title = it } }, stringResource(Res.string.vault_title), Modifier.fillMaxWidth(), stringResource(Res.string.vault_title_hint), keys = PRIVATE)
    Field(f.account, { typed { f.account = it } }, stringResource(Res.string.vault_account), Modifier.fillMaxWidth(), keys = PRIVATE)
    Field(f.sites, { typed { f.sites = it } }, stringResource(Res.string.vault_sites), Modifier.fillMaxWidth(), stringResource(Res.string.vault_sites_hint), keys = PRIVATE)
    AppsOf(f)
    for (kind in SecretKind.entries) Part(f, kind)
    if (f.will(SecretKind.Password) && f.will(SecretKind.Code)) Warn(stringResource(Res.string.vault_one_factor))
    Field(f.tags, { typed { f.tags = it } }, stringResource(Res.string.vault_tags), Modifier.fillMaxWidth(), stringResource(Res.string.vault_tags_hint), keys = PRIVATE)
    Do(Res.string.vault_save, f.ready && v.writes, main = true) {
        if (model.save(f.draft())) {
            pages.form = null
            pages.page = if (pages.item == null) VaultPages.Page.List else VaultPages.Page.Item
        }
    }
}

/** One secret of the item that is written: typed anew, left as it is, or taken away. What is there is not opened for this. */
@Composable
private fun Vaulted.Part(f: VaultForm, kind: SecretKind) {
    val label = stringResource(if (kind == SecretKind.Code) Res.string.vault_code_field else kindName(kind))
    if (f.has(kind) && f.secrets[kind] == null) return Panel {
        Small(label)
        if (kind in f.secrets) {
            Text(stringResource(Res.string.vault_will_go), color = Look.current.colors.warn)
            LineButton(stringResource(Res.string.vault_keep), Modifier.fillMaxWidth()) { f.secrets.remove(kind) }
            return@Panel
        }
        Text(stringResource(Res.string.vault_there))
        Pairs(2) { i, m ->
            if (i == 0) LineButton(stringResource(Res.string.vault_change), m) { f.secrets[kind] = "" } else LineButton(stringResource(Res.string.vault_remove_part), m) { f.secrets[kind] = null }
        }
    }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Secret(f.secrets[kind].orEmpty(), { f.secrets[kind] = it; touched() }, label, if (kind == SecretKind.Note) 8 else 1)
        if (kind == SecretKind.Code) {
            Small(stringResource(Res.string.vault_code_hint))
            if (f.badCode) Small(stringResource(Res.string.vault_code_bad), color = Look.current.colors.bad)
        }
        if (kind == SecretKind.Password) Maker(f)
        if (f.has(kind)) PlainButton(stringResource(Res.string.vault_keep)) { f.secrets.remove(kind) }
    }
}

@Composable
private fun Vaulted.Maker(f: VaultForm) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
    val r = f.rule
    fun rule(new: PasswordRule) {
        f.rule = new
        if (!f.secrets[SecretKind.Password].isNullOrEmpty()) f.secrets[SecretKind.Password] = model.password(new)
        touched()
    }
    LineButton(stringResource(Res.string.vault_make_password), Modifier.fillMaxWidth()) { f.secrets[SecretKind.Password] = model.password(r) }
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        PlainButton(stringResource(Res.string.vault_shorter), enabled = r.length > PasswordRule.LENGTHS.first) { rule(r.copy(length = r.length - 1)) }
        Small(stringResource(Res.string.vault_length, r.length))
        PlainButton(stringResource(Res.string.vault_longer), enabled = r.length < PasswordRule.LENGTHS.last) { rule(r.copy(length = r.length + 1)) }
    }
    Check(stringResource(Res.string.vault_digits), r.digits) { rule(r.copy(digits = it)) }
    Check(stringResource(Res.string.vault_signs), r.signs) { rule(r.copy(signs = it)) }
}

// --- phones and recovery -----------------------------------------------------------------------

@Composable
internal fun Part(title: StringResource, content: @Composable ColumnScope.() -> Unit) = Panel {
    Text(stringResource(title), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
    content()
}

@Composable
private fun Vaulted.About() {
    Title(stringResource(Res.string.vault_about), 24.sp)
    Marks()
    Text(hubWords(v))
    v.last?.let { Small(stringResource(Res.string.vault_last, clockText(it.at), nameOf(it.by))) }
    Part(Res.string.vault_kit) {
        v.tried?.let { Text(stringResource(Res.string.vault_kit_tried, clockText(it))) }
        LineButton(stringResource(if (v.tried == null) Res.string.vault_untried_try else Res.string.vault_kit_again), Modifier.fillMaxWidth()) { pages.forgetKit(); pages.page = VaultPages.Page.Kit }
        Sure(stringResource(Res.string.vault_kit_new), { stringResource(Res.string.vault_kit_new_text) }, stringResource(Res.string.vault_kit_new_yes), !v.busy && v.writes) { model.newKit().also { if (it) pages.page = VaultPages.Page.List } }
    }
    Part(Res.string.vault_phones) {
        for (p in v.phones) {
            Member(p)
            HorizontalDivider(color = Look.current.colors.line)
        }
        LineButton(stringResource(Res.string.vault_let_phone), Modifier.fillMaxWidth(), v.writes && !v.busy) { model.dismissProblem(); pages.code = ""; pages.page = VaultPages.Page.Another }
        Small(stringResource(Res.string.vault_second))
        Small(stringResource(Res.string.vault_ends))
    }
    if (v.toChange.isNotEmpty()) ToChange()
    Sure(stringResource(Res.string.vault_forget), { stringResource(Res.string.vault_forget_text) }, stringResource(Res.string.vault_forget_yes), !v.busy) { model.remove().also { if (it) pages.clear() } }
}

@Composable
private fun Vaulted.Member(p: VaultPhone) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    val name = nameOf(p.kid)
    Text(if (p.own) stringResource(Res.string.vault_this_phone) else name, color = Look.current.colors.strong)
    Small(stringResource(Res.string.vault_since, clockText(p.at)))
    if (!p.proven) Small(stringResource(Res.string.vault_unproven))
    if (!p.own) Sure(stringResource(Res.string.vault_take_out), { stringResource(Res.string.vault_take_out_text) }, stringResource(Res.string.vault_take_out_yes), !v.busy && v.writes) { model.takeOut(p.kid, name) }
}

/** On the eye's screen: only what cannot wait until the person looks into the vault. */
@Composable
fun VaultNotice(model: VaultModel, open: () -> Unit) {
    val v by model.view.collectAsState()
    // No word of what it is about: that stands in the vault, whose page no picture shows.
    if (v.wanted.isNotEmpty()) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_asks_wait), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault_asks_open), Modifier.fillMaxWidth(), onClick = open)
    }
    if (v.held.isNotEmpty()) Panel(edge = Look.current.colors.warn) {
        Text(stringResource(Res.string.vault_held_eye), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault), Modifier.fillMaxWidth(), onClick = open)
    }
    val at = v.kitUsed ?: return
    Panel(edge = Look.current.colors.bad) {
        Text(stringResource(Res.string.vault_kit_used, clockText(at)), color = Look.current.colors.strong)
        LineButton(stringResource(Res.string.vault), Modifier.fillMaxWidth(), onClick = open)
    }
}
