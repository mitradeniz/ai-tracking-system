package com.aitrackingsystem.app

import android.app.assist.AssistStructure
import android.app.assist.AssistStructure.ViewNode
import android.content.Context
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.FormField
import com.aitrackingsystem.shared.FormWants
import com.aitrackingsystem.shared.hostOf
import com.aitrackingsystem.shared.wantsOf

/** A form of another app that asks for something of the vault: where it is, and which of its fields. */
class Form(val place: FillPlace, val wants: FormWants<AutofillId>)

/** What stands under the field: that the vault can be opened, not whether it has something for this place. */
suspend fun offerText(settings: Settings): String {
    speakIn(settings.language)
    return getString(Res.string.fill_offer)
}

/** What of a screen the system gave the app to look at. Null: there is no sign-in on it, or it is not known for certain where it belongs. */
fun formOf(context: Context, screen: AssistStructure, focused: AutofillId?): Form? {
    val app = screen.activityComponent?.packageName ?: return null
    if (app == context.packageName) return null
    val fields = mutableListOf<FormField<AutofillId>>()
    val sites = mutableSetOf<Pair<String?, String>>()
    var nameless = false
    fun look(n: ViewNode, above: Pair<String?, String>?, seen: Boolean) {
        val own = n.webDomain?.takeIf { it.isNotEmpty() }?.let { n.webScheme to it }
        val site = own ?: above
        site?.let { sites += it }
        // Part of a page that does not say whose it is, as one from a file: no form of the app that shows it.
        if (site == null && n.htmlInfo != null) nameless = true
        val shown = seen && n.visibility == View.VISIBLE
        val id = n.autofillId
        if (id != null && n.autofillType == View.AUTOFILL_TYPE_TEXT) fields += FormField(id, site, own != null, hintsOf(n), isSecret(n), shown && n.isEnabled, if (focused == null) n.isFocused else id == focused)
        for (i in 0 until n.childCount) look(n.getChildAt(i), site, shown)
    }
    for (i in 0 until screen.windowNodeCount) screen.getWindowNodeAt(i).rootViewNode?.let { look(it, null, true) }
    if (nameless) return null
    val wants = wantsOf(fields, sites.isNotEmpty()) ?: return null
    val place = placeOf(context, app, sites) ?: return null
    return Form(place, wants)
}

/** Where a form belongs. An app that is no browser we know can show pages too, and say of them what it wants: nothing is filled in there. */
internal fun placeOf(context: Context, app: String, sites: Set<Pair<String?, String>>): FillPlace? = when {
    sites.isNotEmpty() -> hostOf(sites)?.takeIf { isBrowser(context, app) }?.let { FillPlace.Site(it, app) }
    isBrowserName(app) -> null
    else -> appIds(context, app).takeIf { it.isNotEmpty() }?.let { FillPlace.App(app, it.toSet()) }
}

/** What a view says of itself, and what stands in the page: one attribute can have several words. */
private fun hintsOf(n: ViewNode): Set<String> = (n.autofillHints.orEmpty().toList() + n.htmlInfo?.attributes.orEmpty().filter { it.first == "autocomplete" }.mapNotNull { it.second })
    .flatMap { it.lowercase().split(' ') }.filter { it.isNotEmpty() }.toSet()

/** TYPE_TEXT_VARIATION_VISIBLE_PASSWORD is none: apps give it to the field for the account, so that the keyboard suggests nothing. */
private fun isSecret(n: ViewNode): Boolean {
    if (n.htmlInfo?.attributes.orEmpty().any { it.first == "type" && it.second.equals("password", ignoreCase = true) }) return true
    val kind = n.inputType and (InputType.TYPE_MASK_CLASS or InputType.TYPE_MASK_VARIATION)
    return kind in setOf(
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
        InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD,
    )
}
