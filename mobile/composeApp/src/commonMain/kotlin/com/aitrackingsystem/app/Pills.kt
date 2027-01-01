package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*

/** Where the chosen pill of a strip stands in it: from, and to. */
internal class Chosen { var at by mutableStateOf<Pair<Float, Float>?>(null) }

/** Pills in a line that goes on beyond the phone's edge. The chosen one is in sight, also when it stands far to the right. "of": which one that is. */
@Composable
internal fun Strip(of: Any?, pills: @Composable Chosen.() -> Unit) {
    val scroll = rememberScrollState()
    val chosen = remember { Chosen() }
    val at = chosen.at
    LaunchedEffect(of, at == null) {
        if (at == null || scroll.viewportSize == 0) return@LaunchedEffect
        val (from, to) = at
        if (from < scroll.value || to > scroll.value + scroll.viewportSize) scroll.scrollTo(((from + to - scroll.viewportSize) / 2).toInt())
    }
    Row(Modifier.toTheEdges(20.dp).horizontalScroll(scroll).selectableGroup().padding(horizontal = 20.dp), Arrangement.spacedBy(8.dp)) { chosen.pills() }
}

/** One of what can be chosen from, with how many it has; null: it does not say. "half": something is half written there. */
@Composable
internal fun Chosen.Pill(text: String, n: Int?, chosen: Boolean, role: Role = Role.RadioButton, hot: Boolean = true, half: Boolean = false, choose: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    // The finger's room is higher than what is seen.
    Box(
        Modifier.then(if (chosen) Modifier.onPlaced { p -> p.positionInParent().x.let { at = it to it + p.size.width } } else Modifier)
            .clip(shape).selectable(chosen, role = role, onClick = choose).heightIn(min = 48.dp),
        Alignment.Center,
    ) {
        Row(
            Modifier.clip(shape).background(if (chosen) c.main else c.bg).border(1.dp, if (chosen) c.main else c.line, shape).heightIn(min = 40.dp).padding(horizontal = 13.dp, vertical = 4.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Text(text, color = if (chosen) c.ink else c.strong, fontSize = 13.sp, fontWeight = if (chosen) FontWeight.Medium else null, maxLines = 1)
            if (half) Icon(Icons.Pen, stringResource(Res.string.chat_half), Modifier.size(14.dp), tint = if (chosen) c.ink else c.strong)
            if (n != null) Text("$n", color = if (chosen) c.ink else if (n > 0 && hot) c.barYou else c.strong, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

/** As wide as the screen on a page that has "edge" free at its sides: what is longer goes out of sight at the phone's edge. */
private fun Modifier.toTheEdges(edge: Dp) = layout { m, constraints ->
    val more = edge.roundToPx()
    val p = m.measure(Constraints.fixedWidth(constraints.maxWidth + 2 * more))
    layout(constraints.maxWidth, p.height) { p.place(-more, 0) }
}
