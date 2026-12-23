package com.aitrackingsystem.shared

import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.io.IOException
import java.io.OutputStream
import java.net.InetSocketAddress
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** The app's own HTTP against a server on this computer: what it takes of an answer has an end. */
class KtorTransportTest {
    private val pool = Executors.newCachedThreadPool()
    private val sent = AtomicLong()
    @Volatile private var status = 200
    @Volatile private var answer: (OutputStream) -> Unit = {}
    private val asked = java.util.concurrent.CopyOnWriteArrayList<Map<String, List<String>>>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        executor = pool
        createContext("/") { x ->
            asked += x.requestHeaders.toMap()
            x.sendResponseHeaders(status, 0)
            try {
                x.responseBody.use(answer)
            } catch (e: IOException) {
                // The phone has hung up.
            }
        }
        start()
    }
    private val url = "http://127.0.0.1:${server.address.port}/v1/x"
    private val transport = KtorTransport()

    @AfterTest
    fun end() {
        server.stop(0)
        pool.shutdownNow()
    }

    /** Never stops by itself. */
    private fun endless(text: String): (OutputStream) -> Unit = { out ->
        val b = text.repeat(65_536 / text.length).encodeToByteArray()
        while (true) {
            out.write(b)
            sent.addAndGet(b.size.toLong())
        }
    }

    @Test
    fun anAnswerIsReadWholeUpToItsLimit() = runBlocking<Unit> {
        answer = { it.write("{\"ok\":\"ç\"}".encodeToByteArray()) }
        val a = transport.request("POST", url, "t", "{}")
        assertEquals(200 to "{\"ok\":\"ç\"}", a.status to a.body)
        assertTrue(a.at != null)
        assertEquals("Bearer t", asked.last()["Authorization"]!!.single())
        status = 403
        assertEquals(403, transport.request("GET", url, null, null).status)
        status = 200
        // The largest document a hub gives.
        answer = { it.write(ByteArray(8 shl 20) { 'x'.code.toByte() }) }
        assertEquals(8 shl 20, transport.request("GET", url, null, null).body.length)
    }

    @Test
    fun anAnswerWithoutAnEndIsGivenUp() = runBlocking<Unit> {
        answer = endless("x")
        assertEquals(413, assertFailsWith<HubException> { withTimeout(30_000) { transport.request("GET", url, null, null) } }.status)
        // What is on its way in the connection's own store is more than what was read.
        assertTrue(sent.get() < 4 * MAX_ANSWER_BYTES, "${sent.get()}")
    }

    @Test
    fun theStreamsWordsAreRead() = runBlocking<Unit> {
        answer = { it.write(": hi\n\nevent: hello\ndata: {\"at\":1}\n\n:\r\n\r\nevent:doc\r\ndata:a\r\ndata: b\r\n\r\ndata: ç\nid: 7\n\nevent: cut".encodeToByteArray()) }
        val got = mutableListOf<HubEvent>()
        transport.events(url, "t") { got += it }
        assertEquals(listOf(HubEvent(PING, ""), HubEvent("hello", "{\"at\":1}"), HubEvent(PING, ""), HubEvent("doc", "a\nb"), HubEvent("message", "ç")), got)
        assertEquals("text/event-stream", asked.last()["Accept"]!!.single())
        status = 401
        assertFailsWith<IllegalStateException> { transport.events(url, "t") { } }
    }

    @Test
    fun anEventWithoutAnEndIsGivenUp() = runBlocking<Unit> {
        for (text in listOf("x", "data: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n")) {
            sent.set(0)
            answer = endless(text)
            assertFailsWith<Exception> { withTimeout(30_000) { transport.events(url, "t") { } } }
            assertTrue(sent.get() < 16L * MAX_EVENT_BYTES, "${sent.get()}")
        }
    }
}
