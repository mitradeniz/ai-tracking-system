package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.KeptAs
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.Typed
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VaultView
import com.aitrackingsystem.shared.isFor
import com.aitrackingsystem.shared.isOf
import com.aitrackingsystem.shared.likely
import com.aitrackingsystem.shared.near
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Where a new password is to be kept: as a new item, or in one that is there. Until the person picks, it is the likeliest: the item of the same
 * account, or a new one when none is of this account.
 */
internal class KeepWhere {
    private var picked by mutableStateOf(false)
    private var ver by mutableStateOf<String?>(null)
    fun pick(e: VaultEntry?) { picked = true; ver = e?.sides?.single()?.ver }
    fun over(items: List<VaultEntry>, account: String) = if (picked) items.find { it.sides.single().ver == ver } else items.likely(account)
    fun asNew(items: List<VaultEntry>, account: String) = if (picked) ver == null else items.isEmpty() || account.isNotBlank() && items.none { it.isOf(account) }
}

/** One of several, or the only one there is. "near": it is for this other address of the same site. */
@Composable
internal fun Pick(picked: Boolean, name: String, note: String, near: String? = null, pick: () -> Unit) = Row(Modifier.fillMaxWidth().selectable(picked, role = Role.RadioButton, onClick = pick).heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    RadioButton(picked, null)
    Column(Modifier.weight(1f)) {
        Text(name, color = Look.current.colors.strong)
        if (note.isNotEmpty()) Small(note)
        near?.let { Small(stringResource(Res.string.fill_near, it)) }
    }
}

/** The choice, with what it means for an item that is there. "account": the one that was typed. */
@Composable
internal fun Where(where: KeepWhere, items: List<VaultEntry>, account: String, place: FillPlace, title: String, named: (String) -> Unit, touched: () -> Unit) {
    val e = where.over(items, account)
    val asNew = where.asNew(items, account)
    if (items.isNotEmpty() || !asNew) Column(Modifier.selectableGroup()) {
        Small(stringResource(Res.string.vault_offer_where))
        for (i in items) Pick(i == e, i.text.title, i.text.account, i.text.near(place)) { where.pick(i); touched() }
        Pick(asNew, stringResource(Res.string.vault_offer_new), "") { where.pick(null); touched() }
    }
    if (asNew) Field(title, { named(it); touched() }, stringResource(Res.string.vault_title), Modifier.fillMaxWidth())
    if (e != null) {
        if (e.text.near(place) != null) Text(stringResource(Res.string.fill_near_text), color = Look.current.colors.warn)
        Small(stringResource(Res.string.vault_offer_old))
        if (account.isNotBlank() && !e.isOf(account)) Text(stringResource(Res.string.vault_offer_account), color = Look.current.colors.warn)
    }
}

/** The page over another app, in which the person typed an account and a password. "name": what a new item is called if they say nothing else. */
@Composable
fun KeepApp(model: VaultModel, settings: Settings, reader: Reader, typed: Typed, name: String, close: (KeptAs?) -> Unit) = OverPage(settings, reader) { KeepScreen(model, typed, name, close) }

/**
 * Keeps what was typed, when the person says so: unlocks the vault, says where it would go, and asks once more. The password itself is not shown.
 * Closed in any other way, nothing of it stays.
 */
@Composable
fun KeepScreen(model: VaultModel, typed: Typed, name: String, close: (KeptAs?) -> Unit) {
    Unpictured()
    val v by model.view.collectAsState()
    val scope = rememberCoroutineScope()
    var asked by remember { mutableStateOf(false) }
    // Not in what the system saves of the app: no rememberSaveable here.
    var account by remember { mutableStateOf(typed.account) }
    var title by remember { mutableStateOf(name) }
    val where = remember { KeepWhere() }
    suspend fun begin() {
        asked = true
        model.view.first { it.stage != VaultView.Stage.Loading }
        model.unlock()
    }
    LaunchedEffect(Unit) { begin() }
    SystemBack(true) { close(null) }
    Scrolling {
        Title(stringResource(Res.string.keep), 24.sp)
        Panel {
            Small(stringResource(if (typed.place is FillPlace.Site) Res.string.fill_site else Res.string.fill_app))
            Text(typed.place.name, color = Look.current.colors.strong, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Small(stringResource(Res.string.keep_text))
        }
        v.problem?.let { Panel(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, edge = Look.current.colors.bad) { Text(stringResource(noticeText(it)), color = Look.current.colors.strong) } }
        if (!v.open) {
            if (asked && !v.busy) MainButton(stringResource(Res.string.vault_unlock), Modifier.fillMaxWidth()) { scope.launch { begin() } }
        } else {
            val items = v.items.isFor(typed.place, password = true)
            val e = where.over(items, account)
            Panel {
                Field(account, { account = it; model.touched() }, stringResource(Res.string.vault_account), Modifier.fillMaxWidth(), keys = PRIVATE)
                Where(where, items, account, typed.place, title, { title = it }, model::touched)
            }
            MainButton(stringResource(Res.string.vault_offer_keep), Modifier.fillMaxWidth(), v.writes && !v.busy && (e != null || where.asNew(items, account) && title.isNotBlank())) {
                scope.launch { model.keep(typed, account, title, e?.let { it.item to it.sides.single().ver })?.let(close) }
            }
            Small(stringResource(if (e == null) Res.string.vault_offer_keep_finger else Res.string.vault_offer_over_finger))
        }
        LineButton(stringResource(Res.string.keep_close), Modifier.fillMaxWidth()) { close(null) }
    }
}
