package com.aitrackingsystem.app

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import com.aitrackingsystem.shared.AndroidPrefs
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.FolderPrefs
import com.aitrackingsystem.shared.KeystoreCrypto
import com.aitrackingsystem.shared.KeystoreSigner
import com.aitrackingsystem.shared.forgetKeystoreKeys
import java.io.File

/** One model for as long as the app runs: turning the phone makes a new activity, not a second connection. */
class TrackerApp : Application() {
    private val prefs by lazy { AndroidPrefs(this) }
    val settings by lazy { Settings(prefs) }
    private val now by lazy { mutableStateOf(newModel() to Drafts()) }
    val model get() = now.value.first
    val drafts get() = now.value.second

    private val networks by lazy { getSystemService(ConnectivityManager::class.java) }

    private fun newModel() = AppModel(KeystoreSigner(), KeystoreCrypto(), prefs, cache = FolderPrefs(File(noBackupFilesDir, "last"))).also { it.network(networks.activeNetwork?.toString()) }

    override fun onCreate() {
        super.onCreate()
        networks.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = model.network(network.toString())
            override fun onLost(network: Network) = model.network(networks.activeNetwork?.takeIf { it != network }?.toString())
        }, Handler(Looper.getMainLooper()))
    }

    /** The phone was taken out: new keys, and so a new code. */
    fun startAnew() {
        forgetKeystoreKeys()
        now.value = newModel() to Drafts(drafts.number + 1)
    }
}

class MainActivity : ComponentActivity() {
    private val app get() = application as TrackerApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { App(app.model, app.settings, app.drafts, app::startAnew) }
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
