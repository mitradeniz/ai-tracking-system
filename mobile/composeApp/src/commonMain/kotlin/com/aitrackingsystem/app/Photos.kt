package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap

/** A picture the person chose, read and made ready to send when it is asked for: JPEG or PNG, upright, at most MAX_IMAGE_SIDE long. Null: it cannot be read. */
typealias Picked = suspend () -> ByteArray?

/** Where pictures come from: the system's own screens hand over what the person picked. Only an iPhone's camera asks for a permission. */
class Photos(
    /** The system's photo picker, for at most that many. */
    val pick: (room: Int) -> Unit,
    /** The phone's camera app; null: there is none. */
    val camera: (() -> Unit)?,
)

/** Null: this phone's app cannot attach pictures. */
@Composable
expect fun rememberPhotos(onPicked: (List<Picked>) -> Unit): Photos?

/** A picture to show, no larger than needed; null when it is none. Takes its time: not on the main thread. */
expect fun pictureOf(bytes: ByteArray, side: Int): ImageBitmap?

/** Puts a text on the phone's clipboard. */
@Composable
expect fun rememberCopy(): (String) -> Unit
