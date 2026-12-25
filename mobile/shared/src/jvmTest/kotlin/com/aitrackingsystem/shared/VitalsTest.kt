package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** What a computer says of itself: each field for itself, as in packages/core/src/vitals.ts. */
class VitalsTest {
    private fun read(json: String) = readVitals(Json.parseToJsonElement(json))

    @Test
    fun whatCannotBeReadIsNotKnownAndTheRestCounts() {
        assertEquals(Vitals(), read("""{"v":1}"""))
        assertEquals(Vitals(chats = 2), read("""{"v":1,"chats":2,"new":{"x":1},"fill":"---"}"""))
        for (odd in listOf(""""cpu":101""", """"cpu":-1""", """"cpu":"37"""", """"cpu":3.5""", """"app":7""", """"app":""""", """"app":"${"x".repeat(41)}"""", """"chats":10001""", """"memory":{"free":2,"total":1}""", """"memory":{"free":0,"total":0}""", """"disk":{"free":-1,"total":5}""", """"disk":[]"""))
            assertEquals(Vitals(), read("""{"v":1,$odd}"""), odd)
        assertEquals(Vitals(cpu = 0, memory = Space(0, 1)), read("""{"v":1,"cpu":0,"memory":{"free":0,"total":1},"disk":null}"""))
    }

    @Test
    fun limitsAreReadWholeOrNotAtAll() {
        val one = """{"cli":"Codex","until":"2026-01-02T03:04:05.000Z","known":false}"""
        assertEquals(listOf(VitalLimit("Codex", 1_767_323_045_000, false)), read("""{"v":1,"limits":[$one]}""")?.limits)
        assertEquals(emptyList(), read("""{"v":1,"limits":[]}""")?.limits)
        for (odd in listOf("""[$one,{"cli":"Codex"}]""", "[${List(7) { one }.joinToString()}]", """[{"cli":"Codex","until":"soon","known":true}]""", "{}")) assertNull(read("""{"v":1,"limits":$odd}""")!!.limits, odd)
    }

    @Test
    fun anotherVersionSaysNothing() {
        for (odd in listOf("""{"v":2,"chats":1}""", """{"v":"1"}""", "{}", "[]", "null", "1")) assertNull(read(odd), odd)
    }
}
