package com.aitrackingsystem.app

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.MAX_IMAGE_SIDE
import com.aitrackingsystem.shared.Phone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jetbrains.compose.resources.stringResource

/** An image of a message, small; tapped, it is shown large. One of the computer's is asked for when it comes into view. */
@Composable
fun ChatImage(phone: Phone, project: String, image: Attached, reaches: Boolean, width: Dp = 132.dp, height: Dp = 92.dp) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(10.dp)
    var tries by remember(image) { mutableIntStateOf(0) }
    var bytes by remember(image) { mutableStateOf((image as? Attached.New)?.bytes) }
    var small by remember(image) { mutableStateOf<ImageBitmap?>(null) }
    var lost by remember(image) { mutableStateOf(false) }
    var large by remember(image) { mutableStateOf(false) }
    LaunchedEffect(image, reaches, tries) {
        if (small != null) return@LaunchedEffect
        val b = bytes ?: if (reaches) phone.image(project, (image as Attached.Kept).id) else null
        bytes = b
        small = b?.let { withContext(Dispatchers.Default) { pictureOf(it, 480) } }
        lost = small == null && reaches
    }
    val shown = small
    val box = Modifier.size(width, height).clip(shape).background(c.panel).border(1.dp, c.line, shape)
    if (shown != null) {
        Image(shown, stringResource(Res.string.chat_image), box.clickable(role = Role.Button, onClickLabel = stringResource(Res.string.chat_image_open)) { large = true }, contentScale = ContentScale.Crop)
    } else {
        val says = stringResource(if (lost) Res.string.chat_image_lost else if (reaches) Res.string.chat_image_loading else Res.string.chat_image_away)
        Box(box.clickable(lost, role = Role.Button) { lost = false; bytes = null; tries += 1 }.padding(6.dp), Alignment.Center) {
            Text(says, color = c.soft, fontSize = 11.sp, lineHeight = 14.sp, textAlign = TextAlign.Center)
        }
    }
    if (large) bytes?.let { LargeImage(it) { large = false } }
}

/** The whole screen: two fingers make it larger, a tap closes it. */
@Composable
private fun LargeImage(bytes: ByteArray, close: () -> Unit) = Dialog(close, DialogProperties(usePlatformDefaultWidth = false)) {
    val picture by produceState<ImageBitmap?>(null, bytes) { value = withContext(Dispatchers.Default) { pictureOf(bytes, MAX_IMAGE_SIDE) } }
    var scale by remember { mutableStateOf(1f) }
    var moved by remember { mutableStateOf(Offset.Zero) }
    val says = stringResource(Res.string.chat_image)
    val closes = stringResource(Res.string.say_close)
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, 6f)
                    val far = Offset(size.width * (scale - 1) / 2, size.height * (scale - 1) / 2)
                    moved = (moved + pan).let { Offset(it.x.coerceIn(-far.x, far.x), it.y.coerceIn(-far.y, far.y)) }
                }
            }
            .pointerInput(Unit) { detectTapGestures { close() } }
            .semantics { contentDescription = says; onClick(closes) { close(); true } },
        Alignment.Center,
    ) {
        picture?.let { Image(it, null, Modifier.fillMaxSize().graphicsLayer { scaleX = scale; scaleY = scale; translationX = moved.x; translationY = moved.y }, contentScale = ContentScale.Fit) }
    }
}
