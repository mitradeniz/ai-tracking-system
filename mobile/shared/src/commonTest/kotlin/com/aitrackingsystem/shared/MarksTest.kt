package com.aitrackingsystem.shared

import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlin.time.measureTime

class MarksTest {
    private fun words(text: String) = (marksOf(text).single() as Block.Paragraph).words
    private fun p(vararg s: Span) = Block.Paragraph(s.toList())
    private fun list(text: String) = (marksOf(text).single() as Block.Listing).items.map { Triple(it.depth, it.number, it.words.joinToString("") { w -> w.text }) }

    @Test
    fun wordsAreBoldItalicStruckOrCode() {
        assertEquals(
            listOf(Span("The "), Span("task", bold = true), Span(" is "), Span("almost", italic = true), Span(" "), Span("not", struck = true), Span(" done: "), Span("npm ci", code = true), Span(".")),
            words("The **task** is *almost* ~~not~~ done: `npm ci`."),
        )
        assertEquals(listOf(Span("a", bold = true), Span(" "), Span("b", italic = true)), words("__a__ _b_"))
        assertEquals(listOf(Span("run ", bold = true), Span("npm ci", bold = true, code = true)), words("**run `npm ci`**"))
        // As Turkish writes it, with an ending behind the name.
        assertEquals(listOf(Span("ATS-57", bold = true), Span("'yi bitirdi")), words("**ATS-57**'yi bitirdi"))
        assertEquals(listOf(Span("a `b` c", code = true)), words("`` a `b` c ``"))
    }

    @Test
    fun whatIsNoMarkStays() {
        for (t in listOf("2 * 3 * 4", "a_b_c and x__init__y", "şu_dosya_adı", "**open", "`open", "2 ** 3 ** 4", "``` a ` b", "[x](javascript:alert)", "[x]", "#5 is open", "#", "a | b", "~x~", "1.5 hours", "<b>x</b>"))
            assertEquals(listOf(p(Span(t))), marksOf(t), t)
    }

    /** Long texts come shortened, and the cut takes the closing marks with it. */
    @Test
    fun whatWasCutGoesOnToItsEnd() {
        assertEquals(listOf(Span("Next: "), Span("the price ta…", bold = true)), words("Next: **the price ta…"))
        assertEquals(listOf(Span("Run "), Span("npm run te…", code = true)), words("Run `npm run te…"))
        assertEquals(listOf(Block.Code("npm ci\nnpm run te…")), marksOf("```sh\nnpm ci\nnpm run te…"))
        assertEquals(listOf(Triple(0, null, "one"), Triple(0, null, "tw…")), list("- one\n- tw…"))
        for (t in listOf("2 ** 3 …", "Nothing open here…", "**not cut")) assertEquals(listOf(p(Span(t))), marksOf(t), t)
    }

    @Test
    fun linksLeadToTheWebOnly() {
        assertEquals(listOf(Span("See "), Span("the PR", link = "https://example.com/1"), Span(" and "), Span("https://example.com/a", link = "https://example.com/a"), Span(".")), words("See [the PR](https://example.com/1) and https://example.com/a."))
        assertTrue(words("[x](file:///etc) [y](intent://z)").all { it.link == null })
        // One link holds no other.
        assertEquals(listOf(Span("https://a.example", link = "https://b.example")), words("[https://a.example](https://b.example)"))
    }

    @Test
    fun headingsParagraphsAndLines() {
        assertEquals(
            listOf(Block.Heading(2, listOf(Span("Done"))), p(Span("One\ntwo")), p(Span("three")), Block.Rule, Block.Heading(1, listOf(Span("Use C#")))),
            marksOf("## Done ##\r\nOne\r\ntwo\n\nthree\n---\n# Use C#"),
        )
    }

    @Test
    fun listsKeepTheirDepthAndNumbers() {
        assertEquals(listOf(Triple(0, null, "a"), Triple(1, null, "b\nmore"), Triple(1, null, "c"), Triple(0, null, "d")), list("- a\n  - b\n    more\n  - c\n* d"))
        assertEquals(listOf(Triple(0, 3, "x"), Triple(1, null, "y"), Triple(0, 4, "z")), list("3. x\n   - y\n3. z"))
        // With an empty line between them each goes on with its number.
        assertEquals(listOf(1, 2), marksOf("1. a\n\n2. b").map { (it as Block.Listing).items.single().number })
        assertEquals(3, list((0..9).joinToString("\n") { "  ".repeat(it) + "- x" }).maxOf { it.first })
    }

    @Test
    fun codeKeepsItsLinesAndMarks() {
        assertEquals(listOf(p(Span("so")), Block.Code("a **b**\n  - c"), p(Span("end"))), marksOf("so\n```ts title=x\na **b**\n  - c\n```\nend"))
        // One that is cut off before it closes.
        assertEquals(listOf(Block.Code("npm ci")), marksOf("```\nnpm ci"))
        // Under an item of a list, and the list goes on.
        assertEquals(
            listOf(Block.Listing(listOf(Item(0, 1, listOf(Span("Run:"))))), Block.Code("npm ci\n  x"), Block.Listing(listOf(Item(0, 2, listOf(Span("Look")))))),
            marksOf("1. Run:\n   ```sh\n   npm ci\n     x\n   ```\n2. Look"),
        )
        assertEquals(listOf(p(Span("npm test", code = true), Span(" passed"))), marksOf("```npm test``` passed"))
    }

    @Test
    fun quotesHoldOtherBlocks() {
        assertEquals(listOf(Block.Quote(listOf(p(Span("Is "), Span("it", bold = true), Span("?")), Block.Listing(listOf(Item(0, null, listOf(Span("yes")))))))), marksOf("> Is **it**?\n> - yes"))
    }

    @Test
    fun tablesHaveAsManyCellsAsTheirHead() {
        val t = marksOf("| Task | State |\n|---|:-:|\n| **A** | done |\n| B |\nafter")
        assertEquals(Block.Table(listOf(listOf(Span("Task")), listOf(Span("State"))), listOf(listOf(listOf(Span("A", bold = true)), listOf(Span("done"))), listOf(listOf(Span("B")), emptyList()))), t[0])
        assertEquals(p(Span("after")), t[1])
    }

    @Test
    fun onOneLineOnlyTheWordsAreLeft() {
        for ((written, line) in listOf(
            "Red **or** `blue.css`?" to "Red or blue.css?",
            "## Now\n- **T-1** needs `npm ci`\n  first\n1. yes\n> [here](https://a.b)" to "Now T-1 needs npm ci first yes here",
            "| Task | State |\n|---|---|\n| **A** | done |\n\n---\n```sh\nnpm  test\n```" to "Task State A done npm test",
            "Cut in **the for…" to "Cut in the for…",
            "2 * 3 * 4 and a_b_c" to "2 * 3 * 4 and a_b_c",
            " Plain\r\nwords " to "Plain words",
            "***" to "***", "" to "",
        )) assertEquals(line, plainLine(written), written)
    }

    /** Whatever comes, it ends, soon, and no word is lost. */
    @Test
    fun anyTextEnds() {
        fun said(b: Block): String = when (b) {
            is Block.Heading -> b.words.joinToString("") { it.text }
            is Block.Paragraph -> b.words.joinToString("") { it.text }
            is Block.Code -> b.text
            is Block.Quote -> b.blocks.joinToString("") { said(it) }
            is Block.Listing -> b.items.joinToString("") { i -> i.words.joinToString("") { it.text } }
            is Block.Table -> (b.head + b.rows.flatten()).joinToString("") { c -> c.joinToString("") { it.text } }
            Block.Rule -> ""
        }
        val parts = listOf("*", "**", "_", "`", "```", "~~~", "~~", "#", "# ", "> ", ">", "- ", "1. ", "|", "|-|", "--", "\n", "\n", "  ", " ", "[", "](https://a.b)", "https://a.b", "\t", "x", "x")
        val dice = Random(57)
        val took = measureTime {
            repeat(4000) {
                val text = List(dice.nextInt(1, 40)) { parts[dice.nextInt(parts.size)] }.joinToString("")
                val all = marksOf(text)
                // A fence says its language and a short row leaves cells out: only texts without them keep every word.
                if ("``" !in text && "~~" !in text && "|" !in text && "](" !in text) assertEquals(text.count { it == 'x' }, all.sumOf { b -> said(b).count { it == 'x' } }, text)
            }
            for (part in parts) marksOf("x$part".repeat(4000 / (part.length + 1)))
            for (part in parts) marksOf(part.repeat(4000 / part.length))
            marksOf("x" + "`".repeat(4000)); marksOf((0..80).joinToString("\n") { " ".repeat(it) + "- x" })
        }
        assertTrue(took < 20.seconds, "$took")
    }
}
