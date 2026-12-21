package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.plugins.sse.SSE
import io.ktor.client.plugins.sse.sse
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** The engine of each platform (OkHttp, Darwin, Java). */
expect fun httpClient(config: io.ktor.client.HttpClientConfig<*>.() -> Unit): HttpClient

expect fun nowMillis(): Long

class HubException(val status: Int, message: String) : Exception(message)

@Serializable
data class Registered(val kid: String, val state: String, val pairCode: String? = null, val pairUntil: Long? = null)

@Serializable
data class HubProject(val id: String, val name: String)

@Serializable
data class DocRev(val rev: Long = 0, val at: Long = 0, val by: String = "", val body: JsonElement? = null)

@Serializable
data class CommandState(val jti: String, val state: String, val result: CommandResult? = null)

@Serializable
data class CommandResult(val ok: Boolean, val detail: String = "")

/** One event of the stream: its name and data (JSON). */
data class HubEvent(val name: String, val data: String)

/** The hub as the phone sees it (docs/cloud/protocol.md). */
class Hub(private val baseUrl: String, private val hubId: String, private val signer: EnvelopeSigner) {
    private val json = Json { ignoreUnknownKeys = true }
    private val client = httpClient { install(SSE) }
    private var token: String? = null

    val kid get() = signer.kid

    private suspend fun call(method: HttpMethod, path: String, body: JsonElement? = null, auth: Boolean = true): JsonElement {
        repeat(2) { attempt ->
            if (auth && token == null) signIn()
            val res = client.request(baseUrl.trimEnd('/') + "/" + path) {
                this.method = method
                if (auth) header("Authorization", "Bearer $token")
                if (body != null) {
                    contentType(ContentType.Application.Json)
                    setBody(body.toString())
                }
            }
            val text = res.bodyAsText()
            if (res.status.value == 401 && auth && attempt == 0) {
                token = null
                return@repeat
            }
            val parsed = runCatching { json.parseToJsonElement(text) }.getOrElse { JsonObject(emptyMap()) }
            if (!res.status.isSuccess()) {
                val error = (parsed as? JsonObject)?.get("error")?.toString()?.trim('"') ?: "HTTP ${res.status.value}"
                throw HubException(res.status.value, error)
            }
            return parsed
        }
        throw HubException(401, "could not sign in")
    }

    /** Registers this phone; it waits until a computer approves it after comparing the code. */
    suspend fun register(name: String): Registered = json.decodeFromJsonElement(
        call(HttpMethod.Post, "v1/devices", buildJsonObject {
            put("name", name)
            put("kind", "app")
            put("jwk", json.encodeToJsonElement(Jwk.serializer(), signer.jwk))
        }, auth = false),
    )

    suspend fun signIn() {
        val ch = call(HttpMethod.Post, "v1/auth/challenge", buildJsonObject { put("kid", signer.kid) }, auth = false).jsonObject
        val challenge = ch["challenge"].toString().trim('"')
        val env = signer.sign("auth", hubId, buildJsonObject { put("challenge", challenge) }, nowMillis(), 30_000)
        val s = call(HttpMethod.Post, "v1/auth/session", buildJsonObject { put("envelope", json.encodeToJsonElement(Envelope.serializer(), env)) }, auth = false).jsonObject
        token = s["token"].toString().trim('"')
    }

    suspend fun projects(): List<HubProject> =
        json.decodeFromJsonElement(call(HttpMethod.Get, "v1/projects").jsonObject["projects"]!!)

    suspend fun doc(project: String, name: String): DocRev = json.decodeFromJsonElement(call(HttpMethod.Get, "v1/projects/$project/docs/$name"))

    /** Sends a command signed by this phone to a computer; returns its id. */
    suspend fun command(to: String, project: String, action: String, args: Map<String, String> = emptyMap()): String {
        val body = buildJsonObject {
            put("project", project)
            put("action", action)
            if (args.isNotEmpty()) putJsonObject("args") { args.forEach { (k, v) -> put(k, v) } }
        }
        val env = signer.sign("command", to, body, nowMillis())
        val r = call(HttpMethod.Post, "v1/commands", buildJsonObject { put("envelope", json.encodeToJsonElement(Envelope.serializer(), env)) }).jsonObject
        return r["jti"].toString().trim('"')
    }

    suspend fun commandState(jti: String): CommandState = json.decodeFromJsonElement(call(HttpMethod.Get, "v1/commands/$jti"))

    /** The stream of the hub's events; returns when the connection ends. */
    suspend fun stream(projects: List<String>, onEvent: suspend (HubEvent) -> Unit) {
        if (token == null) signIn()
        val query = if (projects.isEmpty()) "" else "?projects=" + projects.joinToString(",")
        client.sse(baseUrl.trimEnd('/') + "/v1/stream" + query, request = { header("Authorization", "Bearer $token") }) {
            incoming.collect { e -> onEvent(HubEvent(e.event ?: "message", e.data ?: "")) }
        }
    }

    fun close() = client.close()
}
