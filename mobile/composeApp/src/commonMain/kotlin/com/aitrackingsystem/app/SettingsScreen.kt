package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import org.jetbrains.compose.resources.stringResource

@Composable
fun SettingsScreen(state: UiState, settings: Settings, back: () -> Unit) = Scrolling(gap = 20) {
    BackTo(stringResource(Res.string.back), back)
    Title(stringResource(Res.string.settings), 28.sp)
    Section(stringResource(Res.string.set_look)) {
        Choices(Look.entries, settings.look, { settings.choose(it) }) { look ->
            // Each in its own colors.
            LookTheme(look) { Eye(listOf(RingPart.Done, RingPart.Run, RingPart.You, RingPart.Wait), EyeMood.Watching, 44.dp, spoken = false) }
            Text(stringResource(when (look) { Look.Holo -> Res.string.look_holo; Look.Ra -> Res.string.look_ra; Look.Liquid -> Res.string.look_liquid }), Modifier.weight(1f), color = Look.current.colors.strong)
        }
    }
    Section(stringResource(Res.string.set_language)) {
        Choices(listOf(null) + Settings.Languages.keys, settings.language, { settings.choose(it) }) { tag ->
            Text(tag?.let { Settings.Languages[it] } ?: stringResource(Res.string.set_language_phone), Modifier.weight(1f), color = Look.current.colors.strong)
        }
    }
    Section(stringResource(Res.string.set_connection)) {
        Panel {
            Fact(stringResource(Res.string.set_hub), state.hubUrl)
            Fact(
                stringResource(Res.string.set_state),
                stringResource(
                    when (state.away) {
                        Away.Hub -> Res.string.away_hub
                        Away.Computer -> Res.string.away_computer
                        Away.Refused -> Res.string.away_refused
                        null -> if (state.link == Link.Live) Res.string.set_live else Res.string.status_connecting
                    },
                ),
            )
        }
    }
    Section(stringResource(Res.string.set_computers)) {
        Panel {
            for (c in state.computers) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(c.name, color = Look.current.colors.strong)
                Code(c.code, 15.sp)
            }
            Small(stringResource(Res.string.set_code_check))
        }
    }
    Section(stringResource(Res.string.set_this_phone)) {
        Panel(gap = 2) {
            Text(state.name, color = Look.current.colors.strong)
            Code(state.code, 15.sp)
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
    Small(title)
    content()
}

@Composable
private fun Fact(name: String, value: String) = Column {
    Small(name)
    Text(value, color = Look.current.colors.strong)
}

@Composable
private fun <T> Choices(all: List<T>, chosen: T, choose: (T) -> Unit, row: @Composable RowScope.(T) -> Unit) = Panel(Modifier.selectableGroup(), padding = PaddingValues(0.dp), gap = 0) {
    val c = Look.current.colors
    all.forEachIndexed { i, it ->
        if (i > 0) HorizontalDivider(color = c.line)
        Row(
            Modifier.fillMaxWidth().selectable(it == chosen, role = Role.RadioButton) { choose(it) }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            row(it)
            Box(Modifier.size(20.dp).border(2.dp, if (it == chosen) c.main else c.line, CircleShape), Alignment.Center) {
                if (it == chosen) Box(Modifier.size(10.dp).clip(CircleShape).background(c.main))
            }
        }
    }
}
