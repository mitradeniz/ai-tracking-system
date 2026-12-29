package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.shared.Block
import com.aitrackingsystem.shared.Item
import com.aitrackingsystem.shared.Span
import com.aitrackingsystem.shared.marksOf

/** Each letter of code by itself: this font draws "--" as one line. */
internal const val PLAIN = "\"liga\" 0, \"calt\" 0"

/** What the manager or a chat wrote, with its headings, bold words, lists, quotes, code, tables and links (marksOf). */
@Composable
fun Marked(text: String, modifier: Modifier = Modifier, color: Color = Look.current.colors.text, fontSize: TextUnit = TextUnit.Unspecified) =
    ProvideTextStyle(TextStyle(fontSize = fontSize)) { Blocks(remember(text) { marksOf(text) }, color, modifier) }

@Composable
private fun Blocks(blocks: List<Block>, color: Color, modifier: Modifier = Modifier): Unit = Column(modifier, Arrangement.spacedBy(10.dp)) {
    val c = Look.current.colors
    for (b in blocks) when (b) {
        is Block.Heading -> Text(styled(b.words), Modifier.semantics { heading() }, color = c.strong, fontSize = if (b.level < 3) 18.sp else 16.sp, fontWeight = FontWeight.Bold, lineHeight = 1.3.em)
        is Block.Paragraph -> Text(styled(b.words), color = color)
        is Block.Code -> Aside { Text(b.text, Modifier.padding(horizontal = 12.dp, vertical = 10.dp), color = c.strong, fontFamily = monoFont(), fontSize = 13.sp, lineHeight = 1.45.em, softWrap = false, style = LocalTextStyle.current.copy(fontFeatureSettings = PLAIN)) }
        is Block.Quote -> Blocks(b.blocks, c.soft, Modifier.drawBehind {
            val wide = 3.dp.toPx()
            drawLine(c.line, Offset(wide / 2, 0f), Offset(wide / 2, size.height), wide)
        }.padding(start = 14.dp))
        is Block.Listing -> Column(verticalArrangement = Arrangement.spacedBy(5.dp)) { for (i in b.items) Point(i, color) }
        is Block.Table -> Aside { Cells(b, color) }
        Block.Rule -> HorizontalDivider(color = c.line)
    }
}

/** Read out as one: the number, then the words. */
@Composable
private fun Point(item: Item, color: Color) = Row(Modifier.padding(start = 16.dp * item.depth).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(8.dp)) {
    if (item.number == null) Text("•", Modifier.widthIn(min = 12.dp).clearAndSetSemantics {}, color = Look.current.colors.soft)
    else Text("${item.number}.", Modifier.widthIn(min = 12.dp), color = Look.current.colors.soft)
    Text(styled(item.words), Modifier.weight(1f), color = color)
}

/**
 * A surface of its own for what keeps its width: it moves sideways in it, and the screen does not. An arrow says that
 * there is more: where a column ends at the edge, nothing else would.
 */
@Composable
private fun Aside(content: @Composable () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(8.dp)
    val scroll = rememberScrollState()
    Box(Modifier.clip(shape).background(c.panel).border(1.dp, c.line, shape)) {
        Box(Modifier.horizontalScroll(scroll)) { content() }
        if (scroll.canScrollForward) Box(Modifier.matchParentSize(), Alignment.CenterEnd) {
            Box(Modifier.fillMaxHeight().width(40.dp).background(Brush.horizontalGradient(0f to c.panel.copy(alpha = 0f), 0.6f to c.panel)).padding(end = 6.dp), Alignment.CenterEnd) {
                Icon(Icons.Right, null, Modifier.size(16.dp), tint = c.strong)
            }
        }
    }
}

/** Each column is as wide as its widest cell, up to a width at which long cells break into lines. */
@Composable
private fun Cells(table: Block.Table, color: Color) {
    val c = Look.current.colors
    val columns = table.head.size
    val rows = listOf(table.head) + table.rows
    Layout({
        rows.forEachIndexed { r, row ->
            for (cell in row) Text(styled(cell), Modifier.padding(horizontal = 10.dp, vertical = 7.dp), color = if (r == 0) c.strong else color, fontSize = 14.sp, fontWeight = if (r == 0) FontWeight.Bold else null, lineHeight = 1.35.em)
        }
        for (r in 1 until rows.size) HorizontalDivider(color = c.line)
    }) { all, _ ->
        val cells = all.take(rows.size * columns)
        val most = 190.sp.roundToPx()
        val wide = List(columns) { x -> rows.indices.maxOf { cells[it * columns + x].maxIntrinsicWidth(Constraints.Infinity) }.coerceAtMost(most) }
        val placed = cells.mapIndexed { i, m -> m.measure(Constraints.fixedWidth(wide[i % columns])) }.chunked(columns)
        val high = placed.map { row -> row.maxOf { it.height } }
        val lines = all.drop(cells.size).map { it.measure(Constraints.fixedWidth(wide.sum())) }
        layout(wide.sum(), high.sum()) {
            var y = 0
            placed.forEachIndexed { r, row ->
                if (r > 0) lines[r - 1].place(0, y)
                var x = 0
                row.forEachIndexed { i, p -> p.place(x, y); x += wide[i] }
                y += high[r]
            }
        }
    }
}

@Composable
private fun styled(words: List<Span>): AnnotatedString {
    val c = Look.current.colors
    val mono = monoFont()
    return remember(words, c, mono) {
        buildAnnotatedString {
            for (w in words) {
                val style = SpanStyle(
                    color = if (w.bold || w.code) c.strong else Color.Unspecified,
                    fontWeight = if (w.bold) FontWeight.Bold else null,
                    fontStyle = if (w.italic) FontStyle.Italic else null,
                    fontFamily = if (w.code) mono else null,
                    fontFeatureSettings = if (w.code) PLAIN else null,
                    fontSize = if (w.code) 0.9.em else TextUnit.Unspecified,
                    background = if (w.code) c.mine else Color.Unspecified,
                    textDecoration = if (w.struck) TextDecoration.LineThrough else null,
                )
                val link = w.link
                if (link == null) withStyle(style) { append(w.text) }
                else withLink(LinkAnnotation.Url(link, TextLinkStyles(SpanStyle(color = c.strong, textDecoration = TextDecoration.Underline)))) { withStyle(style) { append(w.text) } }
            }
        }
    }
}
