package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VaultView

/** What of the vault goes with this phone's pairing, or with its key that signs. */
internal enum class VaultLoss {
    /** There is no vault on this phone. */
    None,

    /** Its copy and its keys: the recovery page brings them back. */
    Copy,

    /** The same, but the newest page was not tried yet, and may not even have been seen: a recovery whose answer got lost can be completed by itself. */
    Untried,

    /** A recovery was not finished: these may be the only keys that the vault has. */
    OnlyKeys;

    /** Nobody may be able to open the vault afterwards: who goes on says first that they know. */
    val grave: Boolean get() = this == Untried || this == OnlyKeys
}

internal fun lossOf(v: VaultView?): VaultLoss = when {
    v == null || v.stage == VaultView.Stage.Loading -> VaultLoss.None
    v.unsure -> VaultLoss.OnlyKeys
    v.stage == VaultView.Stage.None -> VaultLoss.None
    v.stage == VaultView.Stage.Setup -> VaultLoss.Untried
    else -> VaultLoss.Copy
}

@Composable
internal fun viewOf(vault: VaultModel?): VaultView? {
    val v by (vault ?: return null).view.collectAsState()
    return v
}

/** To be read before the person says yes; empty: nothing goes. "refused": the hub does not take this phone any more. "key": only the key that signs goes. */
@Composable
internal fun lossText(v: VaultView?, refused: Boolean, key: Boolean = false): String = when (lossOf(v)) {
    VaultLoss.None -> ""
    VaultLoss.Copy -> stringResource(if (key) Res.string.loss_key else Res.string.loss_copy)
    VaultLoss.Untried -> stringResource(if (key) Res.string.loss_key else Res.string.loss_copy) + "\n" + stringResource(Res.string.loss_untried) + " " + stringResource(if (refused) Res.string.loss_only_refused else Res.string.loss_untried_try)
    VaultLoss.OnlyKeys -> stringResource(Res.string.loss_only) + " " + stringResource(if (refused) Res.string.loss_only_refused else Res.string.loss_only_finish)
} + if (v != null && v.waiting > 0 && lossOf(v) != VaultLoss.None) "\n" + stringResource(Res.string.loss_waits, v.waiting) else ""
