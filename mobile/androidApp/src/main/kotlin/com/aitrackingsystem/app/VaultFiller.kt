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
import android.service.autofill.SaveRequest
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import androidx.activity.compose.setContent
import androidx.annotation.RequiresApi
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.Filled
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
 * offers is to open the vault, and only where a sign-in is, and where it is known for certain whose it is.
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
            val there = v != null && v.able == VaultAble.Ready && v.count > 0 && v.stage != VaultView.Stage.None && v.stage != VaultView.Stage.Out
            callback.onSuccess(if (there) offer(form) else null)
        }
        cancel.setOnCancelListener { work.cancel() }
    }

    @RequiresApi(Build.VERSION_CODES.BAKLAVA)
    private suspend fun offer(form: Form): FillResponse {
        val says = offerText(app.settings)
        val row = Presentations.Builder().setMenuPresentation(
            RemoteViews(packageName, R.layout.fill_row).apply { setTextViewText(R.id.fill_row_text, says) },
        ).build()
        // The app whose form it is gets this to start it: for this form alone, and nothing of it can be changed there.
        val opens = PendingIntent.getActivity(this, 0, FillActivity.of(this, form), PendingIntent.FLAG_IMMUTABLE)
        val set = Dataset.Builder(row).setAuthentication(opens.intentSender)
        for (id in listOfNotNull(form.wants.account, form.wants.password)) set.setField(id, Field.Builder().build())
        return FillResponse.Builder().addDataset(set.build()).build()
    }

    /** Never asked for: a password that was typed somewhere is not taken from there. */
    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) = callback.onSuccess()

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
        if (form == null || vault == null || callingPackage != form.place.app || (form.place as? FillPlace.Site)?.let { !isBrowser(this, it.app) } == true) return finish()
        setContent {
            FillApp(vault, app.settings, app.reader, form.place, form.wants.password != null) { filled ->
                if (filled != null) setResult(RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, set(form.wants, filled)))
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
        internal fun of(service: AutofillService, form: Form) = Intent(service, FillActivity::class.java)
            .setData(Uri.Builder().scheme("aitrack").authority("fill").appendPath(UUID.randomUUID().toString()).build())
            .putExtra(APP, form.place.app).putExtra(HOST, (form.place as? FillPlace.Site)?.host).putExtra(ACCOUNT, form.wants.account).putExtra(PASSWORD, form.wants.password)
    }

    private fun formIn(intent: Intent): Form? {
        val name = intent.getStringExtra(APP) ?: return null
        val host = intent.getStringExtra(HOST)
        // Looked at anew: the app can have been changed for another one since.
        val place = if (host != null) FillPlace.Site(host, name) else FillPlace.App(name, appIds(this, name).toSet())
        return Form(place, FormWants(intent.getParcelableExtra(ACCOUNT, AutofillId::class.java), intent.getParcelableExtra(PASSWORD, AutofillId::class.java)))
    }
}
