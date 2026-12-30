package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import platform.LocalAuthentication.LABiometryType
import platform.LocalAuthentication.LABiometryTypeTouchID
import platform.LocalAuthentication.LAContext
import platform.LocalAuthentication.LAPolicyDeviceOwnerAuthenticationWithBiometrics

/** What Apple calls the thing this iPhone asks for. Only for the texts: no key is made or used by it. */
@OptIn(ExperimentalForeignApi::class)
fun biometryName(): String {
    val context = LAContext()
    // It says which of them it has only after it was asked whether it can.
    context.canEvaluatePolicy(LAPolicyDeviceOwnerAuthenticationWithBiometrics, null)
    return nameOf(context.biometryType)
}

/** Every iPhone the app runs on has one of the two; one that does not say has most likely a face to look for. */
internal fun nameOf(type: LABiometryType): String = if (type == LABiometryTypeTouchID) "Touch ID" else "Face ID"
