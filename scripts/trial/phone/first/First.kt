package com.aitrackingsystem.shared

import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.io.File
import java.time.Instant

/** The phone's code as it was on the first phone that had the app (FIRST_PHONE in scripts/trial/phone.ts). */
fun handset(dir: File): Handset = object : Handset {
    private val app = AppModel(FileSigner(dir), FileCrypto(dir), FilePrefs(File(dir, "settings")))

    override val changes: Flow<*> = app.state
    override fun shown(): JsonObject = app.state.value.let { s ->
        buildJsonObject {
            put("stage", s.stage.name)
            put("code", s.code)
            put("link", if (s.connected) "Live" else "Lost")
            put("notice", s.message)
            putJsonObject("projects") {
                for (p in s.projects) putJsonObject(p.id) {
                    put("name", p.name)
                    put("at", p.at)
                    putJsonObject("tasks") { for (t in p.board?.tasks.orEmpty()) putJsonObject(t.id) { put("status", t.status) } }
                    putJsonArray("messages") {
                        p.manager?.let { m ->
                            for (q in m.queued + m.log.flatMap { it.messages }) add(buildJsonObject {
                                put("text", q.text)
                                putJsonArray("images") { for (i in q.images) add(JsonPrimitive(i)) }
                            })
                        }
                    }
                }
            }
        }
    }

    override fun register(url: String, name: String, code: String, hubId: String) = app.register(url, name, code, hubId)

    /** It has no screen for this and shows only what the computer answers: the command itself is known to it. */
    override suspend fun later(project: String, task: String, at: Long): Boolean? {
        app.send(project, "task.later", mapOf("task" to task, "at" to Instant.ofEpochMilli(at).toString()))
        return null
    }

    override suspend fun write(project: String, text: String, images: List<ByteArray>) = app.write(project, text, images.map { Attached.New(it) })
    override suspend fun image(project: String, id: String) = app.image(project, id)
    override fun foreground(on: Boolean) = Unit
}
