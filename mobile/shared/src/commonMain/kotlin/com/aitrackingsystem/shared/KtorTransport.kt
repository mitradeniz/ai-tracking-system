package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.HttpTimeoutConfig
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.prepareRequest
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsChannel
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.fromHttpToGmtDate
import io.ktor.http.isSuccess
import io.ktor.utils.io.ByteReadChannel
import io.ktor.utils.io.readBuffer
import io.ktor.utils.io.readUTF8Line
import kotlinx.io.readByteArray
import kotlin.concurrent.Volatile

/** The engine of each platform (OkHttp, Darwin, Java). */
expect fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient

/**
 * An image takes longer than words, and the hub says nothing until it has all of it: without the second limit the
 * engine's own holds, which is 10 seconds on Android.
 */
internal fun HttpTimeoutConfig.waitFor(url: String) {
    if ("/files/" in url) {
        requestTimeoutMillis = 120_000
        socketTimeoutMillis = 120_000
    } else requestTimeoutMillis = 20_000
}

/** An answer of the hub is no longer than this: a document or a file of 8 MB (maxDocBody and maxFileBody in hub/server), and what is around it. */
internal const val MAX_ANSWER_BYTES = 9L * 1024 * 1024

/** The same for one event: the longest is the result of a command (maxBody). */
internal const val MAX_EVENT_BYTES = 2 * 1024 * 1024

/** All of it, or HubException: what is longer is not read to its end, and not asked for again. */
internal suspend fun ByteReadChannel.whole(most: Long): String {
    val got = readBuffer(most + 1).readByteArray()
    if (got.size > most) throw HubException(413)
    return got.decodeToString()
}

/** Server-sent events, as far as the hub writes them; a line that starts with ":" is its sign of life. */
// What took its place does not take "\r\n" and "\n" both, together with a limit.
@Suppress("DEPRECATION")
internal suspend fun ByteReadChannel.eachEvent(most: Int, onEvent: suspend (HubEvent) -> Unit) {
    var name: String? = null
    var data: StringBuilder? = null
    while (true) {
        val line = readUTF8Line(most) ?: return
        when {
            line.isEmpty() -> {
                if (name != null || data != null) onEvent(HubEvent(name ?: "message", data?.toString().orEmpty()))
                name = null
                data = null
            }
            line.startsWith(":") -> onEvent(HubEvent(PING, ""))
            else -> {
                val value = line.substringAfter(':', "").removePrefix(" ")
                when (line.substringBefore(':')) {
                    "event" -> name = value
                    "data" -> {
                        val all = data?.append('\n') ?: StringBuilder().also { data = it }
                        if (all.length + value.length > most) throw HubException(413)
                        all.append(value)
                    }
                }
            }
        }
    }
}

class KtorTransport : Transport {
    @Volatile private var client = made()

    private fun made() = httpClient {
        followRedirects = false
        install(HttpTimeout)
    }

    // The old one ends when what is on its way over it has ended.
    override fun renew() {
        val old = client
        client = made()
        old.close()
    }

    override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer {
        return client.prepareRequest(url) {
            this.method = HttpMethod.parse(method)
            timeout { waitFor(url) }
            if (token != null) header("Authorization", "Bearer $token")
            if (body != null) {
                contentType(ContentType.Application.Json)
                setBody(body)
            }
        }.execute { res -> HttpAnswer(res.status.value, res.bodyAsChannel().whole(MAX_ANSWER_BYTES), res.headers[HttpHeaders.Date]?.let { runCatching { it.fromHttpToGmtDate().timestamp }.getOrNull() }) }
    }

    override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) {
        client.prepareRequest(url) {
            header("Authorization", "Bearer $token")
            header(HttpHeaders.Accept, ContentType.Text.EventStream.toString())
            header(HttpHeaders.CacheControl, "no-store")
            // Nothing on the way may hold words back to close them more tightly.
            header(HttpHeaders.AcceptEncoding, "identity")
            // The hub writes at least every 25 seconds: a network that went away without a word is noticed.
            timeout { socketTimeoutMillis = 60_000 }
        }.execute { res ->
            // Why is asked by signing in again (Hub.stream).
            if (!res.status.isSuccess()) throw IllegalStateException("no stream")
            res.bodyAsChannel().eachEvent(MAX_EVENT_BYTES, onEvent)
        }
    }
}
