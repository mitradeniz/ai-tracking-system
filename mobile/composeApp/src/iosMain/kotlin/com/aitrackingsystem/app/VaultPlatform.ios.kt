package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.uikit.LocalUIViewController
import com.aitrackingsystem.shared.CSV_BYTES
import com.aitrackingsystem.shared.bytesOf
import com.aitrackingsystem.shared.dataOf
import kotlinx.cinterop.ExperimentalForeignApi
import platform.Foundation.NSData
import platform.Foundation.NSDataWritingAtomic
import platform.Foundation.NSDataWritingFileProtectionComplete
import platform.Foundation.NSDate
import platform.Foundation.NSFileManager
import platform.Foundation.NSFileSize
import platform.Foundation.NSNotificationCenter
import platform.Foundation.NSNumber
import platform.Foundation.NSOperationQueue
import platform.Foundation.NSTemporaryDirectory
import platform.Foundation.NSURL
import platform.Foundation.dataWithContentsOfURL
import platform.Foundation.dateWithTimeIntervalSinceNow
import platform.Foundation.writeToFile
import platform.UIKit.UIApplicationUserDidTakeScreenshotNotification
import platform.UIKit.UIDocumentPickerDelegateProtocol
import platform.UIKit.UIDocumentPickerViewController
import platform.UIKit.UIPasteboard
import platform.UIKit.UIPasteboardOptionExpirationDate
import platform.UIKit.UIPasteboardOptionLocalOnly
import platform.UIKit.UIScreen
import platform.UIKit.UIScreenCapturedDidChangeNotification
import platform.UIKit.UIViewController
import platform.UniformTypeIdentifiers.UTTypeCommaSeparatedText
import platform.UniformTypeIdentifiers.UTTypeData
import platform.UniformTypeIdentifiers.UTTypePlainText
import platform.darwin.NSObject

/** Stays on this phone, and iOS takes it out by itself, whether the app runs then or not. */
@Composable
actual fun rememberSecretCopy(): (String) -> Unit = {
    UIPasteboard.generalPasteboard.setItems(
        listOf(mapOf("public.utf8-plain-text" to it)),
        mapOf(UIPasteboardOptionLocalOnly to true, UIPasteboardOptionExpirationDate to NSDate.dateWithTimeIntervalSinceNow(CLIP_MS / 1000.0)),
    )
}

@Composable
actual fun watchedScreen(pictured: () -> Unit): Boolean {
    var recorded by remember { mutableStateOf(UIScreen.mainScreen.captured) }
    val tell by rememberUpdatedState(pictured)
    DisposableEffect(Unit) {
        val center = NSNotificationCenter.defaultCenter
        val seen = listOf(
            center.addObserverForName(UIScreenCapturedDidChangeNotification, null, NSOperationQueue.mainQueue) { recorded = UIScreen.mainScreen.captured },
            center.addObserverForName(UIApplicationUserDidTakeScreenshotNotification, null, NSOperationQueue.mainQueue) { tell() },
        )
        onDispose { seen.forEach(center::removeObserver) }
    }
    return recorded
}

@Composable
actual fun rememberKitFiles(): KitFiles {
    val at = LocalUIViewController.current
    val pages = remember(at) { KitPicker(at) }
    return remember(pages) { KitFiles(pages::save, pages::open, pages::table) }
}

/** Longer is no page of a kit. */
private const val MAX_KIT = 128 * 1024

/** Opens the system's own file browser over the app. It holds this only weakly, so it is kept with the screen. */
@OptIn(ExperimentalForeignApi::class)
private class KitPicker(private val at: UIViewController) : NSObject(), UIDocumentPickerDelegateProtocol {
    private var picked: ((NSURL?) -> Unit)? = null

    /** iOS moves a file that is there: it is written closed, and gone from here when the person has chosen. */
    fun save(name: String, text: String, done: (Boolean) -> Unit) {
        val files = NSFileManager.defaultManager
        val folder = NSTemporaryDirectory() + "kit"
        files.removeItemAtPath(folder, null)
        files.createDirectoryAtPath(folder, true, null, null)
        val path = "$folder/$name"
        if (!dataOf(text.encodeToByteArray()).writeToFile(path, NSDataWritingAtomic or NSDataWritingFileProtectionComplete, null)) return done(false)
        show(UIDocumentPickerViewController(forExportingURLs = listOf(NSURL.fileURLWithPath(path)), asCopy = true)) {
            files.removeItemAtPath(folder, null)
            done(it != null)
        }
    }

    fun open(read: (String?) -> Unit) = show(UIDocumentPickerViewController(forOpeningContentTypes = listOf(UTTypePlainText, UTTypeData), asCopy = true)) { url ->
        // A copy that iOS made for the app: read and deleted.
        val text = url?.let(NSData::dataWithContentsOfURL)?.takeIf { it.length <= MAX_KIT.toULong() }?.let { bytesOf(it).decodeToString() }
        url?.let { NSFileManager.defaultManager.removeItemAtURL(it, null) }
        read(text)
    }

    /** Where it is: "asCopy" would leave one in the app's own folder. Nothing is deleted here, as it is the person's own file. */
    fun table(read: (ByteArray?) -> Unit) = show(UIDocumentPickerViewController(forOpeningContentTypes = listOf(UTTypeCommaSeparatedText, UTTypePlainText, UTTypeData), asCopy = false)) { url ->
        if (url == null) return@show
        val may = url.startAccessingSecurityScopedResource()
        val size = (NSFileManager.defaultManager.attributesOfItemAtPath(url.path.orEmpty(), null)?.get(NSFileSize) as? NSNumber)?.longLongValue
        // One that is too large is not read: only that it is, is told.
        val bytes = if (size == null) null else if (size > CSV_BYTES) ByteArray(CSV_BYTES + 1) else NSData.dataWithContentsOfURL(url)?.let(::bytesOf)
        if (may) url.stopAccessingSecurityScopedResource()
        read(bytes)
    }

    private fun show(picker: UIDocumentPickerViewController, then: (NSURL?) -> Unit) {
        picked = then
        picker.delegate = this
        at.presentViewController(picker, true, null)
    }

    private fun end(url: NSURL?) = picked.also { picked = null }?.invoke(url)

    override fun documentPicker(controller: UIDocumentPickerViewController, didPickDocumentsAtURLs: List<*>) {
        end(didPickDocumentsAtURLs.firstOrNull() as? NSURL)
    }

    override fun documentPickerWasCancelled(controller: UIDocumentPickerViewController) {
        end(null)
    }
}
