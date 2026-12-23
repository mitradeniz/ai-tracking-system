package com.aitrackingsystem.app

import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Confirm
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
            what.name, what.code, if (what.name == null) getString(Res.string.finger_unknown) else null, cancel,
        )
        Confirm.TurnOff -> PersonWords(getString(Res.string.finger_turn_off), cancel = cancel, own = true)
    }
}

/** In the dialog, when all of it was on a page before. */
suspend fun wasRead(settings: Settings): String {
    useLanguage(settings.language)
    return getString(Res.string.finger_read)
}
