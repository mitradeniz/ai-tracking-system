package com.aitrackingsystem.shared

import io.ktor.client.plugins.HttpTimeoutConfig
import kotlin.test.Test
import kotlin.test.assertEquals

/** How long the phone waits for the hub's answer. */
class WaitsTest {
    private fun waits(url: String) = HttpTimeoutConfig().apply { waitFor(url) }.let { it.requestTimeoutMillis to it.socketTimeoutMillis }

    @Test
    fun aFileMayTakeTwoMinutesWithoutAWord() = assertEquals<Pair<Long?, Long?>>(120_000L to 120_000L, waits("https://hub.test/v1/projects/landing-page/files/ab"))

    @Test
    fun everythingElseIsAsBefore() {
        for (path in listOf("commands", "devices", "auth/session", "projects/landing-page/docs/board", "projects/landing-page/keys"))
            assertEquals<Pair<Long?, Long?>>(20_000L to null, waits("https://hub.test/v1/$path"))
    }
}
