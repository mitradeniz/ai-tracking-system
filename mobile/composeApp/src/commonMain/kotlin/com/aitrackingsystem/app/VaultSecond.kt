package com.aitrackingsystem.app

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.VaultSplit
import com.aitrackingsystem.shared.parseDeviceCode

private val CODE = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii)

// --- a second phone, with a code in each direction ---------------------------------------------

/** On the new phone: its code, and the place for the one that the other phone shows. */
@Composable
internal fun Vaulted.Joining() {
    Title(stringResource(Res.string.vault_join), 24.sp)
    val asked = v.asked
    if (asked == null) return Panel {
        Text(stringResource(Res.string.vault_join_text))
        if (v.unsent > 0) Text(stringResource(Res.string.vault_found_unsent, v.unsent), color = Look.current.colors.warn)
        Small(stringResource(Res.string.vault_ends))
        Do(Res.string.vault_join_ask, main = true) { model.askIn() }
    }
    Part(Res.string.vault_join_first) {
        Text(stringResource(Res.string.vault_join_first_text))
        Code(asked.code)
        Small(asked.until?.let { stringResource(Res.string.vault_join_until, clockText(it)) } ?: stringResource(Res.string.vault_join_over))
        Do(Res.string.vault_join_again) { model.askIn() }
    }
    Part(Res.string.vault_join_then) {
        Field(pages.code, { pages.code = it; touched() }, stringResource(Res.string.vault_join_code), Modifier.fillMaxWidth(), mono = true, keys = CODE)
        Do(Res.string.vault_join_in, parseDeviceCode(pages.code) != null, main = true) { if (model.comeIn(pages.code)) pages.clear() }
    }
    PlainButton(stringResource(Res.string.vault_join_not), enabled = !v.busy) { start { if (model.dropAsk()) pages.clear() } }
}

/** On a phone that is in: finds the new one by its code, says what is known of it, and lets it in. */
@Composable
internal fun Vaulted.Another() {
    Title(stringResource(Res.string.vault_let_phone), 24.sp)
    val g = v.guest
    Part(Res.string.vault_let_first) {
        if (g == null) {
            Text(stringResource(Res.string.vault_let_first_text))
            Field(pages.code, { pages.code = it; touched() }, stringResource(Res.string.vault_let_code), Modifier.fillMaxWidth(), mono = true, keys = CODE)
            Do(Res.string.vault_let_find, parseDeviceCode(pages.code) != null && v.writes, main = true) { if (model.findPhone(pages.code)) pages.code = "" }
            return@Part
        }
        // Each phone that is found is looked at anew.
        var sure by remember(g) { mutableStateOf(false) }
        Text(stringResource(Res.string.vault_let_found))
        Code(g.code)
        if (g.proven) Text(stringResource(Res.string.vault_let_proven), color = Look.current.colors.strong) else {
            Warn(stringResource(Res.string.vault_let_unproven))
            Check(stringResource(Res.string.vault_let_sure), sure) { sure = it; touched() }
        }
        Small(stringResource(Res.string.vault_let_all))
        Do(Res.string.vault_let_yes, v.writes && (g.proven || sure), main = true) { model.letPhoneIn() }
        PlainButton(stringResource(Res.string.vault_let_no), enabled = !v.busy) { model.dropPhone() }
    }
    // Of the list with this very phone in it: before that there is nothing to type there.
    val let = v.let
    if (g == null && let != null) Part(Res.string.vault_let_then) {
        Text(stringResource(Res.string.vault_let_then_text))
        Code(let.code)
        Small(clockText(let.at))
    }
}

// --- two lists of who is in --------------------------------------------------------------------

/** What each of the two lists has that the other has not, before the person joins them. */
@Composable
internal fun Vaulted.TwoLists() = Panel(edge = Look.current.colors.bad) {
    Text(stringResource(Res.string.vault_split), color = Look.current.colors.strong)
    val s = v.split ?: return@Panel
    fun rest() = s.can == VaultSplit.Can.Yes
    when (s.can) {
        VaultSplit.Can.Yes -> Unit
        VaultSplit.Can.Unknown -> Text(stringResource(Res.string.vault_split_unknown))
        VaultSplit.Can.NotIn -> Text(stringResource(Res.string.vault_split_not_in))
        VaultSplit.Can.Late -> Text(stringResource(Res.string.vault_split_late))
    }
    if (s.changes > 0) Text(stringResource(if (rest()) Res.string.vault_split_changes else Res.string.vault_split_only_here, s.changes))
    if (!rest()) return@Panel
    if (s.undone > 0) Text(stringResource(Res.string.vault_split_undone, s.undone), color = Look.current.colors.warn)
    if (s.here.isNotEmpty()) Text(stringResource(Res.string.vault_split_here, s.here.map { nameOf(it) }.joinToString(", ")))
    if (s.there.isNotEmpty()) Text(stringResource(Res.string.vault_split_there, s.there.map { nameOf(it) }.joinToString(", ")))
    Small(stringResource(Res.string.vault_split_stay))
    if (s.service) Small(stringResource(Res.string.vault_split_service))
    if (s.kit) Small(stringResource(Res.string.vault_split_kit))
    Sure(stringResource(Res.string.vault_split_join), { stringResource(Res.string.vault_split_sure) }, stringResource(Res.string.vault_split_yes), !v.busy) { model.joinLists() }
}
