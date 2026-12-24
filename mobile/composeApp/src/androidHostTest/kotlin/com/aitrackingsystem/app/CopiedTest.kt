package com.aitrackingsystem.app

import android.content.ClipDescription
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** What is copied out of the chat is not shown again by the system. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
class CopiedTest {
    @Test
    fun whatIsCopiedIsMarkedAsPrivate() {
        val clip = copied("npm publish")
        assertEquals("npm publish", clip.getItemAt(0).text.toString())
        assertTrue(clip.description.extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE))
    }
}
