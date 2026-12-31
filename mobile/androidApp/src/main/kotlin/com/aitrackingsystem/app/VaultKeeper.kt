package com.aitrackingsystem.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.annotation.RequiresApi
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.KeptAs
import com.aitrackingsystem.shared.Typed
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * What the person typed into another app and has not decided on yet: one at a time, in memory only, and under a name that nobody can guess. It goes
 * with the page that asks about it, and by itself when that page does not come.
 */
class TypedHere {
    private val clock = Handler(Looper.getMainLooper())
    private var held: Pair<String, Typed>? = null

    fun hold(typed: Typed): String {
        val name = UUID.randomUUID().toString()
        held = name to typed
        clock.removeCallbacksAndMessages(null)
        clock.postDelayed({ drop(name) }, WAITS)
        return name
    }

    /** For the page that asks. From here on it goes with that page. */
    fun of(name: String?): Typed? = held?.takeIf { it.first == name }?.second?.also { clock.removeCallbacksAndMessages(null) }

    fun drop(name: String?) {
        if (held?.first == name) held = null
    }

    private companion object { const val WAITS = 60_000L }
}

/** The page over the other app: it asks whether and where what was typed is kept. Left in any way, that is forgotten and the vault is locked. */
@RequiresApi(Build.VERSION_CODES.BAKLAVA)
class KeepActivity : UnlistedActivity() {
    private val app get() = application as TrackerApp
    private val name get() = intent.data?.lastPathSegment

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setHideOverlayWindows(true)
        val typed = app.typed.of(name)
        val vault = app.model.vault
        if (typed == null || vault == null) return finish()
        setContent { KeepApp(vault, app.settings, app.reader, typed, called(typed.place), ::close) }
    }

    private fun close(kept: KeptAs?) {
        if (kept != null) MainScope().launch { Toast.makeText(app, keptText(app.settings, kept), Toast.LENGTH_SHORT).show() }
        finish()
    }

    /** An app by the name it gives itself; the page says its package too. */
    private fun called(place: FillPlace) = if (place is FillPlace.Site) place.host else runCatching { packageManager.run { getApplicationLabel(getApplicationInfo(place.app, 0)).toString() } }.getOrDefault(place.app)

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            if (!app.visible) app.model.vault?.lock()
            finish()
        }
    }

    /** Here and not when the page is destroyed, as the system can take long for that. What the page itself shows goes too. */
    override fun finish() {
        super.finish()
        app.typed.drop(name)
        setContentView(View(this))
    }

    companion object {
        internal fun of(context: Context, name: String) = Intent(context, KeepActivity::class.java).setData(Uri.Builder().scheme("aitrack").authority("keep").appendPath(name).build())
    }
}
