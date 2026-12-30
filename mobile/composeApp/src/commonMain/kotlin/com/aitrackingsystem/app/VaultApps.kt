package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.packageIn

/** An app on this phone. "id": as an item names it (appIn). */
class AppHere(val name: String, val id: String)

/** Filling in for other apps. "on": the person chose this app for it; "turnOn" takes them to where that is done; "apps": those they can open. */
class Filler(val on: Boolean, val turnOn: () -> Unit, val apps: suspend () -> List<AppHere>)

/** Null: this phone cannot (iPhone: docs/cloud/vault.md, "Filling in on the phone"). */
@Composable
expect fun rememberFiller(): Filler?

/** How it is turned on, and what it does and does not do. On the iPhone: how to do without. */
@Composable
internal fun Vaulted.Fills() {
    Title(stringResource(Res.string.fill), 24.sp)
    val f = filler
    if (f == null) {
        Panel(edge = Look.current.colors.warn) {
            Text(stringResource(Res.string.fills_not_here), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
            Text(stringResource(Res.string.fills_not_here_text))
        }
        Part(Res.string.fills_copy) { Text(stringResource(Res.string.fills_copy_text)) }
        return
    }
    Panel(edge = if (f.on) Look.current.colors.line else Look.current.colors.warn) {
        Text(stringResource(if (f.on) Res.string.fills_on else Res.string.fills_off), color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        if (!f.on) {
            Text(stringResource(Res.string.fills_off_text))
            MainButton(stringResource(Res.string.fills_turn_on), Modifier.fillMaxWidth(), onClick = f.turnOn)
        }
    }
    Part(Res.string.fills_how) { Text(stringResource(Res.string.fills_how_text)) }
    Part(Res.string.fills_chrome) { Text(stringResource(Res.string.fills_chrome_text)) }
    Part(Res.string.fills_exact) { Text(stringResource(Res.string.fills_exact_text)) }
}

/** The apps that an item is for. They are picked from those on this phone, so that nobody has to know by what name and key Android tells them apart. */
@Composable
internal fun Vaulted.AppsOf(f: VaultForm) {
    if (filler == null && f.apps.isEmpty()) return
    var picking by remember { mutableStateOf(false) }
    Panel {
        Text(stringResource(Res.string.vault_apps), color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
        Small(stringResource(Res.string.vault_apps_text))
        for (a in f.apps) Column(Modifier.fillMaxWidth()) {
            Text(packageIn(a), color = Look.current.colors.strong)
            PlainButton(stringResource(Res.string.vault_app_remove, packageIn(a))) { f.apps -= a; touched() }
        }
        val from = filler?.apps
        if (from != null && !picking) LineButton(stringResource(Res.string.vault_app_add), Modifier.fillMaxWidth()) { picking = true; touched() }
        if (from != null && picking) {
            var all by remember { mutableStateOf<List<AppHere>?>(null) }
            LaunchedEffect(Unit) { all = from() }
            Field(f.appSought, { f.appSought = it; touched() }, stringResource(Res.string.vault_app_search), Modifier.fillMaxWidth(), keys = PRIVATE)
            val found = all?.filter { it.id !in f.apps && (f.appSought.isBlank() || it.name.contains(f.appSought.trim(), ignoreCase = true) || packageIn(it.id).contains(f.appSought.trim(), ignoreCase = true)) }
            if (found == null) Small(stringResource(Res.string.vault_working)) else if (found.isEmpty()) Small(stringResource(Res.string.vault_not_found))
            Panel(padding = PaddingValues(0.dp), gap = 0) {
                found.orEmpty().take(MOST).forEachIndexed { i, a ->
                    if (i > 0) HorizontalDivider(color = Look.current.colors.line)
                    Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { f.apps += a.id; f.appSought = ""; picking = false; touched() }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp)) {
                        Text(a.name, color = Look.current.colors.strong)
                        // An app can call itself what it likes; its package it cannot.
                        Small(packageIn(a.id))
                    }
                }
            }
            if (found != null && found.size > MOST) Small(stringResource(Res.string.vault_app_more, found.size - MOST))
        }
    }
}

private const val MOST = 8
