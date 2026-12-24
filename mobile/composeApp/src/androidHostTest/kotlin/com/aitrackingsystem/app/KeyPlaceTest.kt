package com.aitrackingsystem.app

import android.security.keystore.KeyProperties
import com.aitrackingsystem.shared.KeyPlace
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.keyPlaceOf
import com.aitrackingsystem.shared.keystorePlaces
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.Test
import kotlin.test.assertEquals

/** What the settings say of the phone's keys comes from what Android says of them, and never better than that. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
class KeyPlaceTest {
    @Test
    fun onlyWhatAndroidCallsSecureIsHardware() {
        val levels = mapOf(
            KeyProperties.SECURITY_LEVEL_STRONGBOX to KeyPlace.Hardware,
            KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT to KeyPlace.Hardware,
            KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE to KeyPlace.Hardware,
            KeyProperties.SECURITY_LEVEL_SOFTWARE to KeyPlace.Software,
            KeyProperties.SECURITY_LEVEL_UNKNOWN to KeyPlace.Unknown,
            // One that a later Android may bring.
            7 to KeyPlace.Unknown,
        )
        for ((level, place) in levels) assertEquals(place, keyPlaceOf(level), "level $level")
    }

    /** There is no Keystore here: that breaks nothing, and is not called safe. */
    @Test
    fun whatCannotBeAskedIsNotKnown() {
        fun kept(value: String?) = object : Prefs {
            override fun get(key: String) = value
            override fun set(key: String, value: String?) = Unit
        }
        assertEquals(KeyPlaces(KeyPlace.Unknown, KeyPlace.Unknown), keystorePlaces(kept(null)))
        assertEquals(KeyPlaces(KeyPlace.Unknown, KeyPlace.Software), keystorePlaces(kept("a key")), "the key that opens is with the app")
    }
}
