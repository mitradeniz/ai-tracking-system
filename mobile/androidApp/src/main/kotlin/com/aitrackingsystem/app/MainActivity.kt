package com.aitrackingsystem.app

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aitrackingsystem.shared.AndroidPrefs
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.FolderPrefs
import com.aitrackingsystem.shared.KeystoreCrypto
import com.aitrackingsystem.shared.KeystoreSigner
import java.io.File

/** One model for as long as the app runs: turning the phone makes a new activity, not a second connection. */
class TrackerApp : Application() {
    private val prefs by lazy { AndroidPrefs(this) }
    val settings by lazy { Settings(prefs) }
    val model by lazy { AppModel(KeystoreSigner(), KeystoreCrypto(), prefs, cache = FolderPrefs(File(noBackupFilesDir, "last"))) }
}

class MainActivity : ComponentActivity() {
    private val app get() = application as TrackerApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { App(app.model, app.settings) }
    }

    override fun onStart() {
        super.onStart()
        app.model.foreground(true)
    }

    override fun onStop() {
        super.onStop()
        app.model.foreground(false)
    }
}
