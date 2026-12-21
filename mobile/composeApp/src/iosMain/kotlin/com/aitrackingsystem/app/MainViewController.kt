package com.aitrackingsystem.app

import androidx.compose.ui.window.ComposeUIViewController
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.DeviceSigner
import com.aitrackingsystem.shared.IosPrefs

/** Called from Swift with the Secure Enclave signer (iosApp/SecureEnclaveSigner.swift). */
fun MainViewController(signer: DeviceSigner) = ComposeUIViewController { App(AppModel(signer, IosPrefs())) }
