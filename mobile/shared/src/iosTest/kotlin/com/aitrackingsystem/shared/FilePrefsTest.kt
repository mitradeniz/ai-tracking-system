package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull

class FilePrefsTest {
    @Test
    fun keepsAValueUntilItIsTakenAway() {
        val p = FilePrefs("test-last")
        p.clear()
        assertNull(p.get("board landing/page"))
        p.set("board landing/page", "görev ✓")
        assertEquals("görev ✓", FilePrefs("test-last").get("board landing/page"))
        p.set("board landing/page", "")
        assertEquals("", p.get("board landing/page"))
        p.set("board landing/page", null)
        assertNull(p.get("board landing/page"))
        p.set("other", "1")
        p.clear()
        assertNull(p.get("other"))
    }

    @Test
    fun bytesGoToAppleAndBack() {
        for (b in listOf(byteArrayOf(), byteArrayOf(0, -1, 127, -128))) assertContentEquals(b, bytesOf(dataOf(b)))
    }
}
