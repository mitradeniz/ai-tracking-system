package com.aitrackingsystem.app

import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.PersonWords
import org.jetbrains.compose.resources.getString

/** What the phone's own dialog says beside the fingerprint: what is being signed, not only that something is. */
suspend fun personWords(what: Confirm, settings: Settings): PersonWords {
    useLanguage(settings.language)
    val cancel = getString(Res.string.cancel)
    return when (what) {
        Confirm.SetUp -> PersonWords(getString(Res.string.finger_set_up), text = getString(Res.string.finger_set_up_text), cancel = cancel, own = true)
        Confirm.SignIn -> PersonWords(getString(Res.string.finger_sign_in), text = getString(Res.string.finger_sign_in_text), cancel = cancel, own = true)
        is Confirm.Answer -> PersonWords(
            getString(what.need?.let(::needWords) ?: Res.string.finger_right),
            what.project,
            // One line each, whatever stands in the chat's option.
            getString(Res.string.finger_answer, (what.option ?: getString(Res.string.choice_approve)).replace('\n', ' ')) + "\n" + listOfNotNull(what.chat, what.task).joinToString(" · "),
            listOfNotNull(what.question?.let { q -> reasonWords(q).let { (r, args) -> if (r == null) q else getString(r, *args.toTypedArray()) } }, what.detail).joinToString("\n").ifEmpty { null },
            cancel,
        )
        is Confirm.Message -> {
            val images = if (what.images == 0) null else getString(if (what.text.isEmpty()) Res.string.finger_only_images else Res.string.finger_images, what.images)
            PersonWords(
                getString(if (what.change) Res.string.finger_message_change else Res.string.finger_message), what.project, images, what.text.ifEmpty { null }, cancel,
                // The number first: the words are cut, it is not.
                brief = listOfNotNull(images, what.text.ifEmpty { null }?.let { getString(Res.string.finger_begins, it.replace(Regex("\\s+"), " ")) }).joinToString("\n"),
            )
        }
        is Confirm.Access -> PersonWords(
            getString(Res.string.access_title), what.project,
            // The new one first: it is what counts, and a chat's long name must not push it out.
            getString(Res.string.finger_access, getString(accessName(what.to)), getString(accessName(what.from))) + "\n" + what.chat,
            getString(accessWords(what.to)) + "\n" + getString(Res.string.access_goes_on), cancel,
        )
        is Confirm.Request -> {
            val r = what.request
            val (text, args) = requestWords(r)
            val does = getString(text, *args.toTypedArray())
            val (who, by) = askerWords(r)
            PersonWords(
                getString(if (what.approve) Res.string.request_approve else Res.string.request_decline), what.project,
                if (what.approve) does else getString(Res.string.finger_request_not, does),
                (r.shown.changes.orEmpty().map { c -> (listOf(c.id) + changeWords(c).map { (t, arg) -> getString(t, arg) }).joinToString(" · ") } + getString(who, *by.toTypedArray())).joinToString("\n"),
                cancel,
            )
        }
        is Confirm.LetIn -> PersonWords(
            getString(if (what.computer) Res.string.finger_let_in_computer else Res.string.finger_let_in), what.name, what.code,
            listOfNotNull(
                getString(Res.string.finger_may_computer).takeIf { what.computer },
                getString(Res.string.finger_may_strong).takeIf { what.strong },
                getString(Res.string.finger_may_phone).takeIf { !what.computer && !what.strong },
            ).joinToString("\n"),
            cancel,
        )
        is Confirm.TakeOut -> PersonWords(
            getString(if (what.name == null) Res.string.finger_take_out_unknown else if (what.computer) Res.string.finger_take_out_computer else Res.string.finger_take_out),
            what.name, what.code, (listOfNotNull(if (what.name == null) getString(Res.string.finger_unknown) else null) + along(what.along, what.stranded)).joinToString("\n").ifEmpty { null }, cancel,
        )
        is Confirm.RemoveProject -> PersonWords(getString(Res.string.finger_remove_project), what.name ?: what.id ?: getString(Res.string.project_unopened), text = getString(Res.string.finger_remove_project_text), cancel = cancel)
        is Confirm.TurnOff -> PersonWords(getString(Res.string.finger_turn_off), text = along(what.along).joinToString("\n").ifEmpty { null }, cancel = cancel, own = what.along.isEmpty())
    }
}

/** As alongText, for the dialog. */
private suspend fun along(devices: List<DeviceView>, stranded: Boolean = false): List<String> {
    val names = devices.filter { !it.own }.map { if (it.known) it.name else getString(Res.string.device_unknown_code, it.code) }
    return listOfNotNull(
        if (names.isEmpty()) null else getString(Res.string.device_along, names.joinToString(", ")),
        if (devices.none { it.own }) null else getString(if (stranded) Res.string.device_along_stranded else Res.string.device_along_own),
    )
}

/** In the dialog, when all of it was on a page before. */
suspend fun wasRead(settings: Settings): String {
    useLanguage(settings.language)
    return getString(Res.string.finger_read)
}
