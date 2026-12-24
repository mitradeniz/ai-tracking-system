package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.darwin.Darwin
import platform.Foundation.NSDate
import platform.Foundation.NSUserDefaults
import platform.Foundation.timeIntervalSince1970

actual fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient = HttpClient(Darwin, config)

actual fun nowMillis(): Long = (NSDate().timeIntervalSince1970 * 1000).toLong()

/** NSUserDefaults for the hub address and the phone's name (no secrets). The key is in the Secure Enclave (Swift). */
class IosPrefs : Prefs {
    private val d = NSUserDefaults.standardUserDefaults
    override fun get(key: String): String? = d.stringForKey("aitrack.$key")
    override fun set(key: String, value: String?) {
        if (value == null) d.removeObjectForKey("aitrack.$key") else d.setObject(value, "aitrack.$key")
    }
}

/** Kotlin ByteArray from the bytes Swift gives (Data → [UInt8] → this). */
fun bytesOf(values: List<Int>): ByteArray = ByteArray(values.size) { values[it].toByte() }
