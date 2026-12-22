package com.aitrackingsystem.app

import androidx.compose.ui.window.ComposeUIViewController
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.DeviceCrypto
import com.aitrackingsystem.shared.DeviceSigner
import com.aitrackingsystem.shared.IosPrefs

/** Called from Swift with the Secure Enclave's keys (iosApp/SecureEnclaveSigner.swift, SecureEnclaveCrypto.swift). */
fun MainViewController(signer: DeviceSigner, crypto: DeviceCrypto) = AppModel(signer, crypto, IosPrefs()).let { model -> Settings(IosPrefs()).let { settings -> Drafts().let { drafts -> ComposeUIViewController { App(model, settings, drafts) } } } }
