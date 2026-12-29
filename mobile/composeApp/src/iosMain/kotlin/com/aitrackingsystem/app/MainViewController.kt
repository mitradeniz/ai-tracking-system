package com.aitrackingsystem.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.window.ComposeUIViewController
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.EnclavePersonKey
import com.aitrackingsystem.shared.EnclaveVaultKeys
import com.aitrackingsystem.shared.FilePrefs
import com.aitrackingsystem.shared.IosPrefs
import com.aitrackingsystem.shared.KeyPlace
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.PhoneKeys
import com.aitrackingsystem.shared.ProtectedFiles
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.beginTogether
import com.aitrackingsystem.shared.vaultFolder
import com.aitrackingsystem.shared.watchNetworks
import kotlinx.cinterop.ExperimentalForeignApi
import platform.Foundation.NSNotificationCenter
import platform.Foundation.NSOperationQueue
import platform.UIKit.UIApplicationDidBecomeActiveNotification
import platform.UIKit.UIApplicationDidEnterBackgroundNotification
import platform.UIKit.UIApplicationWillEnterForegroundNotification
import platform.UIKit.UIApplicationWillResignActiveNotification
import platform.UIKit.UIColor
import platform.UIKit.UIView
import platform.UIKit.UIViewController

/** The app for as long as it runs, made once by Swift (iosApp/iOSApp.swift) with the Secure Enclave's keys. */
class Tracker(private val keys: PhoneKeys) {
    private val prefs = IosPrefs()
    private val last = FilePrefs("last")
    private val vault = ProtectedFiles(vaultFolder())
    private val reader = Reader()
    private val settings: Settings
    private var now by mutableStateOf<Pair<AppModel, Drafts>?>(null)
    private var visible = true
    private var network: String? = null
    private var screen: UIViewController? = null
    private var cover: UIView? = null

    init {
        beginTogether(keys, prefs, last, vault)
        settings = Settings(prefs)
        now = newModel()?.let { it to Drafts() }
        val center = NSNotificationCenter.defaultCenter
        center.addObserverForName(UIApplicationDidEnterBackgroundNotification, null, NSOperationQueue.mainQueue) { show(false) }
        center.addObserverForName(UIApplicationWillEnterForegroundNotification, null, NSOperationQueue.mainQueue) { show(true) }
        // The list of recent apps shows the app as it is before iOS says that it left. So it does under Face ID, which the vault asks for itself.
        center.addObserverForName(UIApplicationWillResignActiveNotification, null, NSOperationQueue.mainQueue) { if (secrets()) cover(true) }
        center.addObserverForName(UIApplicationDidBecomeActiveNotification, null, NSOperationQueue.mainQueue) { cover(false) }
        watchNetworks {
            network = it
            now?.first?.network(it)
        }
    }

    private fun newModel(): AppModel? {
        val signer = keys.signer() ?: return null
        val crypto = keys.crypto() ?: return null
        return AppModel(signer, crypto, prefs, cache = last, person = EnclavePersonKey(keys.person(), reader) { personWords(it, settings) }, vaultKeys = EnclaveVaultKeys(keys.vault()) { personWords(it, settings) }, vaultFiles = vault).also {
            it.network(network)
            it.foreground(visible)
        }
    }

    private fun show(on: Boolean) {
        visible = on
        cover(!on)
        // The keys may have been out of reach when the app was started, before the phone was unlocked.
        if (on && now == null) now = newModel()?.let { it to Drafts() }
        now?.first?.foreground(on)
        // The screen, which would do it, is not drawn any more.
        if (!on) now?.second?.vault?.locked()
    }

    private fun secrets(): Boolean {
        val (model, drafts) = now ?: return false
        val v = model.vault?.view?.value ?: return false
        return !v.busy && (v.open || v.fresh != null || v.found != null || drafts.vault.kitWords.isNotEmpty())
    }

    /** The picture iOS takes of the app for the list of recent apps shows nothing of it, whatever page it is on. */
    @OptIn(ExperimentalForeignApi::class)
    private fun cover(on: Boolean) {
        cover?.removeFromSuperview()
        val window = screen?.view?.window
        cover = if (!on || window == null) null else UIView(window.bounds).also {
            it.backgroundColor = UIColor.blackColor
            window.addSubview(it)
        }
    }

    /** The phone was taken out: new keys, and so a new code. */
    private fun startAnew() {
        keys.forget()
        last.clear()
        now = newModel()?.let { it to Drafts((now?.second?.number ?: 0) + 1) }
    }

    private fun places() = (if (keys.hardware) KeyPlace.Hardware else KeyPlace.Software).let { KeyPlaces(signs = it, opens = it) }

    fun viewController(): UIViewController = ComposeUIViewController {
        when (val n = now) {
            null -> NoKeys(settings)
            else -> App(n.first, settings, n.second, ::startAnew, reader = reader, keys = ::places)
        }
    }.also { screen = it }
}
