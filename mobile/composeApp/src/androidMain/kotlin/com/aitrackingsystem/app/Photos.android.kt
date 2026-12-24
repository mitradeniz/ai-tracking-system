package com.aitrackingsystem.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import com.aitrackingsystem.shared.MAX_IMAGES
import com.aitrackingsystem.shared.MAX_IMAGE_SIDE
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** As the desktop app: a PNG up to this size stays one, a larger one becomes a JPEG. */
private const val MAX_PNG_BYTES = 4 * 1024 * 1024

@Composable
actual fun rememberPhotos(onPicked: (List<Picked>) -> Unit): Photos? {
    val context = LocalContext.current.applicationContext
    fun read(uris: List<Uri>) = onPicked(uris.map { uri -> { withContext(Dispatchers.IO) { ready(ImageDecoder.createSource(context.contentResolver, uri)) } } })
    // The picker for several does not take "one".
    val several = rememberLauncherForActivityResult(PickMultipleVisualMedia(MAX_IMAGES)) { if (it.isNotEmpty()) read(it) }
    val one = rememberLauncherForActivityResult(PickVisualMedia()) { if (it != null) read(listOf(it)) }
    // Kept by name: the system may end this app while the camera is open.
    var taking by rememberSaveable { mutableStateOf<String?>(null) }
    val folder = remember(context) { File(context.cacheDir, "camera") }
    val camera = rememberLauncherForActivityResult(TakePicture()) { taken ->
        val file = taking?.let { File(folder, it) }
        taking = null
        if (file != null && !taken) file.delete()
        if (file != null && taken) onPicked(listOf({ withContext(Dispatchers.IO) { ready(ImageDecoder.createSource(file)).also { file.delete() } } }))
    }
    val hasCamera = remember(context) { Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(context.packageManager) != null }
    return Photos(
        pick = { room ->
            if (room > 1) several.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly, room.coerceAtMost(MAX_IMAGES))) else one.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
        },
        camera = if (!hasCamera) null else {
            {
                folder.mkdirs()
                // What was left when the app was ended in between: a photo is here only until it is attached.
                folder.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 3_600_000 }?.forEach { it.delete() }
                val name = "${System.currentTimeMillis()}.jpg"
                taking = name
                camera.launch(FileProvider.getUriForFile(context, context.packageName + ".photos", File(folder, name)))
            }
        },
    )
}

/**
 * Made anew from its pixels: upright (the decoder turns it as its Exif says), smaller when it is large, and
 * without anything that stood in the file. What is sent is cleaned once more (shared: onlyThePicture).
 */
private fun ready(source: ImageDecoder.Source): ByteArray? = runCatching {
    var type = ""
    val b = ImageDecoder.decodeBitmap(source) { d, info, _ ->
        type = info.mimeType
        d.fit(info, MAX_IMAGE_SIDE)
        d.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
    }
    // A photo's second picture for bright screens would be written behind the first.
    if (Build.VERSION.SDK_INT >= 34) b.gainmap = null
    fun written(format: Bitmap.CompressFormat, quality: Int, of: Bitmap = b) = ByteArrayOutputStream().also { of.compress(format, quality, it) }.toByteArray()
    val photo = type == "image/jpeg" || type == "image/heic" || type == "image/heif" || type == "image/avif"
    if (!photo) written(Bitmap.CompressFormat.PNG, 100).let { if (it.size <= MAX_PNG_BYTES) return it }
    // A JPEG has no transparency: white behind it, not black.
    val flat = if (!b.hasAlpha()) b else Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888).also { Canvas(it).apply { drawColor(Color.WHITE); drawBitmap(b, 0f, 0f, null) } }
    listOf(90, 80, 60).firstNotNullOfOrNull { q -> written(Bitmap.CompressFormat.JPEG, q, flat).takeIf { it.size <= MAX_PNG_BYTES } }
}.getOrNull()

private fun ImageDecoder.fit(info: ImageDecoder.ImageInfo, side: Int) {
    allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    val (w, h) = info.size.width to info.size.height
    val scale = side.toFloat() / maxOf(w, h)
    if (scale < 1) setTargetSize((w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1))
}

actual fun pictureOf(bytes: ByteArray, side: Int): ImageBitmap? =
    runCatching { ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { d, info, _ -> d.fit(info, side) }.asImageBitmap() }.getOrNull()

@Composable
actual fun rememberCopy(): (String) -> Unit {
    val context = LocalContext.current.applicationContext
    return { text -> (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText(null, text)) }
}
