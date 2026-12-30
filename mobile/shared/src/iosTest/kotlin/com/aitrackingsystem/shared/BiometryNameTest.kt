package com.aitrackingsystem.shared

import platform.LocalAuthentication.LABiometryTypeFaceID
import platform.LocalAuthentication.LABiometryTypeNone
import platform.LocalAuthentication.LABiometryTypeTouchID
import kotlin.test.Test
import kotlin.test.assertEquals

class BiometryNameTest {
    @Test
    fun theTextsNameWhatThePhoneHas() {
        assertEquals("Touch ID", nameOf(LABiometryTypeTouchID))
        assertEquals("Face ID", nameOf(LABiometryTypeFaceID))
        assertEquals("Face ID", nameOf(LABiometryTypeNone))
    }
}
