package com.aitrackingsystem.app

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.CreateDocument
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * One for the whole app: its clock goes on when the screen is left, as whoever copies a password goes to another app with it. When it
 * runs out in the background the app cannot see what is in the clipboard, only empty it: then something else goes too that was copied since.
 */
internal object SecretClip {
    private val clock = Handler(Looper.getMainLooper())
    private const val LABEL = "vault"
    private var ends: Runnable? = null

    fun copy(context: Context, text: String, after: Long = CLIP_MS) {
        val clips = context.applicationContext.getSystemService(ClipboardManager::class.java)
        clips.setPrimaryClip(ClipData.newPlainText(LABEL, text).apply { description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) } })
        ends?.let(clock::removeCallbacks)
        ends = Runnable {
            ends = null
            val there = clips.primaryClipDescription
            if (there == null || there.label == LABEL) clips.clearPrimaryClip()
        }.also { clock.postDelayed(it, after) }
    }
}

@Composable
actual fun rememberSecretCopy(): (String) -> Unit {
    val context = LocalContext.current
    return remember(context) { { SecretClip.copy(context, it) } }
}

/** What waits for the person to have picked a file. In memory: ended meanwhile, the app asks again. */
private class Picking {
    var text: String? = null
    var done: (Boolean) -> Unit = {}
    var read: (String?) -> Unit = {}
}

/** Longer is no page of a kit. */
private const val MAX_KIT = 128 * 1024

@Composable
actual fun rememberKitFiles(): KitFiles {
    val context = LocalContext.current.applicationContext
    val scope: CoroutineScope = rememberCoroutineScope()
    val now = remember { Picking() }
    fun off(work: suspend () -> Unit) { scope.launch { work() } }
    val save = rememberLauncherForActivityResult(CreateDocument("text/plain")) { uri: Uri? ->
        val text = now.text
        now.text = null
        off {
            val written = uri != null && text != null && withContext(Dispatchers.IO) {
                runCatching { context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(text.encodeToByteArray()) } }.isSuccess
            }
            now.done(written)
        }
    }
    val open = rememberLauncherForActivityResult(OpenDocument()) { uri: Uri? ->
        off {
            now.read(if (uri == null) null else withContext(Dispatchers.IO) {
                runCatching { context.contentResolver.openInputStream(uri)!!.use { it.readNBytes(MAX_KIT).decodeToString() } }.getOrNull()
            })
        }
    }
    return remember(save, open) {
        KitFiles({ name, text, done -> now.text = text; now.done = done; save.launch(name) }, { read -> now.read = read; open.launch(arrayOf("text/plain", "application/octet-stream")) })
    }
}

@Composable
actual fun watchedScreen(pictured: () -> Unit): Boolean = false
