package com.aitrackingsystem.app

import android.content.Context
import java.io.File
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** A photo of the camera is in the app's folder only while the camera is open. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
class CameraPhotoTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val photo = CameraPhoto(context)
    private fun there() = File(context.cacheDir, "camera").list().orEmpty().toList()

    @Test
    fun aTakenPhotoIsReadAfterItsFileIsGone() {
        val file = photo.next()
        file.writeBytes(byteArrayOf(1, 2, 3))
        val open = photo.take(file.name)!!
        assertEquals(emptyList(), there(), "gone before anybody has read it")
        // Also when the next one is taken meanwhile.
        photo.next().writeBytes(byteArrayOf(9))
        assertContentEquals(byteArrayOf(1, 2, 3), open.use { it.createInputStream().readBytes() })
    }

    @Test
    fun nothingStaysOfOneThatWasNotTaken() {
        // Some camera apps make the file and then give no photo.
        val begun = photo.next().also { it.writeBytes(byteArrayOf(1)) }
        photo.take(begun.name)?.close()
        assertEquals(emptyList(), there())
        // Others never make it.
        assertNull(photo.take(photo.next().name))
        assertEquals(emptyList(), there())
    }

    @Test
    fun whatWasLeftBehindGoes() {
        photo.next().writeBytes(byteArrayOf(1))
        val second = photo.next()
        assertEquals(emptyList(), there(), "with the next photo")
        second.writeBytes(byteArrayOf(2))
        photo.clear()
        assertEquals(emptyList(), there(), "with the next start")
    }
}
