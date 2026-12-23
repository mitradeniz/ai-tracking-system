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
    private val words = PersonWords("Permission to run a command", "Example: SaaS landing page", "Claude A · T-04\nYour answer: Yes", "Claude asks to run a command\nnpm install --save-dev fake-clock", "Cancel")

    @Test
    fun onlyWhatIsShortGoesStraightToTheDialog() {
        assertTrue(words.fits(1f))
        assertFalse(words.copy(text = "npm install ".repeat(20)).fits(1f))
        assertFalse(words.copy(text = "a\nb\nc\nd\ne\nf").fits(1f), "many short lines")
        assertFalse(words.copy(title = "Permission to run a command on it").fits(1f))
        assertFalse(words.copy(subtitle = "The landing page of the meeting room on the second floor").fits(1f))
        assertFalse(words.copy(subtitle = "Landing\npage").fits(1f), "a second line is not shown there")
        // Larger type leaves less room; smaller type is not counted on.
        assertFalse(words.fits(1.5f))
        assertEquals(words.fits(1f), words.fits(0.8f))
        assertFalse(words.copy(text = "x".repeat(200)).fits(0.8f))
        // The app's own words are known to be short.
        assertTrue(words.copy(own = true).fits(2f))
    }

    @Test
    fun theDialogAfterThePageSaysWhatCountsAndThatItWasRead() {
        val long = words.copy(subtitle = "s".repeat(90), lead = "Claude A · T-04\nYour answer: " + "y".repeat(90), text = "t".repeat(900))
        val short = long.short("You have read it.")
        assertEquals("You have read it.", short.text)
        assertTrue(short.lead!!.startsWith("Claude A · T-04\nYour answer: yyy") && short.lead!!.endsWith("…"), "it is seen to be cut")
        assertTrue(short.subtitle!!.endsWith("…"))
        assertTrue(short.fits(1f))
        assertEquals(words.lead, words.copy(text = "t".repeat(900)).short("r").lead, "what fits is not cut")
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
        val view = ProjectView("landing-page", "Landing page", BoardDoc(chats = mapOf("claude-a" to "Claude A")))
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
    fun noOtherAppDrawsOverThisOne() {
        val app = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "androidApp/src").exists() }, "androidApp/src/main")
        assertTrue("android.permission.HIDE_OVERLAY_WINDOWS" in File(app, "AndroidManifest.xml").readText())
        val main = File(app, "kotlin/com/aitrackingsystem/app/MainActivity.kt").readText()
        assertTrue(main.indexOf("window.setHideOverlayWindows(true)") in 0..<main.indexOf("setContent {"), "before the first screen")
    }
}
