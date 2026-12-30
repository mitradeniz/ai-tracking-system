package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The board and the task commands on the examples that the computers' tests read too: protocol/vectors/phone.json. */
class BoardTest {
    private val v = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/phone.json").exists() }, "protocol/vectors/phone.json").readText()).jsonObject
    private val board = assertNotNull(readBoard(v.getValue("board")))
    private fun waits(task: String) = board.waiting!!.single { it.task == task }
    private fun task(id: String) = board.tasks.single { it.id == id }

    @Test
    fun readsEveryField() {
        assertEquals(v.getValue("board").jsonObject.getValue("tasks").jsonArray.size, board.tasks.size)
        assertEquals(6, board.waiting?.size)
        assertEquals("Codex A", board.chat("codex-a"))
        assertEquals("somebody", board.chat("somebody"), "a chat without a name goes by its id")
        assertFalse(board.newer)
        val t = task("T-06")
        assertEquals(setOf("task.answer", "task.reply", "task.handBack", "task.show", "task.later", "task.stop"), t.can)
        assertEquals("needs_you", t.shown)
        assertEquals(listOf("T-05", "T-06"), task("T-07").waitsFor)
        assertEquals(Later("2026-01-16T06:00:00.000Z", "person", "With the client on the call"), task("T-09").later)
        assertEquals("d_-sxyiIdb8qMCLU2KbNMK4A", task("T-12").computer)
        assertEquals(listOf(AwayWait(AwayWhy.Off, "MacBook Air"), AwayWait(AwayWhy.Limit, "Mac Studio", 1768474800000), AwayWait(AwayWhy.Main)), task("T-14").away)
        assertTrue(board.tasks.filter { it.id != "T-14" }.all { it.away.isEmpty() })
        val w = waits("T-06")
        assertEquals(WaitingKind.Decision, w.kind)
        assertEquals(listOf(Choice("Kırmızı", recommended = true), Choice("Turuncu")), w.choices)
        assertTrue(w.text && !w.strong)
        assertEquals(1768468080000, w.since)
        assertEquals(listOf(Choice("Approve", approve = true)), waits("T-10").choices)
        assertEquals(Need.Command, waits("T-05").need)
        assertTrue(waits("T-05").strong)
        assertEquals(listOf(WaitingKind.SignIn, WaitingKind.Failed, WaitingKind.Review, WaitingKind.Approval, WaitingKind.Decision, WaitingKind.Decision), board.waiting!!.map { it.kind })
    }

    @Test
    fun knowsEveryReasonToWaitForAnotherComputer() {
        assertEquals(v.getValue("awayWhy").jsonArray.map { it.jsonPrimitive.content }, AwayWhy.entries.map { it.wire })
    }

    @Test
    fun aReasonItCannotReadDoesNotTakeTheTaskWithIt() {
        fun away(value: String) = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[{"id":"A","title":"a","status":"ready","away":$value}]}"""))!!.tasks.single().away
        assertEquals(listOf(AwayWait(null, "Mac Studio")), away("""[{"why":"asleep","name":"Mac Studio","until":"soon"}]"""))
        assertEquals(listOf(AwayWait(null), AwayWait(AwayWhy.Off)), away("""[{},7,null,"off",{"why":"off","name":7,"until":7}]"""))
        for (none in listOf("null", "7", "\"off\"", "{}", "[]")) assertEquals(emptyList(), away(none), none)
    }

    private fun read(fields: String) = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[{"id":"A","title":"a","status":"in_progress"$fields}]}"""))!!.tasks.single()

    @Test
    fun readsThatATaskIsWithThePerson() {
        fun with(value: String) = read(""","withPerson":$value""").withPerson
        val since = 1768468080000
        assertEquals(WithPerson("claude-a", since), with("""{"agent":"claude-a","since":"2026-01-15T09:08:00.000Z"}"""))
        assertEquals(WithPerson("claude-a", since, kept = true), with("""{"agent":"claude-a","since":"2026-01-15T09:08:00.000Z","kept":true}"""))
        assertEquals(WithPerson("claude-a", since), with("""{"agent":"claude-a","since":"2026-01-15T09:08:00.000Z","kept":"true"}"""))
        assertEquals(WithPerson("claude-a"), with("""{"agent":"claude-a","since":"1970-01-01T00:00:00.000Z"}"""), "the computer does not know since when")
        // What cannot be read leaves the task as it is without it.
        for (none in listOf("null", "7", "\"claude-a\"", "[]", "{}", """{"agent":"claude-a"}""", """{"agent":"claude-a","since":"soon"}""", """{"agent":7,"since":"2026-01-15T09:08:00.000Z"}""")) {
            assertEquals(read(""), read(""","withPerson":$none"""), none)
        }
    }

    @Test
    fun readsWhatItsChatWaitsForAndUntilWhen() {
        fun watch(value: String) = read(""","watching":$value""").watching
        val until = 1768468080000
        assertEquals(Watching("CI of the pull request", until), watch("""{"what":"CI of the pull request","until":"2026-01-15T09:08:00.000Z"}"""))
        assertEquals(Watching("CI"), watch("""{"what":"CI"}"""))
        assertEquals(Watching("CI"), watch("""{"what":"CI","until":"soon"}"""), "as packages/core/src/phone.ts reads it")
        assertEquals(Watching(null), watch("""{"what":"what it started"}"""), "the computer's own words for a chat that did not say")
        assertTrue("|| \"what it started\";" in File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "packages/server").exists() }, "packages/server/src/cloud/board.ts").readText())
        for (none in listOf("null", "7", "\"CI\"", "[]", "{}", """{"what":7}""", """{"what":""}""", """{"until":"2026-01-15T09:08:00.000Z"}""")) assertEquals(read(""), read(""","watching":$none"""), none)
        assertTrue(Watching("CI", until).still(until - 1) && Watching("CI").still(until))
        assertFalse(Watching("CI", until).still(until))
    }

    @Test
    fun readsWhatAFinishedTaskLeftOpen() {
        val asks = listOf(LeftAsk("Yazı tipi hangisi olsun?", "İkisi de lisanslı. Inter daha sakin, Space Grotesk daha dikkat çekici."), LeftAsk(null, "npx playwright install"))
        assertEquals(mapOf("T-02" to LeftOpen(1), "T-03" to LeftOpen(3, asks)), board.tasks.filter { it.leftOpen != null }.associate { it.id to it.leftOpen })
        assertEquals(listOf("T-03"), doneAsking(board.tasks).map { it.id })
        // An older computer does not say it. Nothing else is different: not the ring, the numbers, nor what waits for the person.
        val older = board.copy(tasks = board.tasks.map { it.copy(leftOpen = null) })
        assertEquals(ringOf(older.tasks, older.needsPerson.orEmpty()), ringOf(board.tasks, board.needsPerson.orEmpty()))
        assertEquals(progressOf(older.tasks, older.needsPerson.orEmpty()), progressOf(board.tasks, board.needsPerson.orEmpty()))
        assertEquals(RingPart.Done, partOf(task("T-03"), board.needsPerson.orEmpty()))
        assertFalse("T-03" in board.needsPerson.orEmpty())
        assertEquals(emptyList(), doneAsking(older.tasks))
        // What cannot be read leaves the task as it is without it; on a task that is not done it says nothing.
        fun left(value: String, status: String = "done") = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[{"id":"A","title":"a","status":"$status","leftOpen":$value}]}"""))!!.tasks.single().leftOpen
        for (none in listOf("null", "7", "\"2\"", "[]", "{}", """{"n":0}""", """{"n":-1}""", """{"n":"2"}""", """{"n":1.5}""")) assertNull(left(none), none)
        assertEquals(LeftOpen(2), left("""{"n":2,"asks":"many"}"""))
        assertEquals(LeftOpen(2, listOf(LeftAsk("Now?"))), left("""{"n":2,"asks":[7,{"question":"No\u200Bw?","detail":""}]}"""))
        assertNull(left("""{"n":2}""", "blocked"))
    }

    @Test
    fun saysWhatEachChatMayDo() {
        assertEquals(
            listOf(
                BoardChat("claude-a", "Claude A", Access.Edit, changes = true),
                BoardChat("codex-a", "Codex A", Access.Full, changes = true),
                BoardChat("codex-b", "Codex B", without = NoAccess.Custom),
                BoardChat("claude-b", "Claude B", without = NoAccess.Elsewhere),
                BoardChat("claude-c", "Claude C", without = NoAccess.Manual),
            ),
            board.chats,
        )
        // From an older computer, and one that is off there: the names, and nothing to change.
        fun chats(all: String) = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[],"chats":$all}"""))!!.chats
        assertEquals(listOf(BoardChat("a", "A")), chats("""[{"id":"a","name":"A"}]"""))
        assertEquals(listOf(BoardChat("a", "A", Access.Edit)), chats("""[{"id":"a","name":"A","access":"edit"}]"""))
        // A level it does not know, one that has no effect, an id no command could name: nothing is offered.
        for (no in listOf(""""access":"dream"""", """"access":7""", """"runs":"manual"""", """"access":"full","runs":"custom"""", """"access":"full","runs":"elsewhere"""", """"x":1""")) {
            assertFalse(chats("""[{"id":"a","name":"A",$no,"can":["access.set"]}]""").single().changes, no)
        }
        assertFalse(chats("""[{"id":"../a","name":"A","access":"edit","can":["access.set"]}]""").single().changes)
        assertEquals(listOf("A"), chats("""[{"id":"a","name":"A"},7,{"id":"a","name":"another"},{"name":"no id"}]""").map { it.name }.filter { it != "no id" })
    }

    @Test
    fun writesTheChangeOfAnAccess() {
        val examples = v.getValue("access").jsonObject.getValue("commands").jsonArray.map { it.jsonObject.getValue("body").jsonObject }
        assertEquals(examples.map { it.getValue("args") }, Access.entries.map { TaskArgs.access("claude-a", it) })
        assertEquals(setOf("access.set"), examples.map { it.getValue("action").jsonPrimitive.content }.toSet())
    }

    @Test
    fun aChatIsCalledByItsNameAndItsId() {
        assertEquals("Claude A · claude-a", BoardChat("claude-a", "Claude A").called())
        assertEquals("claude-a", BoardChat("claude-a", "claude-a").called())
        // Nothing in a name that cannot be seen, turns the line around or starts another one.
        assertEquals("Claude A x · claude-a", BoardChat("claude-a", "\u202EClaude\u200B A\nx").called())
        assertEquals("claude-a", BoardChat("claude-a", "\u200B").called())
    }

    @Test
    fun theRingFollowsWhatTheComputerShows() {
        val ring = board.tasks.zip(ringOf(board.tasks, board.needsPerson.orEmpty())).associate { (t, p) -> t.id to p }
        assertEquals(setOf("T-04", "T-05", "T-06", "T-10", "T-11", "T-12"), ring.filterValues { it == RingPart.You }.keys)
        assertEquals(RingPart.Wait, ring["T-13"], "blocked, but only until another task is done")
        assertEquals(RingPart.Run, partOf(task("T-12")), "watched, when nothing of it waits")
    }

    /** "counts" is what the desktop app shows; the phone counts by itself, and has to come to the same. */
    @Test
    fun theProgressIsTheOneOfTheDesktop() {
        var seen = 0
        for ((name, doc) in v) {
            val b = readBoard(doc) ?: continue
            val counts = ((doc as? JsonObject)?.get("counts") as? JsonObject)?.mapValues { it.value.jsonPrimitive.int } ?: continue
            val p = progressOf(b.tasks, b.needsPerson.orEmpty())
            if (counts["total"] != b.tasks.size) continue
            assertEquals((counts["done"] ?: 0) to counts["total"], p.done to p.total, name)
            seen++
        }
        assertTrue(seen >= 2, "$seen boards")
    }

    @Test
    fun anOlderComputerCannotTell() {
        val old = assertNotNull(readBoard(v.getValue("older")))
        assertNull(old.waiting)
        assertNull(old.needsPerson)
        assertNull(old.tasks[0].can)
        assertTrue(old.tasks[0].can("task.handBack"), "it took that before it could say so")
        assertFalse(old.tasks[0].can("task.answer") || old.tasks[1].can("task.handBack"))
    }

    @Test
    fun aTaskWithNothingToDoForItHasNoButtons() {
        // The computer leaves "can" out then: that is not a computer that cannot say so.
        val b = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[{"id":"A","title":"a","status":"blocked"}],"waiting":[]}"""))!!
        assertEquals(emptySet(), b.tasks.single().can)
        assertFalse(b.tasks.single().can("task.handBack"))
    }

    @Test
    fun whatItDoesNotKnowIsLeftOut() {
        val b = assertNotNull(readBoard(v.getValue("newer")))
        assertEquals(readBoard(v.getValue("newerRead")), b)
        assertEquals(listOf("T-06", "T-07", "T-08", "T-09", "T-10"), b.tasks.map { it.id })
        assertEquals(listOf(emptyList(), listOf(AwayWait(null, "Mac Studio"), AwayWait(AwayWhy.Busy)), emptyList(), emptyList(), emptyList()), b.tasks.map { it.away })
        assertEquals(listOf(null, null, null, LeftOpen(4, listOf(LeftAsk("Which headline?"), LeftAsk())), null), b.tasks.map { it.leftOpen })
        assertEquals(setOf("task.answer"), b.tasks[0].can)
        assertEquals("paused", b.tasks[1].status)
        assertEquals(2, b.waiting?.size)
        assertEquals(WaitingKind.Decision, b.waiting!![0].kind)
        assertEquals(emptyList(), b.waiting!![1].choices, "one option that cannot be read: none is offered")
        assertNull(b.waiting!![1].need)
    }

    @Test
    fun aBrokenEntryDoesNotTakeTheOthersWithIt() {
        fun with(waiting: String) = readBoard(Json.parseToJsonElement("""{"v":1,"tasks":[{"id":"A","title":"a","status":"ready"},{"id":"../b","title":"b","status":"ready"},7,null],"waiting":$waiting}"""))
        val ok = """{"id":"w_hq411Ypqo7V0LflO-dcWIh","task":"A","since":"2026-01-15T09:08:00Z"}"""
        assertEquals(listOf("A"), with("[]")!!.tasks.map { it.id })
        assertEquals(1, with("""[$ok, "x", {"id":"short","task":"A","since":"2026-01-15T09:08:00Z"}]""")!!.waiting?.size)
        assertEquals(0, with("""[${ok.replace("2026-01-15T09:08:00Z", "yesterday")}, ${ok.replace("}", ""","strong":"no"}""")}]""")!!.waiting?.size)
        assertNull(with("\"many\"")!!.waiting)
        for (no in listOf("7", "[]", "{}", """{"v":1}""", """{"tasks":[]}""")) assertNull(readBoard(Json.parseToJsonElement(no)), no)
        assertTrue(readBoard(Json.parseToJsonElement("""{"v":2,"tasks":[]}"""))!!.newer)
    }

    @Test
    fun saysWhyACommandWasNotDone() {
        val lenient = Json { ignoreUnknownKeys = true }
        val said = v.getValue("results").jsonArray.map { it.jsonObject }.associate { e ->
            e.getValue("name").jsonPrimitive.content to lenient.decodeFromJsonElement(CommandResult.serializer(), e.getValue("body"))
        }
        assertTrue(said.getValue("done").ok)
        assertEquals(Notice(Say.Gone), refusal(said.getValue("the question is not there any more")))
        assertEquals(Notice(Say.MacAsks), refusal(said.getValue("macOS asks the person at the computer first"), "task.show"))
        assertEquals(Notice(Say.MacRefused), refusal(said.getValue("macOS was told not to allow it"), "task.show"))
        assertEquals(Notice(Say.Failed, "the moon is full"), refusal(said.getValue("a reason from a later version")))
    }

    @Test
    fun writesTheCommandsOfTheContract() {
        val made = mapOf(
            "answers with an option" to TaskArgs.answer(waits("T-06"), choice = 0),
            "answers in words" to TaskArgs.answer(waits("T-06"), text = "Kırmızı, ama koyu temada daha açık bir ton."),
            "answers a chat on another computer" to TaskArgs.answer(waits("T-12"), choice = 0),
            "brings the window to the front" to TaskArgs.of("T-06"),
            "looks at it later" to TaskArgs.later("T-06", epochMs("2026-01-16T09:00:00+03:00")),
            "lets it go again" to TaskArgs.later("T-09", null),
            "stops one chat" to TaskArgs.of("T-06"),
        )
        // The note is not asked for; a time is the same time in another offset.
        fun plain(args: JsonObject) = JsonObject(args.filterKeys { it != "note" }.mapValues { (k, e) -> (e as? JsonPrimitive)?.takeIf { k == "at" && it.isString }?.let { JsonPrimitive(epochMs(it.content)) } ?: e })
        val examples = v.getValue("commands") as JsonArray
        assertEquals(made.keys, examples.map { it.jsonObject.getValue("name").jsonPrimitive.content }.toSet())
        for (e in examples.map { it.jsonObject }) {
            val name = e.getValue("name").jsonPrimitive.content
            val body = e.getValue("body").jsonObject
            assertEquals(plain(body.getValue("args").jsonObject), plain(made.getValue(name)), name)
            val action = body.getValue("action").jsonPrimitive.content
            assertTrue(action in TASK_ACTIONS)
            assertEquals(e.getValue("to").jsonPrimitive.content == "chat", action in CHAT_ACTIONS, name)
        }
    }
}
