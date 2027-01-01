package com.aitrackingsystem.app

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.nowMillis
import org.jetbrains.compose.resources.pluralStringResource

/** The pieces the screens are made of, with the design's sizes. Heights are the least: large type makes them grow. */

@Composable
fun Title(text: String, size: TextUnit, modifier: Modifier = Modifier, align: TextAlign? = null) =
    Text(text, modifier.semantics { heading() }, color = Look.current.colors.strong, fontSize = size, fontWeight = FontWeight.Bold, textAlign = align, lineHeight = 1.2.em)

@Composable
fun Small(text: String, modifier: Modifier = Modifier, color: Color = Look.current.colors.soft, align: TextAlign? = null, lines: Int = Int.MAX_VALUE) =
    Text(text, modifier, color = color, fontSize = 13.sp, textAlign = align, maxLines = lines, overflow = if (lines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis)

/** A device's code. A screen reader spells it; in large type it breaks between its fours. */
@Composable
fun Code(code: String, size: TextUnit = 20.sp) =
    Text(code, Modifier.semantics { contentDescription = code.filter { it != '-' }.toList().joinToString(" ") }, color = Look.current.colors.strong, fontSize = size, fontFamily = monoFont(), fontWeight = FontWeight.Bold)

@Composable
fun Panel(modifier: Modifier = Modifier, edge: Color = Look.current.colors.line, padding: PaddingValues = PaddingValues(16.dp), gap: Int = 12, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Look.current.radius)
    Column(modifier.fillMaxWidth().clip(shape).background(Look.current.colors.panel).border(1.dp, edge, shape).padding(padding), verticalArrangement = Arrangement.spacedBy(gap.dp), content = content)
}

@Composable
private fun Press(text: String, modifier: Modifier, enabled: Boolean, back: Color, edge: Color?, ink: Color, weight: FontWeight, onClick: () -> Unit) {
    val shape = RoundedCornerShape(Look.current.buttonRadius)
    Box(
        modifier.alpha(if (enabled) 1f else 0.5f).clip(shape).background(back).then(if (edge != null) Modifier.border(1.dp, edge, shape) else Modifier)
            .clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = ink, fontWeight = weight, textAlign = TextAlign.Center) }
}

@Composable
fun MainButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) =
    Look.current.colors.let { Press(text, modifier, enabled, it.main, null, it.ink, FontWeight.Bold, onClick) }

@Composable
fun LineButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, ink: Color = Look.current.colors.strong, edge: Color = Look.current.colors.line, onClick: () -> Unit) =
    Press(text, modifier, enabled, Color.Transparent, edge, ink, FontWeight.Medium, onClick)

/** The one that ends something. */
@Composable
fun BadButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) =
    Look.current.colors.let { Press(text, modifier, enabled, it.bad, null, it.onBad, FontWeight.Bold, onClick) }

@Composable
fun PlainButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) =
    Press(text, modifier, enabled, Color.Transparent, null, Look.current.colors.strong, FontWeight.Medium, onClick)

@Composable
fun IconButton(icon: ImageVector, says: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) =
    Box(modifier.alpha(if (enabled) 1f else 0.5f).clip(CircleShape).clickable(enabled, role = Role.Button, onClickLabel = says, onClick = onClick).size(48.dp), contentAlignment = Alignment.Center) {
        Icon(icon, says, Modifier.size(22.dp), tint = Look.current.colors.strong)
    }

/** "‹ Projects": where back goes. */
@Composable
fun BackTo(text: String, onClick: () -> Unit) =
    Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(Icons.Back, null, Modifier.size(18.dp), tint = Look.current.colors.strong)
        Text(text, color = Look.current.colors.strong)
    }

@Composable
fun Dot(color: Color) = Box(Modifier.size(8.dp).clip(CircleShape).background(color))

@Composable
fun Field(
    value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, placeholder: String = "",
    enabled: Boolean = true, mono: Boolean = false, lines: Int = 1, hintLines: Int = lines, labelShown: Boolean = true, keys: KeyboardOptions = KeyboardOptions.Default,
    start: ImageVector? = null, end: (@Composable () -> Unit)? = null,
) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(Look.current.buttonRadius)
    val style = LocalTextStyle.current.let { if (mono) it.copy(fontFamily = monoFont(), fontSize = 17.sp) else it }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (labelShown) Small(label)
        BasicTextField(
            value, onChange, Modifier.fillMaxWidth().semantics { contentDescription = label }, enabled,
            textStyle = style.copy(color = c.strong), keyboardOptions = keys, singleLine = lines == 1, maxLines = lines, cursorBrush = SolidColor(c.main),
        ) { inner ->
            Row(Modifier.clip(shape).background(c.panel).border(1.dp, c.line, shape), verticalAlignment = Alignment.Bottom) {
                if (start != null) Box(Modifier.padding(start = 14.dp).height(48.dp), Alignment.Center) { Icon(start, null, Modifier.size(20.dp), tint = c.soft) }
                Box(Modifier.weight(1f).heightIn(min = 48.dp).padding(start = if (start == null) 14.dp else 10.dp, end = if (end == null) 14.dp else 0.dp, top = 12.dp, bottom = 12.dp), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) Text(placeholder, color = c.soft, style = style, maxLines = hintLines, overflow = if (hintLines < lines) TextOverflow.Ellipsis else TextOverflow.Clip)
                    inner()
                }
                end?.invoke()
            }
        }
    }
}

@Composable
fun SendButton(enabled: Boolean, says: String = stringResource(Res.string.chat_send), onClick: () -> Unit) {
    val c = Look.current.colors
    Box(
        Modifier.size(48.dp).alpha(if (enabled) 1f else 0.5f).clip(RoundedCornerShape(Look.current.buttonRadius)).background(c.main).clickable(enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Send, says, Modifier.size(20.dp), tint = c.ink) }
}

/** Large type: what stands side by side goes one below the other. */
val wide: Boolean @Composable get() = LocalDensity.current.fontScale <= 1.3f

/** Two in a row, of the same height; one below the other in large type. */
@Composable
fun Pairs(count: Int, item: @Composable (Int, Modifier) -> Unit) {
    if (!wide) return Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { repeat(count) { item(it, Modifier.fillMaxWidth()) } }
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        for (i in 0 until count step 2) Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(8.dp)) {
            item(i, Modifier.weight(1f).fillMaxHeight())
            if (i + 1 < count) item(i + 1, Modifier.weight(1f).fillMaxHeight()) else if (count > 2) Spacer(Modifier.weight(1f))
        }
    }
}

/** One of several, each on a line of its own. */
@Composable
fun <T> OneOf(all: List<T>, chosen: T, choose: (T) -> Unit, row: @Composable RowScope.(T) -> Unit) = Panel(Modifier.selectableGroup(), padding = PaddingValues(0.dp), gap = 0) {
    val c = Look.current.colors
    all.forEachIndexed { i, it ->
        if (i > 0) HorizontalDivider(color = c.line)
        Row(
            Modifier.fillMaxWidth().selectable(it == chosen, role = Role.RadioButton) { choose(it) }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            row(it)
            Box(Modifier.size(20.dp).border(2.dp, if (it == chosen) c.main else c.soft, CircleShape), Alignment.Center) {
                if (it == chosen) Box(Modifier.size(10.dp).clip(CircleShape).background(c.main))
            }
        }
    }
}

/** A question of the app's own, from below. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val c = Look.current.colors
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), shape = RoundedCornerShape(24.dp, 24.dp, 0.dp, 0.dp), containerColor = c.panel2, contentColor = c.text, scrimColor = c.veil, dragHandle = null) {
        // A window of its own: the app's text style does not reach it by itself.
        CompositionLocalProvider(LocalTextStyle provides LocalTextStyle.current.merge(TextStyle(fontSize = 15.sp, lineHeight = 1.4.em))) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally, content)
        }
    }
}

/** The time now, so that "4 min" does not stand still. */
val LocalNow = compositionLocalOf { nowMillis() }

/** "4 min", as short as a card needs it. */
@Composable
fun age(at: Long): String {
    val minutes = ((LocalNow.current - at) / 60_000).toInt()
    return when {
        minutes < 1 -> stringResource(Res.string.age_now)
        minutes < 60 -> stringResource(Res.string.age_minutes, minutes)
        minutes < 24 * 60 -> stringResource(Res.string.age_hours, minutes / 60)
        else -> pluralStringResource(Res.plurals.age_days, minutes / (24 * 60), minutes / (24 * 60))
    }
}

/** "4 min ago" */
@Composable
fun ago(at: Long): String = if (LocalNow.current - at < 60_000) stringResource(Res.string.ago_now) else stringResource(Res.string.ago, age(at))

/** A screen that scrolls: with large type everything can be reached. */
@Composable
fun Scrolling(gap: Int = 16, center: Boolean = false, at: ScrollState = rememberScrollState(), content: @Composable ColumnScope.() -> Unit) =
    Column(
        Modifier.fillMaxSize().verticalScroll(at).padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(gap.dp), horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start, content = content,
    )

object Icons {
    private fun icon(name: String, width: Float, d: String) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        .addPath(PathParser().parsePathString(d).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = width, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()

    val Back by lazy { icon("back", 2.2f, "M15 5l-7 7 7 7") }
    val Down by lazy { icon("down", 2.2f, "M5 9l7 7 7-7") }
    val Up by lazy { icon("up", 2.2f, "M5 15l7-7 7 7") }
    val Right by lazy { icon("right", 2.2f, "M9 5l7 7-7 7") }
    /** Three dots: short lines of the pen's own roundness. */
    val More by lazy { icon("more", 4f, "M5 12h.01 M12 12h.01 M19 12h.01") }
    val Projects by lazy { icon("projects", 1.8f, "M6 4h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M6 14h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z") }
    val Chat by lazy { icon("chat", 1.8f, "M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z") }
    val Send by lazy { icon("send", 2.4f, "M12 20V5M5.5 11.5 12 5l6.5 6.5") }
    val Copy by lazy { icon("copy", 2f, "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z M4.5 16A1.5 1.5 0 0 1 3 14.5V5a2 2 0 0 1 2-2h9.500a1.500 1.500 0 0 1 1.500 1.500") }
    val Check by lazy { icon("check", 2.4f, "M5 12.500l4.500 4.500L19 7.500") }
    val Close by lazy { icon("close", 2.4f, "M6 6l12 12 M18 6L6 18") }
    val Image by lazy { icon("image", 1.8f, "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z M7.2 10a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0 M4 18l5.5-5 3.5 3 3-2.5 4.5 4") }
    val Finger by lazy { icon("finger", 1.8f, "M6.500 6.200a8 8 0 0 1 13.300 6c0 1.700-.1 3.300-.4 4.800 M4.300 14.500c.3-1 .4-1.800.4-2.900 0-1.100.2-2.100.6-3 M8.200 19c.7-2 1-4.400 1-6.800a3 3 0 0 1 6 0c0 2.900-.4 5.600-1.200 8 M12.200 12.300c0 2.900-.5 5.700-1.500 8.200") }
    val Key by lazy { icon("key", 1.8f, "M4.500 15.500a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M11.400 12.700L19.500 4.500 M16 8l3 3") }
    val Find by lazy { icon("find", 2f, "M4.500 11a6.500 6.500 0 1 0 13 0a6.500 6.500 0 1 0-13 0 M16 16l4 4") }
    val Lock by lazy { icon("lock", 1.9f, "M7 11h10a1.500 1.500 0 0 1 1.500 1.500v6A1.500 1.500 0 0 1 17 20H7a1.500 1.500 0 0 1-1.500-1.500v-6A1.500 1.500 0 0 1 7 11z M8.500 11V7.500a3.500 3.500 0 0 1 7 0V11") }
    val Plus by lazy { icon("plus", 2.2f, "M12 5v14 M5 12h14") }
    val Pen by lazy { icon("pen", 2f, "M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z") }
    val Clock by lazy { icon("clock", 1.9f, "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0 M12 7.500V12l3 2") }
    val Settings by lazy { icon("settings", 1.8f, "M4 7h8 M18 7h2 M4 17h2 M12 17h8 M12 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0") }
}
