package com.aitrackingsystem.shared

/**
 * What the manager writes is Markdown. This takes it apart as the desktop does (packages/ui: Markdown.tsx):
 * headings, paragraphs, lists, quotes, code, tables, bold, italic, struck out, code in a line and links. What is
 * none of these stays as it was written. Written by hand and not with large patterns: those are slow on some texts,
 * and Android's know other letters than the ones the tests run with.
 */
sealed interface Block {
    /** "level" 1 to 6, as it was written. */
    data class Heading(val level: Int, val words: List<Span>) : Block

    /** Its line breaks are kept, as in a chat. */
    data class Paragraph(val words: List<Span>) : Block

    data class Code(val text: String) : Block

    data class Quote(val blocks: List<Block>) : Block

    /** A list and those inside it, one after the other. */
    data class Listing(val items: List<Item>) : Block

    /** Each row has as many cells as the head. */
    data class Table(val head: List<List<Span>>, val rows: List<List<List<Span>>>) : Block

    data object Rule : Block
}

/** "depth" is 0 for the outermost list. Without a "number" it stands behind a dot. */
data class Item(val depth: Int, val number: Int?, val words: List<Span>)

/** Words that look the same. "link" is where they lead, http(s) only. */
data class Span(val text: String, val bold: Boolean = false, val italic: Boolean = false, val struck: Boolean = false, val code: Boolean = false, val link: String? = null)

/** Deeper than this there is no room on a phone: a quote stays as it was written, a list goes no further in. */
private const val MAX_DEPTH = 3

/** With more it is no table that anyone reads. */
private const val MAX_COLUMNS = 12

fun marksOf(text: String): List<Block> = blocks(text.replace("\r\n", "\n").replace('\r', '\n').split("\n"), 0)

private val SPACES = Regex("""\s+""")

/** The words alone, on one line: for where there is no room for how they look, as in a notification. */
fun plainLine(text: String): String {
    fun said(words: List<Span>) = words.joinToString("") { it.text }
    fun said(b: Block): String = when (b) {
        is Block.Heading -> said(b.words)
        is Block.Paragraph -> said(b.words)
        is Block.Code -> b.text
        is Block.Quote -> b.blocks.joinToString(" ") { said(it) }
        is Block.Listing -> b.items.joinToString(" ") { said(it.words) }
        is Block.Table -> (b.head + b.rows.flatten()).joinToString(" ") { said(it) }
        Block.Rule -> ""
    }
    fun line(s: String) = s.replace(SPACES, " ").trim()
    // Of nothing but marks there would be nothing left.
    return line(marksOf(text).joinToString(" ") { said(it) }).ifEmpty { line(text) }
}

private class Line(val indent: Int, val number: Int?, var text: String)

private val LIST = Regex("""(\s*)([-*+]|[0-9]{1,3}[.)])\s+(.*)""")

/** The marks that open a block of code. What stands after them says the language, but closes nothing in the same line. */
private fun fence(line: String): String? {
    val rest = line.trimStart()
    val mark = rest.firstOrNull()?.takeIf { it == '`' || it == '~' } ?: return null
    val run = rest.takeWhile { it == mark }
    return run.takeIf { it.length >= 3 && (mark == '~' || '`' !in rest.substring(it.length)) }
}

private fun heading(line: String): Block.Heading? {
    val level = line.takeWhile { it == '#' }.length
    if (level !in 1..6 || line.getOrNull(level)?.isWhitespace() != true) return null
    val words = line.substring(level).trim()
    // Marks at its end close it, but the one of "C#" is its own.
    val open = words.trimEnd('#')
    return Block.Heading(level, spans(if (open.isEmpty() || open.last().isWhitespace()) open.trim() else words))
}

private fun rule(line: String) = line.filterNot { it.isWhitespace() }.let { l -> l.length >= 3 && l[0] in "-*_" && l.all { it == l[0] } }

private fun quote(line: String, depth: Int) = depth < MAX_DEPTH && line.trimStart().startsWith('>')

private fun cells(line: String) = line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

/** A row, and below it as many cells of nothing but lines. */
private fun table(lines: List<String>, i: Int): Boolean {
    val under = lines.getOrNull(i + 1) ?: return false
    if ('|' !in lines[i] || '-' !in under) return false
    val lined = cells(under)
    return lined.size <= MAX_COLUMNS && lined.size == cells(lines[i]).size && lined.all { c -> c.removePrefix(":").removeSuffix(":").let { l -> l.isNotEmpty() && l.all { it == '-' } } }
}

private fun blocks(lines: List<String>, depth: Int): List<Block> {
    val out = mutableListOf<Block>()
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val fence = fence(line)
        val heading = heading(line)
        when {
            line.isBlank() -> i++
            fence != null -> {
                val before = line.length - line.trimStart().length
                val body = mutableListOf<String>()
                i++
                while (i < lines.size && !lines[i].trim().startsWith(fence)) body += lines[i++].let { l -> l.drop(l.takeWhile { it.isWhitespace() }.length.coerceAtMost(before)) }
                i++
                if (body.any { it.isNotBlank() }) out += Block.Code(body.joinToString("\n"))
            }
            heading != null -> { out += heading; i++ }
            rule(line) -> { out += Block.Rule; i++ }
            table(lines, i) -> {
                val head = cells(line).map { spans(it) }
                val rows = mutableListOf<List<List<Span>>>()
                i += 2
                while (i < lines.size && '|' in lines[i]) cells(lines[i++]).let { row -> rows += head.indices.map { spans(row.getOrElse(it) { "" }) } }
                out += Block.Table(head, rows)
            }
            quote(line, depth) -> {
                val body = mutableListOf<String>()
                while (i < lines.size && quote(lines[i], depth)) body += lines[i++].trimStart().drop(1).removePrefix(" ")
                blocks(body, depth + 1).let { if (it.isNotEmpty()) out += Block.Quote(it) }
            }
            LIST.matches(line) -> {
                val items = mutableListOf<Line>()
                while (i < lines.size) {
                    val item = LIST.matchEntire(lines[i])
                    if (item != null && !rule(lines[i])) {
                        val (indent, mark, text) = item.destructured
                        items += Line(indent.replace("\t", "  ").length, mark.dropLast(1).toIntOrNull(), text)
                    } else if (lines[i].isNotBlank() && lines[i].takeWhile { it.isWhitespace() }.length >= 2 && fence(lines[i]) == null) {
                        // A wrapped line of the item above. Code under an item stands on its own.
                        items.last().text += "\n" + lines[i].trim()
                    } else break
                    i++
                }
                out += Block.Listing(mutableListOf<Item>().also { listed(items, 0, it) })
            }
            else -> {
                // Its first line is always taken: whatever it looks like, no other block has taken it.
                val body = mutableListOf(lines[i++])
                while (i < lines.size && lines[i].let { l -> l.isNotBlank() && !LIST.matches(l) && heading(l) == null && fence(l) == null && !rule(l) && !quote(l, depth) } && !table(lines, i)) body += lines[i++]
                out += Block.Paragraph(broken(body))
            }
        }
    }
    return out
}

/** Lists inside lists, by how far in they stand. A numbered one goes on from its first number, as Markdown has it. */
private fun listed(items: List<Line>, depth: Int, out: MutableList<Item>) {
    val first = items.first()
    var n = 0
    var count = 0
    while (n < items.size) {
        val item = items[n++]
        out += Item(depth.coerceAtMost(MAX_DEPTH), if (first.number != null && item.number != null) first.number + count else item.number, broken(item.text.split("\n")))
        count++
        val inside = items.subList(n, items.size).takeWhile { it.indent > first.indent }
        if (inside.isNotEmpty()) listed(inside, depth + 1, out)
        n += inside.size
    }
}

/** Marks open and close in one line. */
private fun broken(lines: List<String>): List<Span> = joined(lines.flatMapIndexed { i, l -> (if (i > 0) listOf(Span("\n")) else emptyList()) + spans(l.trim()) })

private fun joined(all: List<Span>): List<Span> = all.fold(mutableListOf()) { out, s ->
    val last = out.lastOrNull()
    if (last != null && last.copy(text = "") == s.copy(text = "")) out[out.lastIndex] = s.copy(text = last.text + s.text) else out += s
    out
}

private val LINK = Regex("""\[([^\]]+)\]\((https?://[^\s)]+)\)""")
private val ADDRESS = Regex("""https?://[^\s<>()]*[^\s<>().,;:!?'"`]""")

private class Found(val end: Int, val spans: List<Span>)

private fun spans(text: String, now: Span = Span("")): List<Span> {
    val out = mutableListOf<Span>()
    var i = 0
    while (i < text.length) {
        val found = markAt(text, i, now)
        // Marks for code that nothing closes stay together: a part of them opens nothing.
        val end = found?.end ?: (i + if (text[i] == '`') runAt(text, i) else 1)
        out += found?.spans ?: listOf(now.copy(text = text.substring(i, end)))
        i = end
    }
    return joined(out)
}

private fun runAt(text: String, i: Int): Int {
    var end = i
    while (end < text.length && text[end] == text[i]) end++
    return end - i
}

private fun markAt(text: String, i: Int, now: Span): Found? = when (text[i]) {
    '`' -> code(text, i, now)
    '*', '_' -> if (text.getOrNull(i + 1) == text[i]) pair(text, i, words = text[i] == '_', now.copy(bold = true)) else italic(text, i, now)
    '~' -> pair(text, i, words = false, now.copy(struck = true))
    '[' -> if (now.link != null) null else LINK.matchAt(text, i)?.let { Found(it.range.last + 1, spans(it.groupValues[1], now.copy(link = it.groupValues[2]))) }
    'h' -> if (now.link != null) null else ADDRESS.matchAt(text, i)?.let { Found(it.range.last + 1, listOf(now.copy(text = it.value, link = it.value))) }
    else -> null
}

/** The computer shortens long texts and ends them so. A mark that was open there goes on to the end: what would close it is gone. */
private fun cut(text: String) = text.endsWith('…')

/** Closed by as many marks as opened it. */
private fun code(text: String, i: Int, now: Span): Found? {
    val run = runAt(text, i)
    var at = text.indexOf('`', i + run)
    while (at >= 0) {
        val other = runAt(text, at)
        if (other == run) {
            val inside = text.substring(i + run, at)
            // One space on each side is for code that begins or ends with such a mark.
            val bare = if (inside.length > 2 && inside.first() == ' ' && inside.last() == ' ' && inside.isNotBlank()) inside.substring(1, inside.length - 1) else inside
            return Found(at + run, listOf(now.copy(text = bare, code = true)))
        }
        at = text.indexOf('`', at + other)
    }
    return if (run < 3 && cut(text)) text.substring(i + run).let { Found(text.length, listOf(now.copy(text = it, code = true))) } else null
}

private fun ofWord(c: Char?) = c != null && (c.isLetterOrDigit() || c == '_')

/** Two marks on each side, not beside a space: "2 ** 3 ** 4" is none. "words": not in the middle of a word, as names have such marks too. */
private fun pair(text: String, i: Int, words: Boolean, now: Span): Found? {
    val mark = text[i]
    if (text.getOrNull(i + 1) != mark) return null
    val end = text.indexOf(mark, i + 2)
    if (end < 0 && cut(text) && !text[i + 2].isWhitespace() && !(words && ofWord(text.getOrNull(i - 1)))) return Found(text.length, spans(text.substring(i + 2), now))
    if (end <= i + 2 || text.getOrNull(end + 1) != mark) return null
    if (text[i + 2].isWhitespace() || text[end - 1].isWhitespace()) return null
    if (words && (ofWord(text.getOrNull(i - 1)) || ofWord(text.getOrNull(end + 2)))) return null
    return Found(end + 2, spans(text.substring(i + 2, end), now))
}

/** One mark on each side, not in the middle of a word and not beside a space: "2 * 3 * 4" and "a_b_c" are none. */
private fun italic(text: String, i: Int, now: Span): Found? {
    val mark = text[i]
    fun closed(c: Char?) = ofWord(c) || c == mark
    if (closed(text.getOrNull(i - 1)) || text.getOrNull(i + 1)?.isWhitespace() != false) return null
    val end = text.indexOf(mark, i + 1)
    if (end <= i + 1 || text[end - 1].isWhitespace() || closed(text.getOrNull(end + 1))) return null
    return Found(end + 1, spans(text.substring(i + 1, end), now.copy(italic = true)))
}
