package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.uikit.LocalUIViewController
import com.aitrackingsystem.shared.MAX_IMAGES
import com.aitrackingsystem.shared.MAX_IMAGE_SIDE
import com.aitrackingsystem.shared.bytesOf
import com.aitrackingsystem.shared.dataOf
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.useContents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.jetbrains.compose.resources.decodeToImageBitmap
import platform.CoreGraphics.CGRectMake
import platform.CoreGraphics.CGSizeMake
import platform.Foundation.NSData
import platform.Foundation.NSItemProvider
import platform.PhotosUI.PHPickerConfiguration
import platform.PhotosUI.PHPickerFilter
import platform.PhotosUI.PHPickerResult
import platform.PhotosUI.PHPickerViewController
import platform.PhotosUI.PHPickerViewControllerDelegateProtocol
import platform.UIKit.UIColor
import platform.UIKit.UIGraphicsImageRenderer
import platform.UIKit.UIGraphicsImageRendererFormat
import platform.UIKit.UIGraphicsImageRendererFormatRangeStandard
import platform.UIKit.UIImage
import platform.UIKit.UIImageJPEGRepresentation
import platform.UIKit.UIImagePNGRepresentation
import platform.UIKit.UIImagePickerController
import platform.UIKit.UIImagePickerControllerDelegateProtocol
import platform.UIKit.UIImagePickerControllerOriginalImage
import platform.UIKit.UIImagePickerControllerSourceType
import platform.UIKit.UINavigationControllerDelegateProtocol
import platform.UIKit.UIPasteboard
import platform.UIKit.UIPasteboardOptionLocalOnly
import platform.UIKit.UIViewController
import platform.darwin.NSObject
import kotlin.coroutines.resume
import kotlin.math.max

/** As the desktop app: a PNG up to this size stays one, a larger one becomes a JPEG. */
private const val MAX_PNG_BYTES = 4 * 1024 * 1024

/** What a camera writes; the rest (a screenshot, a drawing) stays a PNG where it can. */
private val PHOTOS = listOf("public.jpeg", "public.heic", "public.heif", "public.avif")

@Composable
actual fun rememberPhotos(onPicked: (List<Picked>) -> Unit): Photos? {
    val picked by rememberUpdatedState(onPicked)
    val at = LocalUIViewController.current
    val chooser = remember(at) { Chooser(at) { picked(it) } }
    val hasCamera = remember { UIImagePickerController.isSourceTypeAvailable(UIImagePickerControllerSourceType.UIImagePickerControllerSourceTypeCamera) }
    return Photos(pick = chooser::library, camera = if (hasCamera) chooser::camera else null)
}

/** Opens the system's picker or camera over the app. Both only hold this weakly, so it is kept with the screen. */
private class Chooser(private val at: UIViewController, private val onPicked: (List<Picked>) -> Unit) :
    NSObject(), PHPickerViewControllerDelegateProtocol, UIImagePickerControllerDelegateProtocol, UINavigationControllerDelegateProtocol {

    fun library(room: Int) {
        val wanted = PHPickerConfiguration().apply {
            filter = PHPickerFilter.imagesFilter
            selectionLimit = room.coerceIn(1, MAX_IMAGES).toLong()
        }
        at.presentViewController(PHPickerViewController(wanted).also { it.delegate = this }, true, null)
    }

    fun camera() {
        val camera = UIImagePickerController()
        camera.sourceType = UIImagePickerControllerSourceType.UIImagePickerControllerSourceTypeCamera
        camera.delegate = this
        at.presentViewController(camera, true, null)
    }

    override fun picker(picker: PHPickerViewController, didFinishPicking: List<*>) {
        picker.dismissViewControllerAnimated(true, null)
        val chosen = didFinishPicking.filterIsInstance<PHPickerResult>().map { it.itemProvider }
        if (chosen.isNotEmpty()) onPicked(chosen.map { p -> { p.image()?.let { ready(it, photo = PHOTOS.any(p::hasItemConformingToTypeIdentifier)) } } })
    }

    // The photo comes as pixels: no file of it is written.
    override fun imagePickerController(picker: UIImagePickerController, didFinishPickingMediaWithInfo: Map<Any?, *>) {
        picker.dismissViewControllerAnimated(true, null)
        (didFinishPickingMediaWithInfo[UIImagePickerControllerOriginalImage] as? UIImage)?.let { photo -> onPicked(listOf({ ready(photo, photo = true) })) }
    }

    override fun imagePickerControllerDidCancel(picker: UIImagePickerController) = picker.dismissViewControllerAnimated(true, null)
}

private suspend fun NSItemProvider.image(): UIImage? = suspendCancellableCoroutine { waiting ->
    val loading = loadDataRepresentationForTypeIdentifier("public.image") { data: NSData?, _ -> waiting.resume(data?.let { UIImage.imageWithData(it) }) }
    waiting.invokeOnCancellation { loading.cancel() }
}

/**
 * Made anew from its pixels: upright, smaller when it is large, in sRGB, and without anything that stood in the file. What is sent is
 * cleaned once more (shared: onlyThePicture).
 */
private suspend fun ready(image: UIImage, photo: Boolean): ByteArray? = withContext(Dispatchers.Default) {
    if (!photo) image.drawn(MAX_IMAGE_SIDE, flat = false)?.let(::UIImagePNGRepresentation)?.takeIf { it.length <= MAX_PNG_BYTES.toULong() }?.let { return@withContext bytesOf(it) }
    val flat = image.drawn(MAX_IMAGE_SIDE, flat = true) ?: return@withContext null
    listOf(0.9, 0.8, 0.6).firstNotNullOfOrNull { q -> UIImageJPEGRepresentation(flat, q)?.takeIf { it.length <= MAX_PNG_BYTES.toULong() } }?.let(::bytesOf)
}

/** At most "side" long. "flat": white where it is transparent, as a JPEG has no transparency. */
@OptIn(ExperimentalForeignApi::class)
private fun UIImage.drawn(side: Int, flat: Boolean): UIImage? {
    val (w, h) = size.useContents { width * scale to height * scale }
    if (w < 1 || h < 1) return null
    val by = (side / max(w, h)).coerceAtMost(1.0)
    val (toW, toH) = max(1.0, (w * by).toInt().toDouble()) to max(1.0, (h * by).toInt().toDouble())
    // Made small while it is read: a large photo is never in memory whole.
    val small = (if (by < 1) imageByPreparingThumbnailOfSize(CGSizeMake(toW, toH)) else this) ?: return null
    val format = UIGraphicsImageRendererFormat.defaultFormat().apply {
        scale = 1.0
        opaque = flat
        preferredRange = UIGraphicsImageRendererFormatRangeStandard
    }
    val all = CGRectMake(0.0, 0.0, toW, toH)
    return UIGraphicsImageRenderer(bounds = all, format = format).imageWithActions { context ->
        if (flat) {
            UIColor.whiteColor.setFill()
            context?.fillRect(all)
        }
        small.drawInRect(all)
    }
}

actual fun pictureOf(bytes: ByteArray, side: Int): ImageBitmap? =
    runCatching { UIImage.imageWithData(dataOf(bytes))?.drawn(side, flat = false)?.let(::UIImagePNGRepresentation)?.let { bytesOf(it).decodeToImageBitmap() } }.getOrNull()

/** Stays on this phone: iOS would hand it to the person's other devices. */
@Composable
actual fun rememberCopy(): (String) -> Unit = { UIPasteboard.generalPasteboard.setItems(listOf(mapOf("public.utf8-plain-text" to it)), mapOf(UIPasteboardOptionLocalOnly to true)) }
