package com.aitrackingsystem.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aitrackingsystem.shared.AndroidPrefs
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.KeystoreCrypto
import com.aitrackingsystem.shared.KeystoreSigner

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val model = AppModel(KeystoreSigner(), KeystoreCrypto(), AndroidPrefs(applicationContext))
        setContent { App(model) }
    }
}
