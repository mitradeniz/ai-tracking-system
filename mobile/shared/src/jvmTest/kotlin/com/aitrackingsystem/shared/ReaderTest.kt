package com.aitrackingsystem.shared

import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What is confirmed with the fingerprint is seen whole: in the dialog, or on a page before it. */
class ReaderTest {
    private val words = PersonWords("Permission for a command", "Example: SaaS landing page", "Your answer: Yes\nClaude A · T-04", "Do you want to proceed?\nnpm install --save-dev fake-clock", "Cancel")
    private val lines = Room.Lines
    private val line = Room.Line

    @Test
    fun onlyWhatIsShortGoesStraightToTheDialog() {
        assertTrue(words.fits(1f, lines))
        assertFalse(words.copy(text = "npm install ".repeat(20)).fits(1f, lines))
        assertFalse(words.copy(text = "a\nb\nc\nd\ne\nf").fits(1f, lines), "many short lines")
        assertFalse(words.copy(title = "Permission to run a command on it").fits(1f, lines))
        assertFalse(words.copy(subtitle = "The landing page of the meeting room on the second floor").fits(1f, lines))
        assertFalse(words.copy(subtitle = "Landing\npage").fits(1f, lines), "a second line is not shown there")
        // Larger type leaves less room; smaller type is not counted on. Capitals and wide scripts take more.
        assertFalse(words.fits(1.5f, lines))
        assertTrue(words.fits(0.8f, lines))
        assertFalse(words.copy(text = "x".repeat(200)).fits(0.8f, lines))
        assertTrue(words.copy(subtitle = "w".repeat(22)).fits(1f, lines))
        assertFalse(words.copy(subtitle = "W".repeat(26)).fits(1f, lines) || words.copy(subtitle = "着".repeat(20)).fits(1f, lines))
        // The app's own words are known to be short.
        assertTrue(words.copy(own = true).fits(2f, line))
    }

    /** A word that has no room any more goes to the next row whole: long words take more rows than their letters. */
    @Test
    fun rowsAreCountedWordByWord() {
        val word = "n".repeat(21)
        val alone = words.copy(lead = null)
        assertTrue(alone.copy(text = List(6) { word }.joinToString(" ")).fits(1f, lines))
        for (n in 7..12) assertFalse(alone.copy(text = List(n) { word }.joinToString(" ")).fits(1f, lines), "$n long words")
        assertTrue(alone.copy(text = "n".repeat(240)).fits(1f, lines))
        assertFalse(alone.copy(text = "n".repeat(241)).fits(1f, lines))
        // Whatever starts a new line on a screen counts as one.
        for (c in "\n\r\u000B\u000C\u0085\u2028\u2029") {
            assertTrue(alone.copy(text = List(6) { "a" }.joinToString("$c")).fits(1f, lines))
            assertFalse(alone.copy(text = List(7) { "a" }.joinToString("$c")).fits(1f, lines), "U+${c.code.toString(16)}")
            assertFalse(alone.copy(text = "a", subtitle = "a${c}b").fits(1f, lines))
        }
        assertFalse(alone.copy(text = " ".repeat(500) + "x").fits(1f, lines))
        assertFalse(alone.copy(text = "\t".repeat(60) + "x").fits(1f, lines))
    }

    /** Letters that are wider than they were counted, and scripts nobody measured, do not push the end of a text out of the dialog. */
    @Test
    fun wideLettersAreCountedOrReadOnThePage() {
        val alone = words.copy(lead = null)
        // Burmese, Malayalam, Arabic (one character is a sentence), cuneiform, an old Cyrillic letter, a letter with a mark of its own.
        for (c in listOf("\u102A", "\u0D10", "\uFDFD", "\u0628", "\uD808\uDC31", "\u052A", "e\u0301", "\u01C4", "\u2167")) {
            for (room in Room.entries) assertFalse(alone.copy(text = "x ${c}; rm -r build").fits(1f, room), c)
            assertFalse(alone.copy(title = c, text = "x").fits(1f, lines))
            assertFalse(alone.copy(subtitle = c, text = "x").fits(1f, lines))
        }
        // As wide as Android's own font has them, in "n": 40 fit into a row.
        for ((c, wide) in listOf("W" to 1.62, "m" to 1.6, "@" to 1.63, "\u0152" to 1.73, "\u0429" to 1.83, "\u039C" to 1.58, "\u7740" to 1.82, "\u011E" to 1.24)) {
            assertFalse(alone.copy(text = c.repeat((40 / wide).toInt() + 1)).fits(1f, line), "$c: one more than a row holds")
            assertTrue(alone.copy(text = c.repeat(12)).fits(1f, line), c)
        }
        for (s in listOf("Şu komutu çalıştırayım mı?", "Можно?", "Ναι;", "よろしいですか", "Ça va, “Zoë” – 3 €… \uD83D\uDC4D\uD83C\uDFFD")) assertTrue(alone.copy(text = s).fits(1f, lines), s)
    }

    /** It cuts without a sign, so a text at the edge is read on the page. "o" is among the letters that are wider than counted. */
    @Test
    fun android12sLinesAreNarrower() {
        val o = PersonWords("Remove", cancel = "Cancel")
        assertTrue(o.copy(subtitle = "o".repeat(33)).fits(1f, line) && o.copy(lead = "o".repeat(38)).fits(1f, line))
        assertFalse(o.copy(subtitle = "o".repeat(34)).fits(1f, line) || o.copy(lead = "o".repeat(39)).fits(1f, line))
        assertTrue(o.copy(subtitle = "o".repeat(36), lead = "o".repeat(40)).fits(1f, lines))
        val short = o.copy(subtitle = "o".repeat(60), lead = "o".repeat(60)).short("Read.", line)
        assertTrue(short.fits(1f, line) && short.subtitle!!.endsWith("…") && short.lead!!.endsWith("…"))
    }

    @Test
    fun whereTheDialogHasOneLineACommandIsReadFirst() {
        assertFalse(words.fits(1f, line), "Android 12 would show the answer and not the command")
        assertFalse(words.copy(text = null, lead = "Your answer: Yes\nThe chat with the long name · T-04").fits(1f, line))
        // A device's code alone has room.
        val device = PersonWords("Remove a computer", "Mac mini", "7K2M-Q9TX-4HWD-R3VN", null, "Cancel")
        assertTrue(device.fits(1f, line))
        assertEquals("7K2M-Q9TX-4HWD-R3VN", device.body(line))
        val short = words.short("You have read it.", line)
        assertEquals("Your answer: Yes · Claude A · T-04", short.body(line))
        assertTrue(short.fits(1f, line))
        val long = words.copy(lead = "Your answer: " + "y".repeat(90) + "\nClaude A · T-04").short("You have read it.", line)
        assertTrue(long.fits(1f, line) && long.body(line)!!.startsWith("Your answer: yyy") && long.body(line)!!.endsWith("…"))
    }

    @Test
    fun theAppsOwnWordsFitEverywhere() {
        val res = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "composeApp/src").exists() }, "composeApp/src/commonMain/composeResources")
        for (folder in listOf("values", "values-tr")) {
            val xml = File(res, "$folder/strings.xml").readText()
            val text = { name: String -> Regex("<string name=\"$name\">(.*?)</string>").find(xml)!!.groupValues[1].replace("%1\$s", "") }
            for (name in listOf("finger_set_up_text", "finger_sign_in_text")) assertTrue(PersonWords("t", null, null, text(name), "c").fits(1f, line), "$folder $name")
            val titles = listOf("finger_set_up", "finger_sign_in", "finger_turn_off", "finger_right", "finger_let_in", "finger_let_in_computer", "finger_take_out", "finger_take_out_computer", "finger_take_out_unknown", "finger_message", "finger_message_change", "access_title", "need_command", "need_network", "need_folder", "need_computer_use")
            for (name in titles) assertTrue(PersonWords(text(name), cancel = "c").fits(1f, line), "$folder $name")
        }
    }

    @Test
    fun aChangeOfAccessNamesTheNewOneFirst() {
        val res = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "composeApp/src").exists() }, "composeApp/src/commonMain/composeResources")
        for (folder in listOf("values", "values-tr")) {
            val xml = File(res, "$folder/strings.xml").readText()
            val text = { name: String -> Regex("<string name=\"$name\">(.*?)</string>").find(xml)!!.groupValues[1] }
            for (to in listOf("readonly", "edit", "full")) for (from in listOf("readonly", "edit", "full") - to) {
                val what = text("finger_access").replace("%1\$s", text("access_$to")).replace("%2\$s", text("access_$from"))
                val all = PersonWords(text("access_title"), "Landing page", "$what\n${"Long name ".repeat(9)}· claude-a", text("access_${to}_text") + "\n" + text("access_goes_on"), "c")
                for (room in Room.entries) {
                    // A long name is read on the page before; in the dialog it never takes the place of what is given.
                    assertFalse(all.fits(1f, room))
                    assertTrue(all.short("r", room).body(room)!!.startsWith(what), "$folder $room $what")
                }
                assertTrue(all.copy(lead = "$what\nClaude A · claude-a").fits(1f, lines), "$folder: a usual one is whole in the dialog: $what")
            }
        }
    }

    @Test
    fun theDialogAfterThePageSaysWhatCountsAndThatItWasRead() {
        val long = words.copy(subtitle = "s".repeat(90), lead = "Your answer: " + "y".repeat(90) + "\nClaude A · T-04", text = "t".repeat(900))
        val short = long.short("You have read it.", lines)
        assertEquals("You have read it.", short.text)
        val (answer, chat) = short.lead!!.lines()
        assertTrue(answer.startsWith("Your answer: yyy") && answer.endsWith("…"), "it is seen to be cut")
        assertEquals("Claude A · T-04", chat)
        assertTrue(short.subtitle!!.endsWith("…"))
        assertTrue(short.fits(1f, lines))
        assertEquals(words.lead, words.copy(text = "t".repeat(900)).short("r", lines).lead, "what fits is not cut")
    }

    @Test
    fun aMessageIsReadWholeAndTheDialogSaysHowItBegins() {
        fun message(text: String, images: String? = null) = PersonWords("Message to the manager", "Landing page", images, text, "Cancel", brief = listOfNotNull(images, "“${text.replace('\n', ' ')}”").joinToString("\n"))
        // Short: all of it is in the dialog itself.
        for (room in Room.entries) assertTrue(message("Merge T-04").fits(1f, room) && message("Merge T-04").body(room) == "Merge T-04")
        assertEquals("Images: 2\nMerge T-04", message("Merge T-04", "Images: 2").body(lines))
        val long = message("Merge T-04 and T-05.\n" + "Then look at the rest. ".repeat(40), "Images: 2")
        for (room in Room.entries) {
            assertFalse(long.fits(1f, room))
            val short = long.short("You have read it.", room)
            assertTrue(short.fits(1f, room))
            assertTrue(short.body(room)!!.startsWith("Images: 2" + (if (room == Room.Line) " · " else "\n") + "“Merge T-04 and"), short.body(room))
            assertTrue("…" in short.body(room)!!, "it is seen to be cut")
        }
    }

    @Test
    fun itWaitsUntilThePersonHasRead() = runBlocking {
        val reader = Reader()
        val on = async { reader.read(words) }
        assertEquals(words, withTimeout(5_000) { reader.page.first { it != null } })
        assertTrue(on.isActive)
        reader.goOn()
        on.await()
        assertNull(reader.page.value)
        val back = async { runCatching { reader.read(words) } }
        withTimeout(5_000) { reader.page.first { it != null } }
        reader.goBack()
        assertEquals(Say.NotConfirmed, assertFailsWith<NoticeException> { back.await().getOrThrow() }.say)
        assertNull(reader.page.value)
        // The model ends while it is open: the page goes with it.
        val ended = async { reader.read(words) }
        withTimeout(5_000) { reader.page.first { it != null } }
        ended.cancel()
        withTimeout(5_000) { reader.page.first { it == null } }
        Unit
    }

    @Test
    fun anAnswerSaysWhereAndToWhom() {
        val w = Waiting(id = "w", task = "T-04", kind = WaitingKind.Approval, agent = "claude-a", since = 0, question = "q", detail = "d", choices = listOf(Choice("Yes"), Choice("Approve", approve = true)), strong = true, need = Need.Network)
        val view = ProjectView("landing-page", "Landing page", BoardDoc(chats = listOf(BoardChat("claude-a", "Claude A"))))
        assertEquals(Confirm.Answer("Landing page", "Claude A", "T-04", Need.Network, "q", "d", "Yes"), view.confirm(w, w.choices[0]))
        assertNull(view.confirm(w, w.choices[1]).option)
        // Without a board the chat's id is still said.
        assertEquals("claude-a", view.copy(board = null).confirm(w, w.choices[0]).chat)
    }

    @Test
    fun nothingOfAQuestionIsLeftOut() {
        val w = Waiting(id = "w", task = "T-04", kind = WaitingKind.Decision, since = 0)
        assertEquals(listOf(Part.Question), w.parts(), "without the chat's words the app has a sentence of its own")
        for (kind in WaitingKind.entries) assertEquals(listOf(Part.Need, Part.Question, Part.Detail, Part.Note), w.copy(kind = kind, need = Need.Folder, question = "q", detail = "d", note = "n").parts())
    }

    @Test
    fun aNoteIsLeftOutOnlyWhenAllOfItWasAskedAlready() {
        val w = Waiting(id = "w", task = "T-04", kind = WaitingKind.Decision, since = 0, question = "Merge the form now, or wait for the server?", detail = "PR 12 is ready. Its checks are **green**, and it was tried on a phone.")
        for (note in listOf("Merge the form now, or wait for the server?", "T-04: merge the form now, or wait for the server", "PR 12 is ready.\nMerge the form now, or wait for the server?", "Its checks are green, and it was tried on a phone.", "it was tried on a phone"))
            assertEquals(note != "it was tried on a phone", Part.Note !in w.copy(note = note).parts(), note)
        // What the manager advises, one word more, or one that turns it around: shown.
        for (note in listOf("Merge", "Wait.", "Do not merge the form now, or wait for the server?", "Merge the form now, or wait for the server? I would wait.", "PR 12 is not ready.", "T-04", "…"))
            assertTrue(Part.Note in w.copy(note = note).parts(), note)
        assertTrue(Part.Note in w.copy(question = null, detail = null, note = "Look at it").parts())
    }

    @Test
    fun noOtherAppDrawsOverThisOne() {
        val app = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "androidApp/src").exists() }, "androidApp/src/main")
        assertTrue("android.permission.HIDE_OVERLAY_WINDOWS" in File(app, "AndroidManifest.xml").readText())
        val main = File(app, "kotlin/com/aitrackingsystem/app/MainActivity.kt").readText()
        assertTrue(main.indexOf("window.setHideOverlayWindows(true)") in 0..<main.indexOf("setContent {"), "before the first screen")
    }
}
