package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.RingPart
import org.jetbrains.compose.resources.StringResource

/** The design's example plan, for an eye that only shows a look. */
internal val EXAMPLE_RING = List(3) { RingPart.Done } + listOf(RingPart.You, RingPart.Run, RingPart.You) + List(3) { RingPart.Wait }

internal val LookChoice.words: StringResource
    get() = when (this) {
        LookChoice.Phone -> Res.string.look_phone
        LookChoice.Light -> Res.string.look_light
        LookChoice.Dark -> Res.string.look_dark
        LookChoice.Holo -> Res.string.look_holo
        LookChoice.Liquid -> Res.string.look_liquid
    }

/** What else there is to know of it; the others say it with their name. */
private val LookChoice.more: StringResource?
    get() = when (this) {
        LookChoice.Phone -> Res.string.look_phone_text
        LookChoice.Holo -> Res.string.look_holo_text
        LookChoice.Liquid -> Res.string.look_liquid_text
        else -> null
    }

/** Light, dark or as the phone is, and the looks that are always one of them. The whole app is in what is chosen, at once. */
@Composable
fun LookScreen(settings: Settings, back: () -> Unit) = Scrolling(gap = 20) {
    BackTo(stringResource(Res.string.settings), back)
    Title(stringResource(Res.string.set_look), 28.sp)
    Box(Modifier.fillMaxWidth(), Alignment.Center) { Eye(EXAMPLE_RING, EyeMood.Watching, if (wide) 132.dp else 96.dp, spoken = false) }
    Choices(listOf(LookChoice.Phone, LookChoice.Light, LookChoice.Dark), settings)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Small(stringResource(Res.string.look_others))
        Choices(listOf(LookChoice.Holo, LookChoice.Liquid), settings)
    }
}

@Composable
private fun Choices(all: List<LookChoice>, settings: Settings) = OneOf(all, settings.look, { settings.choose(it) }) { choice ->
    Column(Modifier.weight(1f)) {
        Text(stringResource(choice.words), color = Look.current.colors.strong)
        choice.more?.let { Small(stringResource(it)) }
    }
}
