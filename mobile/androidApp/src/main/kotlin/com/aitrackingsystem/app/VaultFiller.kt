package com.aitrackingsystem.app

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.Field
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.Presentations
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import androidx.activity.compose.setContent
import androidx.annotation.RequiresApi
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.Filled
import com.aitrackingsystem.shared.FormKeeps
import com.aitrackingsystem.shared.FormWants
import com.aitrackingsystem.shared.VaultAble
import com.aitrackingsystem.shared.VaultView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/**
 * Android's autofill: asked by the system when the person is in a field of another app. It never answers with anything of the vault, nor
 * whether there is something for this place: the vault is locked then, and says that only to the person (docs/cloud/vault.md). What it
 * offers is to open the vault, and only where a sign-in is, and where it is known for certain whose it is. What the person types there themself
 * it hears only when they tell the system that they want it kept, and it goes to [KeepActivity].
 */
class VaultFiller : AutofillService() {
    private val app get() = application as TrackerApp
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun onFillRequest(request: FillRequest, cancel: CancellationSignal, callback: FillCallback) {
        // What an old browser shows only as a picture of its address bar is not believed.
        val form = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA || request.flags and FillRequest.FLAG_COMPATIBILITY_MODE_REQUEST != 0) null else request.fillContexts.lastOrNull()?.let { formOf(this, it.structure, it.focusedId) }
        if (form == null) return callback.onSuccess(null)
        val work = scope.launch {
            // The app may have been started for this only just now.
            val v = withTimeoutOrNull(3_000) { app.model.vault?.view?.first { it.stage != VaultView.Stage.Loading } }
            callback.onSuccess(if (v == null || v.able != VaultAble.Ready || v.stage == VaultView.Stage.None || v.stage == VaultView.Stage.Out) null else answer(form, v))
        }
        cancel.setOnCancelListener { work.cancel() }
    }

    @RequiresApi(Build.VERSION_CODES.BAKLAVA)
    private suspend fun answer(form: Form, v: VaultView): FillResponse? {
        val offer = form.wants?.takeIf { v.count > 0 }?.let { offer(form, it) }
        val keeps = form.keeps?.takeIf { v.stage == VaultView.Stage.Ready || v.stage == VaultView.Stage.Behind }
        if (offer == null && keeps == null) return null
        return FillResponse.Builder().apply {
            offer?.let(::addDataset)
            keeps?.let { setSaveInfo(watched(form.place, it)) }
        }.build()
    }

    /** What the system is to look out for. It asks the person by itself, with the page's address, and says nothing to this app before their yes. */
    private fun watched(place: FillPlace, keeps: FormKeeps<AutofillId>): SaveInfo {
        val kind = (if (keeps.secrets.isEmpty()) 0 else SaveInfo.SAVE_DATA_TYPE_PASSWORD) or if (keeps.accounts.isEmpty()) 0 else SaveInfo.SAVE_DATA_TYPE_USERNAME
        val all = keeps.secrets.map { it.id } + keeps.accounts
        val info = SaveInfo.Builder(kind, arrayOf(all.first()))
        if (all.size > 1) info.setOptionalIds(all.drop(1).toTypedArray())
        // Only an account: nobody is asked, and the system holds it until the page with the password, whose question it then is.
        if (keeps.secrets.isEmpty()) return info.setFlags(SaveInfo.FLAG_DELAY_SAVE).build()
        if (place is FillPlace.Site) info.setDescription(place.host)
        // An app can take the sign-in away and stay on the same screen. A browser says itself when a form was sent.
        else info.setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE)
        return info.build()
    }

    @RequiresApi(Build.VERSION_CODES.BAKLAVA)
    private suspend fun offer(form: Form, wants: FormWants<AutofillId>): Dataset {
        val says = offerText(app.settings)
        val row = Presentations.Builder().setMenuPresentation(
            RemoteViews(packageName, R.layout.fill_row).apply { setTextViewText(R.id.fill_row_text, says) },
        ).build()
        // The app whose form it is gets this to start it: for this form alone, and nothing of it can be changed there.
        val opens = PendingIntent.getActivity(this, 0, FillActivity.of(this, form.place, wants), PendingIntent.FLAG_IMMUTABLE)
        val set = Dataset.Builder(row).setAuthentication(opens.intentSender)
        for (id in listOfNotNull(wants.account, wants.password)) set.setField(id, Field.Builder().build())
        return set.build()
    }

    /** The person said yes to the system. What they typed waits in memory for the page that opens now, and the app that starts it gets only its name. */
    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        val typed = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) null else typedIn(this, request.fillContexts.map { it.structure })
        if (typed == null) return callback.onSuccess()
        callback.onSuccess(PendingIntent.getActivity(this, 0, KeepActivity.of(this, app.typed.hold(typed)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT).intentSender)
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }
}

/** The page over the other app: it opens the vault, and gives the system what goes into the form when the person said yes. */
@RequiresApi(Build.VERSION_CODES.BAKLAVA)
class FillActivity : UnlistedActivity() {
    private val app get() = application as TrackerApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setHideOverlayWindows(true)
        val form = formIn(intent)
        val vault = app.model.vault
        // Only for the app that it was made for, whoever else came by it: what is filled in goes back to the one that started this.
        if (form == null || vault == null || callingPackage != form.first.app || (form.first as? FillPlace.Site)?.let { !isBrowser(this, it.app) } == true) return finish()
        setContent {
            FillApp(vault, app.settings, app.reader, form.first, form.second.password != null) { filled ->
                if (filled != null) setResult(RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, set(form.second, filled)))
                finish()
            }
        }
    }

    private fun set(wants: FormWants<AutofillId>, filled: Filled): Dataset {
        val nothing = Presentations.Builder().setMenuPresentation(RemoteViews(packageName, R.layout.fill_row)).build()
        fun field(text: String) = Field.Builder().setValue(AutofillValue.forText(text)).build()
        return Dataset.Builder(nothing).apply {
            wants.account?.let { if (filled.account.isNotEmpty()) setField(it, field(filled.account)) }
            wants.password?.let { id -> filled.password?.let { setField(id, field(it)) } }
        }.build()
    }

    /** Left in any way, the vault is locked again, as it is when the app itself is left. */
    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            if (!app.visible) app.model.vault?.lock()
            finish()
        }
    }

    companion object {
        private const val APP = "app"
        private const val HOST = "host"
        private const val ACCOUNT = "account"
        private const val PASSWORD = "password"

        /** An address of its own for each: else the system would take a later one for the same, and change what an app holds already. */
        internal fun of(service: AutofillService, place: FillPlace, wants: FormWants<AutofillId>) = Intent(service, FillActivity::class.java)
            .setData(Uri.Builder().scheme("aitrack").authority("fill").appendPath(UUID.randomUUID().toString()).build())
            .putExtra(APP, place.app).putExtra(HOST, (place as? FillPlace.Site)?.host).putExtra(ACCOUNT, wants.account).putExtra(PASSWORD, wants.password)
    }

    private fun formIn(intent: Intent): Pair<FillPlace, FormWants<AutofillId>>? {
        val name = intent.getStringExtra(APP) ?: return null
        val host = intent.getStringExtra(HOST)
        // Looked at anew: the app can have been changed for another one since.
        val place = if (host != null) FillPlace.Site(host, name) else FillPlace.App(name, appIds(this, name).toSet())
        return place to FormWants(intent.getParcelableExtra(ACCOUNT, AutofillId::class.java), intent.getParcelableExtra(PASSWORD, AutofillId::class.java))
    }
}
