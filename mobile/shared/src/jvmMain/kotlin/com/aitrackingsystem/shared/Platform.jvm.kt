package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.java.Java

actual fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient = HttpClient(Java, config)

actual fun nowMillis(): Long = System.currentTimeMillis()
