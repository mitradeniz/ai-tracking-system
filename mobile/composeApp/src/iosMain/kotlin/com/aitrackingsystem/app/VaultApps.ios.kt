package com.aitrackingsystem.app

import androidx.compose.runtime.Composable

/** For other apps iOS takes passwords only from an app with Apple's AutoFill entitlement, which a free account does not get (docs/cloud/vault.md). */
@Composable
actual fun rememberFiller(): Filler? = null
