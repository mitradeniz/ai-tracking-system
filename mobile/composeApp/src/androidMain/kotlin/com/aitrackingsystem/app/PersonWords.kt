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
        Confirm.SetUp -> PersonWords(getString(Res.string.finger_set_up), null, getString(Res.string.finger_set_up_text), cancel)
        Confirm.SignIn -> PersonWords(getString(Res.string.finger_sign_in), null, getString(Res.string.finger_sign_in_text), cancel)
        is Confirm.Answer -> PersonWords(getString(Res.string.finger_answer, what.task, what.option ?: getString(Res.string.choice_approve)), what.question, what.detail, cancel)
        is Confirm.LetIn -> PersonWords(getString(if (what.computer) Res.string.finger_let_in_computer else Res.string.finger_let_in, what.name), what.code, null, cancel)
        is Confirm.TakeOut -> PersonWords(getString(Res.string.finger_take_out, what.name), what.code, null, cancel)
        Confirm.TurnOff -> PersonWords(getString(Res.string.finger_turn_off), null, null, cancel)
    }
}
