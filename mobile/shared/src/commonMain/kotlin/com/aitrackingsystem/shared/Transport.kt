package com.aitrackingsystem.shared

expect fun nowMillis(): Long

/** "at": when the hub made it, by its own clock (epoch ms, whole seconds); null when it does not say. */
class HttpAnswer(val status: Int, val body: String, val at: Long? = null)

/** One event of the stream: its name and data (JSON). */
data class HubEvent(val name: String, val data: String)

/** The name given to the hub's sign of life, which says nothing. */
const val PING = "ping"

/** HTTP as the phone needs it. The app uses Ktor (KtorTransport.kt); the tests use the JVM's own client. */
interface Transport {
    /** Never follows a redirect: that would take the session's token somewhere else. */
    suspend fun request(method: String, url: String, token: String?, body: String?): HttpAnswer

    /** Server-sent events; returns when the connection ends. */
    suspend fun events(url: String, token: String, onEvent: suspend (HubEvent) -> Unit)

    /** The phone's network is another one: what comes next goes over new connections. */
    fun renew() = Unit
}
