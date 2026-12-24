package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The document "info" as this phone reads it, on the examples that the computer's tests read too (protocol/vectors/phone.json). */
class InfoTest {
    private val phone = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/phone.json").exists() }, "protocol/vectors/phone.json").readText()).jsonObject
    private val v = phone.getValue("info").jsonObject
    private val doc = v.getValue("doc").jsonObject
    private fun at(iso: String) = epochMs(iso)!!

    @Test
    fun readsEveryField() {
        assertEquals(
            ProjectInfo(
                at = at("2026-01-15T08:20:00Z"),
                about = "A page that tells about the product and takes signups.",
                tech = listOf(InfoTech(TechKind.Language, "TypeScript", listOf("5.9.3")), InfoTech(TechKind.Library, "react", listOf("19.3.1", "^18.0.0")), InfoTech(TechKind.Tool, "Node.js")),
                parts = listOf(InfoPart("api", "@landing/server", "Takes the signups.", listOf("TypeScript")), InfoPart("docs")),
                commands = listOf(InfoCommand(CommandKind.Test, "npm test"), InfoCommand(CommandKind.Build, "npm run build", "api"), InfoCommand(CommandKind.Check, "go vet ./...", "tools", usual = true)),
                workflows = listOf(InfoWorkflow(
                    "CI",
                    listOf(InfoEvent("push", listOf("main", "release/**"), listOf("v*")), InfoEvent("schedule", cron = listOf("0 5 * * 1"))),
                    listOf(InfoJob("Check", listOf(JobKind.Check, JobKind.Test, JobKind.Build)), InfoJob("pages", listOf(JobKind.Deploy)), InfoJob("notify")),
                )),
                others = listOf("GitLab CI"),
                runsProblem = RunsProblem.Offline,
                runsAt = at("2026-01-14T18:00:00Z"),
                branches = listOf(
                    InfoBranch("main", main = true, results = listOf(InfoRun("CI", RunResult.Success, at("2026-01-14T17:40:00Z")))),
                    InfoBranch("signup-form", current = true, results = listOf(InfoRun("CI", RunResult.Failure, at("2026-01-14T17:55:00Z")))),
                ),
                problems = listOf(InfoProblem("api/package.json", FileProblem.Syntax)),
                more = true,
            ),
            readInfo(doc).info,
        )
    }

    @Test
    fun whatItDoesNotKnowIsLeftOut() {
        val newer = readInfo(v.getValue("newer"))
        assertEquals(readInfo(v.getValue("newerRead")), newer)
        assertEquals(RunsProblem.Failed to RunResult.Other, newer.info!!.let { it.runsProblem to it.branches.single().results.single().result })
        val later = readInfo(JsonObject(doc + ("v" to JsonPrimitive(2))))
        assertTrue(later.newer && later.info != null, "shown, and said")
    }

    @Test
    fun nothingCollectedIsNotBroken() {
        assertEquals(InfoDoc(), readInfo(v.getValue("empty")))
        assertEquals(InfoDoc(), readInfo(JsonObject(emptyMap())))
    }

    @Test
    fun aBrokenDocumentIsSaidToBeThat() {
        for (bad in listOf("null", "7", "\"x\"", "[]", """{"v":1,"at":"soon"}""", """{"v":1,"at":"2026-01-15T08:20:00Z"}""", """{"tech":[]}""")) {
            assertEquals(InfoDoc(broken = true), readInfo(Json.parseToJsonElement(bad)), bad)
        }
        // Any field exchanged for anything: it never fails, and what else is there stays.
        val others = listOf<JsonElement>(JsonNull, JsonPrimitive(7), JsonPrimitive("x"), JsonPrimitive(true), JsonObject(emptyMap()), Json.parseToJsonElement("""[null,7,"x",[],{},{"kind":{},"name":[],"path":1}]"""))
        for (name in doc.keys) for (o in others) {
            val read = readInfo(JsonObject(doc + (name to o)))
            assertTrue(read.info != null || read.broken, "$name: $o")
        }
        for (inner in listOf("ci" to "workflows", "ci" to "others", "runs" to "problem", "runs" to "at", "runs" to "branches")) for (o in others) {
            assertNotNull(readInfo(JsonObject(doc + (inner.first to JsonObject(doc.getValue(inner.first).jsonObject + (inner.second to o))))).info, "$inner: $o")
        }
    }

    @Test
    fun takesNoMoreThanItMay() {
        fun tech(n: Int, name: String = "x") = List(n) { """{"kind":"tool","name":"$name$it","versions":["1","2","3","4","5"]}""" }.joinToString(",", "[", "]")
        val read = readInfo(JsonObject(doc + ("tech" to Json.parseToJsonElement(tech(500))) + ("about" to JsonPrimitive("a".repeat(241))))).info!!
        assertEquals(60, read.tech.size)
        assertEquals(3, read.tech[0].versions.size)
        assertNull(read.about)
        assertEquals(emptyList(), readInfo(JsonObject(doc + ("tech" to Json.parseToJsonElement(tech(2, "n".repeat(120)))))).info!!.tech, "a name that is too long")
    }

    @Test
    fun itsWordsAreShownWithoutWhatNobodySees() {
        val sly = "npm\u202E test\u0007\u200B"
        val read = readInfo(JsonObject(doc + ("commands" to Json.parseToJsonElement("""[{"kind":"test","command":${JsonPrimitive(sly)}},{"kind":"test","command":"\u200B"}]""")))).info!!
        assertEquals(listOf(seenText(sly)), read.commands.map { it.command })
        assertTrue(read.commands.single().command.none { it in "\u202E\u0007\u200B" })
    }

    @Test
    fun theBoardSaysWhetherItsComputerTakesTheCommand() {
        assertEquals(setOf(REFRESH), readBoard(phone.getValue("board"))!!.can)
        assertEquals(emptySet(), readBoard(phone.getValue("older"))!!.can)
        for (can in listOf("7", "\"project.refresh\"", "{}", "null", "[7,\"project.fly\"]")) {
            val b = readBoard(Json.parseToJsonElement("""{"v":1,"project":{"id":"a","name":"A","can":$can},"tasks":[]}"""))!!
            assertEquals("A" to emptySet<String>(), b.project!!.name to b.can, can)
        }
    }

    @Test
    fun whatItSendsAndHearsIsInTheContract() {
        val bodies = v.getValue("commands").jsonArray.map { it.jsonObject.getValue("body").jsonObject }
        assertTrue(bodies.any { it["action"]!!.jsonPrimitive.content == REFRESH && it["args"] == JsonObject(emptyMap()) })
        val said = v.getValue("results").jsonArray.map { Json.decodeFromJsonElement(CommandResult.serializer(), it.jsonObject.getValue("body")) }
        assertEquals(listOf(Say.InfoBusy, Say.InfoNoFolder), said.filter { !it.ok }.map { refusal(it, REFRESH).say })
        assertEquals(Say.Busy, refusal(said.first { !it.ok }).say, "another command's")
    }
}
