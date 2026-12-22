package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import org.jetbrains.compose.resources.decodeToImageBitmap
import platform.UIKit.UIPasteboard

// Not compiled yet, as the rest of the iOS part (mobile/README.md).

/** Not written yet (PHPickerViewController, UIImagePickerController): the app then has no button for it. */
@Composable
actual fun rememberPhotos(onPicked: (List<Picked>) -> Unit): Photos? = null

actual fun pictureOf(bytes: ByteArray, side: Int): ImageBitmap? = runCatching { bytes.decodeToImageBitmap() }.getOrNull()

@Composable
actual fun rememberCopy(): (String) -> Unit = { UIPasteboard.generalPasteboard.string = it }
