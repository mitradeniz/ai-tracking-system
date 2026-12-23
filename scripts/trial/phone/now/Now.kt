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

/** The phone's code as it is in this repository. */
fun handset(dir: File): Handset = object : Handset {
    private val app = AppModel(FileSigner(dir), FileCrypto(dir), FilePrefs(File(dir, "settings")), cache = FilePrefs(File(dir, "cache")))

    override val changes: Flow<*> = app.state
    override fun shown(): JsonObject = app.state.value.let { s ->
        buildJsonObject {
            put("stage", s.stage.name)
            put("code", s.code)
            put("link", s.link.name)
            put("away", s.away?.name)
            put("clock", s.clock.name)
            put("notice", s.notice?.say?.name)
            put("detail", s.notice?.detail)
            putJsonObject("projects") {
                for (p in s.projects) putJsonObject(p.id) {
                    put("name", p.name)
                    put("on", p.on)
                    put("at", p.at)
                    putJsonObject("tasks") { for (t in p.board?.tasks.orEmpty()) putJsonObject(t.id) { put("status", t.status); put("later", t.later?.at) } }
                    putJsonArray("messages") { p.manager?.let { m -> for (q in m.queued + m.log.flatMap { it.messages }) add(message(q)) } }
                }
            }
        }
    }

    override fun register(url: String, name: String, code: String, hubId: String) = app.register(url, name, code, hubId)
    override suspend fun later(project: String, task: String, at: Long) = app.later(project, task, at)
    override suspend fun write(project: String, text: String, images: List<ByteArray>) = app.write(project, text, images.map { Attached.New(it) })
    override suspend fun image(project: String, id: String) = app.image(project, id)
    override fun foreground(on: Boolean) = app.foreground(on)
}

private fun message(m: PersonMessage) = buildJsonObject {
    put("text", m.text)
    putJsonArray("images") { for (i in m.images) add(JsonPrimitive(i)) }
}
