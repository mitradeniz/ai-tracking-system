package com.aitrackingsystem.app

import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.PersonWords
import com.aitrackingsystem.shared.VaultStep
import com.aitrackingsystem.shared.seenText

/** What the phone's own dialog says beside the fingerprint: what is being signed, not only that something is. */
suspend fun personWords(what: Confirm, settings: Settings): PersonWords {
    speakIn(settings.language)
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
        is Confirm.Vault -> vaultWords(what, cancel)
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
    speakIn(settings.language)
    return getString(Res.string.finger_read)
}

/** Of the vault: the item's name is the person's own word, and is cut to the one line that the dialog has for it. */
private suspend fun vaultWords(what: Confirm.Vault, cancel: String): PersonWords {
    val (title, text) = when (what.step) {
        VaultStep.Make -> Res.string.vault_finger_make to getString(Res.string.vault_finger_make_text)
        VaultStep.Unlock -> Res.string.vault_finger_unlock to getString(Res.string.vault_finger_unlock_text)
        VaultStep.Show -> Res.string.vault_finger_show to null
        VaultStep.Copy -> Res.string.vault_finger_copy to getString(Res.string.vault_finger_copy_text)
        // The name of a site or a package: plain by the rules of both.
        VaultStep.Fill -> Res.string.vault_finger_fill to getString(Res.string.vault_finger_fill_text, what.where.orEmpty())
        VaultStep.Keep -> Res.string.vault_finger_keep to getString(Res.string.vault_finger_keep_text)
        VaultStep.Save -> Res.string.vault_finger_save to null
        VaultStep.TakeIn -> Res.string.vault_finger_take to getString(Res.string.vault_finger_take_text, what.count)
        VaultStep.Delete -> Res.string.vault_finger_delete to null
        VaultStep.Choose -> Res.string.vault_finger_choose to null
        VaultStep.Trial -> Res.string.vault_finger_trial to null
        VaultStep.Tried -> Res.string.vault_finger_tried to getString(Res.string.vault_finger_tried_text)
        VaultStep.OpenAll -> Res.string.vault_finger_open_all to if (what.count == 0) getString(Res.string.vault_finger_open_all_keys) else getString(Res.string.vault_finger_open_all_text, what.count)
        VaultStep.CloseAll -> Res.string.vault_finger_close_all to getString(Res.string.vault_finger_close_all_text, what.count)
        VaultStep.NewKit -> Res.string.vault_finger_new_kit to getString(Res.string.vault_finger_new_kit_text)
        VaultStep.TakeOut -> Res.string.vault_finger_take_out to null
        VaultStep.Again -> Res.string.vault_finger_again to getString(Res.string.vault_finger_again_text, what.count)
        VaultStep.LetIn -> Res.string.vault_finger_let_service to getString(Res.string.vault_finger_let_service_text)
        VaultStep.AskIn -> Res.string.vault_finger_ask_in to getString(Res.string.vault_finger_ask_in_text)
        VaultStep.LetPhone -> Res.string.vault_finger_let_phone to getString(Res.string.vault_finger_let_phone_text)
        VaultStep.JoinLists -> Res.string.vault_finger_join to getString(Res.string.vault_finger_join_text)
        VaultStep.ServiceOut -> Res.string.vault_finger_service_out to null
        // The names of the addresses are plain by the rules of the card.
        VaultStep.OpenToChats -> Res.string.vault_finger_to_chats to what.where
        VaultStep.CloseToChats -> Res.string.vault_finger_from_chats to null
        VaultStep.Approve -> Res.string.vault_finger_approve to getString(Res.string.vault_finger_approve_text, what.where.orEmpty(), what.count)
        VaultStep.FillBrowser -> Res.string.vault_finger_browser to getString(Res.string.vault_finger_browser_text, what.where.orEmpty())
        VaultStep.FillCode -> Res.string.vault_finger_browser_code to getString(Res.string.vault_finger_browser_text, what.where.orEmpty())
        VaultStep.OpenOffer -> Res.string.vault_finger_offer to getString(Res.string.vault_finger_offer_text, what.where.orEmpty())
        VaultStep.ServiceOn -> Res.string.vault_finger_service_on to null
    }
    val about = (what.title ?: what.names.joinToString(", ").ifEmpty { null })?.let(::seenText)?.replace(Regex("\\s+"), " ")?.let { if (it.length > 28) it.take(27).trimEnd() + "…" else it }
    // An iPhone shows the title alone, and writes it into its log: the code says which request it is, and to nobody else what it is about.
    return PersonWords(what.code?.let { getString(title, it) } ?: getString(title), about, text = text, cancel = cancel, own = true)
}
