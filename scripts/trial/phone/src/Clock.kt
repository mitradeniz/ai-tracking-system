package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.okhttp.OkHttp

/** How far this phone's clock is off (ms). */
@Volatile
var clockIsOff = 0L

/** Android's: the one for the JVM does not notice a connection that has gone silent. */
actual fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient = HttpClient(OkHttp, config)

actual fun nowMillis(): Long = System.currentTimeMillis() + clockIsOff
