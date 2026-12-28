package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** What the chats prepared, on the examples that the computers' tests read too: protocol/vectors/phone.json. */
class RequestsTest {
    private val all: JsonObject = Json.parseToJsonElement(File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/vectors/phone.json").exists() }, "protocol/vectors/phone.json").readText()).jsonObject
    private val v: JsonObject = all.getValue("requests").jsonObject
    private fun read(doc: JsonElement): List<ChatRequest> = readRequests(doc, "d_mac", "Mac mini")
    private fun read(name: String): List<ChatRequest> = read(v.getValue(name))
    private val first: JsonObject = v.getValue("doc").jsonObject.getValue("requests").jsonArray.first().jsonObject
    private fun one(vararg more: Pair<String, JsonElement>) = read(JsonObject(mapOf("requests" to JsonArray(listOf(JsonObject(first + more)))))).single()

    @Test
    fun readsOneOfEachSort() {
        assertEquals(v.getValue("name").jsonPrimitive.content, requestsName(all.getValue("computer").jsonPrimitive.content))
        val doc = read("doc")
        assertEquals(setOf(*RequestAction.entries.toTypedArray()), doc.map { it.action }.toSet())
        assertEquals(listOf(null, null, null, Undecided.Computer, Undecided.Cut), doc.map { it.not })
        assertEquals(listOf(PlanChange("T-06", listOf("web/signup/", "web/shared/form.css"), listOf("T-04")), PlanChange("T-12", mainOnly = true)), doc[0].shown.changes)
        assertEquals("price-list" to "~/code/price-list", doc[1].shown.hub to doc[1].shown.folder)
        assertEquals("Mac mini", doc[1].shown.by.computer)
        assertTrue(read("empty").isEmpty())
        assertTrue(read(JsonPrimitive("x")).isEmpty())
    }

    @Test
    fun givesBackWhatWasShown() {
        for (c in v.getValue("commands").jsonArray.map { it.jsonObject }) {
            val args = c.getValue("body").jsonObject.getValue("args").jsonObject
            assertEquals(args, decideArgs(read("doc")[0], args.getValue("approve").jsonPrimitive.content == "true"))
        }
    }

    @Test
    fun offersNothingItDoesNotShowWhole() {
        val newer = read("newer").single()
        assertEquals(Undecided.Cut, newer.not, "it has something this version does not know")
        val by = first.getValue("by").jsonObject
        for (more in listOf(
            "auto" to JsonPrimitive("on"), "hub" to JsonPrimitive("x"), "folder" to JsonPrimitive("~/x"), "project" to JsonPrimitive("Land\u202Eing"), "project" to JsonPrimitive(""),
            "by" to JsonObject(by + ("name" to JsonPrimitive("Claude\u200B A"))), "by" to JsonObject(by + ("sudo" to JsonPrimitive(true))),
            "changes" to Json.parseToJsonElement("""[{"id":"T-06","allowedPaths":["web/ "]}]"""), "changes" to Json.parseToJsonElement("""[{"id":"T-06","instructions":"x"}]"""),
        )) assertEquals(Undecided.Cut, one(more).not, "$more")
        assertEquals(null, one().not)
        // A sort without what it needs.
        for (action in listOf("open", "folder", "dispatch", "remove")) assertEquals(Undecided.Cut, one("action" to JsonPrimitive(action)).not, action)
    }

    @Test
    fun namesTheProject() {
        val open = read("doc")[1]
        val here = ProjectView("landing-page", "Landing")
        assertEquals("price-list", UiState(projects = listOf(here)).about(here, open))
        assertEquals("Prices · price-list", UiState(projects = listOf(here, ProjectView("price-list", "Prices"))).about(here, open))
        assertEquals("Example: SaaS landing page", UiState(projects = listOf(here)).about(here, read("doc")[2]))
    }
}
