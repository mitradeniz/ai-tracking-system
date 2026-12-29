package com.aitrackingsystem.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.darwin.Darwin
import platform.Foundation.NSDate
import platform.Foundation.NSUserDefaults
import platform.Foundation.timeIntervalSince1970

actual fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient = HttpClient(Darwin, config)

actual fun nowMillis(): Long = (NSDate().timeIntervalSince1970 * 1000).toLong()

/** NSUserDefaults for the hub address, the phone's name and whom it trusts (no secrets). The keys are in the Secure Enclave (Swift). */
class IosPrefs : Prefs {
    private val d = NSUserDefaults.standardUserDefaults
    override fun get(key: String): String? = d.stringForKey(NAME + key)
    override fun set(key: String, value: String?) {
        if (value == null) d.removeObjectForKey(NAME + key) else d.setObject(value, NAME + key)
    }

    fun clear() = d.dictionaryRepresentation().keys.mapNotNull { it as? String }.filter { it.startsWith(NAME) }.forEach { d.removeObjectForKey(it) }

    private companion object {
        const val NAME = "aitrack."
    }
}
