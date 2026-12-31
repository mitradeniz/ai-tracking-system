package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.Filled
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VaultView
import com.aitrackingsystem.shared.isFor
import com.aitrackingsystem.shared.near
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** The page over another app, whose form is filled in when the person said yes. */
@Composable
fun FillApp(model: VaultModel, settings: Settings, reader: Reader, place: FillPlace, password: Boolean, close: (Filled?) -> Unit) = OverPage(settings, reader) { FillScreen(model, place, password, close) }

/** Over another app, in this one's look and language. */
@Composable
internal fun OverPage(settings: Settings, reader: Reader, content: @Composable () -> Unit) = InLanguage(settings.language) {
    LookTheme(settings.look) {
        SystemBars(Look.current.colors.dark)
        val c = Look.current.colors
        CompositionLocalProvider(LocalContentColor provides c.text, LocalTextStyle provides LocalTextStyle.current.copy(fontSize = 15.sp, lineHeight = 1.4.em)) {
            Box(Modifier.fillMaxSize().background(c.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
                content()
                reader.page.collectAsState().value?.let { ReadScreen(it, reader) }
            }
        }
    }
}

/**
 * Unlocks the vault, looks for the items of this place, and has the person say yes to one. With nothing for it, it says so: there is no way here
 * to fill in another one all the same. An item for another address of the same site stands there with that address, and waits for the person.
 */
@Composable
fun FillScreen(model: VaultModel, place: FillPlace, password: Boolean, close: (Filled?) -> Unit) {
    Unpictured()
    val v by model.view.collectAsState()
    val scope = rememberCoroutineScope()
    var asked by remember { mutableStateOf(false) }
    val items = v.items.isFor(place, password)
    suspend fun fill(e: VaultEntry) { model.fill(e.item, e.sides.single().ver, place, password)?.let { close(it) } }
    /** Opens it, and goes on by itself when there is no choice, nor two addresses to look at. */
    suspend fun begin() {
        asked = true
        model.view.first { it.stage != VaultView.Stage.Loading }
        if (!model.unlock()) return
        model.view.value.items.isFor(place, password).singleOrNull()?.takeIf { it.text.near(place) == null }?.let { fill(it) }
    }
    LaunchedEffect(Unit) { begin() }
    SystemBack(true) { close(null) }
    Scrolling {
        Title(stringResource(Res.string.fill), 24.sp)
        Panel {
            Small(stringResource(if (place is FillPlace.Site) Res.string.fill_site else Res.string.fill_app))
            Text(place.name, color = Look.current.colors.strong, fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }
        v.problem?.let { Panel(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, edge = Look.current.colors.bad) { Text(stringResource(noticeText(it)), color = Look.current.colors.strong) } }
        when {
            v.stage == VaultView.Stage.None || v.stage == VaultView.Stage.Out -> Text(stringResource(Res.string.fill_none))
            !v.open -> if (asked && !v.busy) MainButton(stringResource(Res.string.vault_unlock), Modifier.fillMaxWidth()) { scope.launch { begin() } }
            items.isEmpty() -> Panel(edge = Look.current.colors.warn) {
                Text(stringResource(Res.string.fill_nothing), color = Look.current.colors.strong)
                Small(stringResource(if (place is FillPlace.Site) Res.string.fill_nothing_site else Res.string.fill_nothing_app))
            }
            else -> {
                val (near, exact) = items.partition { it.text.near(place) != null }
                listOf(exact, near).filter { it.isNotEmpty() }.forEach { group ->
                    if (group === near) Text(stringResource(Res.string.fill_near_text), color = Look.current.colors.warn)
                    Panel(padding = PaddingValues(0.dp), gap = 0) { group.forEachIndexed { i, e ->
                        if (i > 0) HorizontalDivider(color = Look.current.colors.line)
                        Column(Modifier.fillMaxWidth().clickable(!v.busy, stringResource(Res.string.fill_this), Role.Button) { scope.launch { fill(e) } }.heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 10.dp)) {
                            Text(e.text.title, color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
                            if (e.text.account.isNotEmpty()) Small(e.text.account)
                            e.text.near(place)?.let { Small(stringResource(Res.string.fill_near, it)) }
                        }
                    } }
                }
            }
        }
        LineButton(stringResource(Res.string.fill_close), Modifier.fillMaxWidth()) { close(null) }
    }
}
