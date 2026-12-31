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
import com.aitrackingsystem.shared.FormKeeps
import com.aitrackingsystem.shared.FormWants
import com.aitrackingsystem.shared.KeptAs
import com.aitrackingsystem.shared.Typed
import com.aitrackingsystem.shared.account
import com.aitrackingsystem.shared.goesWith
import com.aitrackingsystem.shared.hostOf
import com.aitrackingsystem.shared.keepsOf
import com.aitrackingsystem.shared.named
import com.aitrackingsystem.shared.password
import com.aitrackingsystem.shared.wantsOf

/** A form of another app: where it is, which of its fields the vault can fill in, and which have something that is worth keeping. */
class Form(val place: FillPlace, val wants: FormWants<AutofillId>?, val keeps: FormKeeps<AutofillId>?)

/** What stands under the field: that the vault can be opened, not whether it has something for this place. */
suspend fun offerText(settings: Settings): String {
    speakIn(settings.language)
    return getString(Res.string.fill_offer)
}

/** What the person reads when it was kept, or was there already. */
suspend fun keptText(settings: Settings, kept: KeptAs): String {
    speakIn(settings.language)
    return getString(when (kept) { KeptAs.New -> Res.string.keep_new; KeptAs.Changed -> Res.string.keep_changed; KeptAs.Same -> Res.string.keep_same })
}

/**
 * What was typed, in the screens that the system kept of it, the oldest first. The account can have been typed on an earlier page of the same site.
 * Null: there is no password in them, or it cannot be told which one it is.
 */
fun typedIn(context: Context, screens: List<AssistStructure>): Typed? {
    val steps = screens.asReversed().mapNotNull { s -> formOf(context, s, null)?.let { f -> f.keeps?.let { Triple(f.place, it, textsIn(s)) } } }
    for ((i, step) in steps.withIndex()) {
        val (place, form, texts) = step
        // One that cannot be told is no reason to take an earlier one for it.
        val password = form.password(texts::get) ?: if (form.secrets.any { !texts[it.id].isNullOrEmpty() }) return null else continue
        val account = steps.drop(i).filter { place.goesWith(it.first) }.firstNotNullOfOrNull { (_, f, t) -> f.account(t::get).takeIf(String::isNotEmpty) }
        return Typed(place, account.orEmpty(), password)
    }
    return null
}

private fun textsIn(screen: AssistStructure): Map<AutofillId, String> = buildMap {
    fun look(n: ViewNode) {
        n.autofillId?.let { id -> n.autofillValue?.takeIf { it.isText }?.let { put(id, it.textValue.toString()) } }
        for (i in 0 until n.childCount) look(n.getChildAt(i))
    }
    for (i in 0 until screen.windowNodeCount) screen.getWindowNodeAt(i).rootViewNode?.let(::look)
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
        if (id != null && n.autofillType == View.AUTOFILL_TYPE_TEXT) fields += FormField(id, site, own != null, hintsOf(n), isSecret(n), shown && n.isEnabled, if (focused == null) n.isFocused else id == focused, namesOf(n))
        for (i in 0 until n.childCount) look(n.getChildAt(i), site, shown)
    }
    for (i in 0 until screen.windowNodeCount) screen.getWindowNodeAt(i).rootViewNode?.let { look(it, null, true) }
    if (nameless) return null
    val page = sites.isNotEmpty()
    val keeps = keepsOf(fields, page)
    // The system asks once for all fields that are watched for keeping: so it hears of the sign-in at once, also when the person is elsewhere in the form.
    val wants = wantsOf(fields, page) ?: keeps?.secrets?.singleOrNull()?.let { pw -> wantsOf(fields.map { it.copy(focused = it.id == pw.id) }, page) }
    if (wants == null && keeps == null) return null
    val place = placeOf(context, app, sites) ?: return null
    return Form(place, wants, keeps)
}

/** Where a form belongs. An app that is no browser we know can show pages too, and say of them what it wants: nothing is filled in there. */
internal fun placeOf(context: Context, app: String, sites: Set<Pair<String?, String>>): FillPlace? = when {
    sites.isNotEmpty() -> hostOf(sites)?.takeIf { isBrowser(context, app) }?.let { FillPlace.Site(it, app) }
    isBrowserName(app) -> null
    else -> appIds(context, app).takeIf { it.isNotEmpty() }?.let { FillPlace.App(app, it.toSet()) }
}

/** What a view says of itself, and what stands in the page: one attribute can have several words. */
private fun hintsOf(n: ViewNode): Set<String> = (n.autofillHints.orEmpty().toList() + n.htmlInfo?.attributes.orEmpty().filter { it.first == "autocomplete" || it.first == "type" && it.second == "email" }.mapNotNull { it.second })
    .flatMap { it.lowercase().split(' ') }.filter { it.isNotEmpty() }.toSet()

private val NAMES = setOf("name", "id", "label", "ua-autofill-hints", "computed-autofill-hints")

/** What else tells what a field is for: its names in the page or the app, what stands at it, and what the browser makes of that. */
private fun namesOf(n: ViewNode): String = named(listOf(n.idEntry, n.hint) + n.htmlInfo?.attributes.orEmpty().filter { it.first in NAMES }.map { it.second })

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
