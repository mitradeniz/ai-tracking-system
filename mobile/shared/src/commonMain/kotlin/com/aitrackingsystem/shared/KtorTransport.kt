package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.sse.SSE
import io.ktor.client.plugins.sse.sse
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import kotlin.concurrent.Volatile

/** The engine of each platform (OkHttp, Darwin, Java). */
expect fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient

class KtorTransport : Transport {
    @Volatile private var client = made()

    private fun made() = httpClient {
        followRedirects = false
        install(SSE)
        install(HttpTimeout)
    }

    // The old one ends when what is on its way over it has ended.
    override fun renew() {
        val old = client
        client = made()
        old.close()
    }

    override suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer {
        val res = client.request(url) {
            this.method = HttpMethod.parse(method)
            // An image takes longer than words.
            timeout { requestTimeoutMillis = if ("/files/" in url) 120_000 else 20_000 }
            if (token != null) header("Authorization", "Bearer $token")
            if (body != null) {
                contentType(ContentType.Application.Json)
                setBody(body)
            }
        }
        return HttpAnswer(res.status.value, res.bodyAsText())
    }

    override suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit) {
        client.sse(url, showCommentEvents = true, request = {
            header("Authorization", "Bearer $token")
            // The hub writes at least every 25 seconds: a network that went away without a word is noticed.
            timeout { socketTimeoutMillis = 60_000 }
        }) {
            incoming.collect { e -> onEvent(if (e.event == null && e.data == null) HubEvent(PING, "") else HubEvent(e.event ?: "message", e.data ?: "")) }
        }
    }
}
