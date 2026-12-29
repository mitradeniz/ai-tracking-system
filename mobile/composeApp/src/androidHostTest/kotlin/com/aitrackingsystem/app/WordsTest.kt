package com.aitrackingsystem.app

import com.aitrackingsystem.app.res.Res
import com.aitrackingsystem.app.res.*
import kotlinx.coroutines.runBlocking
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.getString as read

/** The texts that name what the phone asks for: Android's stay as they are written, an iPhone's say Face ID or Touch ID. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en")
class WordsTest {
    private fun said(text: StringResource, name: String?, vararg args: Any) = runBlocking { text.on(name).let { read(it, *args.inTo(it, name)) } }

    @Test
    fun androidSaysFingerprint() {
        assertNull(asksFor)
        assertEquals("With my fingerprint", runBlocking { getString(Res.string.chat_finger) })
        assertEquals("Pixel (fingerprint)", runBlocking { getString(Res.string.strong_name, "Pixel") })
    }

    @Test
    fun anIPhoneSaysWhatItHas() {
        for (name in listOf("Face ID", "Touch ID")) {
            assertEquals("With $name", said(Res.string.chat_finger, name))
            assertEquals("iPhone ($name)", said(Res.string.strong_name, name, "iPhone"))
            assertEquals("Deciding here needs the $name key. Set it up under Settings → $name key, or decide on Mac.", said(Res.string.request_key, name, "Mac"))
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = "tr")
    fun inTurkishToo() {
        assertEquals("Parmak izimle", said(Res.string.chat_finger, null))
        for (name in listOf("Face ID", "Touch ID")) {
            assertEquals("$name ile", said(Res.string.chat_finger, name))
            assertEquals("İkisi için de $name istenir.", said(Res.string.request_finger, name))
        }
    }

    @Test
    fun aTextWithoutOneOfItsOwnIsTheSame() {
        assertEquals("Will not be done: x", said(Res.string.finger_request_not, "Face ID", "x"))
    }
}
