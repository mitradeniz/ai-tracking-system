package com.aitrackingsystem.app

import android.app.Application
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings as SystemSettings
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.AndroidPrefs
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.FolderFiles
import com.aitrackingsystem.shared.FolderPrefs
import com.aitrackingsystem.shared.KeystoreCrypto
import com.aitrackingsystem.shared.KeystorePersonKey
import com.aitrackingsystem.shared.KeystoreSigner
import com.aitrackingsystem.shared.KeystoreVaultKeys
import com.aitrackingsystem.shared.forgetKeystoreKeys
import com.aitrackingsystem.shared.keystorePlaces
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.io.File

/** One model for as long as the app runs: turning the phone makes a new activity, not a second connection. */
class TrackerApp : Application() {
    private val prefs by lazy { AndroidPrefs(this) }
    val settings by lazy { Settings(prefs) }
    private val now by lazy { mutableStateOf(newModel() to Drafts()) }
    val model get() = now.value.first
    val drafts get() = now.value.second

    /** What is read whole before it is signed. */
    val reader = Reader()

    private val networks by lazy { getSystemService(ConnectivityManager::class.java) }

    /** A screen of the app is in front of the person. */
    @Volatile var visible = false
        private set

    /** The lock screen is there, or the screen is off: what a notification says then can be read by anybody. */
    val locked = MutableStateFlow(true)

    /** Typed into another app, for the person to keep or not. */
    val typed by lazy { TypedHere() }

    val bell by lazy { Bell(this, prefs, settings, R.drawable.ic_notice, ::opens) }

    /** The system has asked about notifications. */
    var askedSystem: Boolean
        get() = prefs.get("alerts.system") == "1"
        set(on) = prefs.set("alerts.system", if (on) "1" else null)

    private val lock by lazy { getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aitrack:hub").apply { setReferenceCounted(false) } }
    private val scope = MainScope()
    private var stages: Job? = null

    private val keys by lazy { FolderPrefs(File(noBackupFilesDir, "keys")) }

    /** A debug build on an emulator, which has no hardware for keys: there the vault can be tried all the same, and says so. */
    private val trying get() = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 && Build.HARDWARE in listOf("ranchu", "goldfish")

    private fun newModel() = AppModel(KeystoreSigner(), KeystoreCrypto(keys), prefs, cache = FolderPrefs(File(noBackupFilesDir, "last")), person = KeystorePersonKey(this, reader, { wasRead(settings) }) { personWords(it, settings) }, vaultKeys = KeystoreVaultKeys(this, reader, { wasRead(settings) }, trying) { personWords(it, settings) }, vaultFiles = FolderFiles(File(noBackupFilesDir, "vault")), awake = { if (settings.alerts && !visible) lock.acquire(it) }).also { m ->
        m.network(networks.activeNetwork?.toString())
        m.foreground(visible)
        stages?.cancel()
        // Paired, or taken out.
        stages = scope.launch { m.state.map { it.stage }.distinctUntilChanged().collect { watch() } }
    }

    fun show(on: Boolean) {
        visible = on
        model.foreground(on)
        // The screen, which would do it, is not drawn any more.
        if (!on) drafts.vault.locked()
    }

    /** "action": what the system just told about the screen. */
    fun lookAtLock(action: String? = null) {
        if (settings.alerts) lock.acquire(3_000)
        locked.value = when (action) {
            Intent.ACTION_SCREEN_OFF -> true
            Intent.ACTION_USER_PRESENT -> false
            else -> !getSystemService(PowerManager::class.java).isInteractive || getSystemService(KeyguardManager::class.java).isKeyguardLocked
        }
    }

    /** Whether the phone or the app started anew since this was asked last: that takes the notifications away. */
    fun startedAnew(): Boolean {
        val now = "${SystemSettings.Global.getInt(contentResolver, SystemSettings.Global.BOOT_COUNT, 0)}-${packageManager.getPackageInfo(packageName, 0).lastUpdateTime}"
        val before = prefs.get("alerts.start")
        if (before != now) prefs.set("alerts.start", now)
        return before != null && before != now
    }

    /** Starts what stays connected while the app is closed, or ends it: as the person wants, and the system lets it. Says which. */
    fun watch(): Boolean {
        val service = Intent(this, Watcher::class.java)
        val on = settings.alerts && model.state.value.stage == UiState.Stage.Ready && getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        if (on) {
            try {
                startForegroundService(service)
            } catch (e: IllegalStateException) {
                // Not from the background, unless the person let the app keep its connection: when it is opened, then.
                scope.launch { bell.coverAll(ending = false) }
            }
        } else {
            stopService(service)
            Woken.cancel(this)
            // Also when the phone was taken out: what it was told is not for it any more.
            bell.clear()
        }
        return on
    }

    fun wakeLater() = Woken.set(this)

    private fun opens(it: Opening?): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        // Its address makes it another one than those of the other tasks and requests.
        if (it == Opening.Vault) intent.setData(Uri.Builder().scheme("aitrack").authority(VAULT).build())
        else if (it != null) intent.setData(Uri.Builder().scheme("aitrack").authority(if (it.request != null) REQUEST else TASK).appendPath(it.project).appendPath(it.request ?: it.task).build())
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    override fun onCreate() {
        super.onCreate()
        networks.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = model.network(network.toString())
            override fun onLost(network: Network) = model.network(networks.activeNetwork?.takeIf { it != network }?.toString())
        }, Handler(Looper.getMainLooper()))
    }

    fun keyPlaces() = keystorePlaces(keys)

    /** The phone was taken out: new keys, and so a new code. */
    fun startAnew() {
        forgetKeystoreKeys(keys)
        now.value = newModel() to Drafts(drafts.number + 1)
    }
}

/** What stands in the address of a notification's tap. */
private const val TASK = "task"
private const val REQUEST = "request"
private const val VAULT = "vault"

class MainActivity : UnlistedActivity() {
    private val app get() = application as TrackerApp
    private lateinit var alerts: PhoneAlerts
    private var opening by mutableStateOf<Opening?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // While the app is in front nothing of another app is drawn over it: not over a code, nor over what is being approved.
        window.setHideOverlayWindows(true)
        // Opened anew, so no camera is open for it: a photo that is still there was left when the app was ended behind one.
        if (savedInstanceState == null) CameraPhoto(this).clear()
        val alerts = PhoneAlerts(this, app).also { alerts = it }
        // Not again when it is made anew, or comes back from the list of recent apps.
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) opening = openingOf(intent)
        setContent { App(app.model, app.settings, app.drafts, app::startAnew, alerts, app.reader, app::keyPlaces, opening) { opening = null } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openingOf(intent)?.let { opening = it }
    }

    private fun openingOf(intent: Intent): Opening? = if (intent.data?.let { it.scheme == "aitrack" && it.authority == VAULT } == true) Opening.Vault else intent.data?.takeIf { it.scheme == "aitrack" && it.pathSegments.size == 2 }?.let { at ->
        val (project, id) = at.pathSegments
        if (at.authority == REQUEST) Opening(project, request = id) else Opening(project, task = id)
    }

    override fun onResume() {
        super.onResume()
        alerts.look()
    }

    /** Only with the focus an app may look at the clipboard. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) SecretClip.look(this)
    }

    override fun onStart() {
        super.onStart()
        app.show(true)
    }

    override fun onStop() {
        super.onStop()
        // Turned only: it is in front again in a moment, and the vault does not lock for that.
        if (!isChangingConfigurations) app.show(false)
    }
}
