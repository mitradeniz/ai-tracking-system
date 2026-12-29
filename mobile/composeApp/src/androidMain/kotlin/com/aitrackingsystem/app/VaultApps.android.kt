package com.aitrackingsystem.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE
import android.view.autofill.AutofillManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
actual fun rememberFiller(): Filler? {
    val context = LocalContext.current
    val system = remember(context) { context.getSystemService(AutofillManager::class.java) }
    // The vault takes a newer Android still, and says so itself.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA || system?.isAutofillSupported != true) return null
    var on by remember { mutableStateOf(system.hasEnabledAutofillServices()) }
    val asks = rememberLauncherForActivityResult(StartActivityForResult()) { on = system.hasEnabledAutofillServices() }
    return remember(on, asks) {
        Filler(on, { asks.launch(Intent(ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:${context.packageName}"))) }) { withContext(Dispatchers.IO) { appsHere(context) } }
    }
}
