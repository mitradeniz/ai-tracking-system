package com.aitrackingsystem.app

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateOffsetAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import com.aitrackingsystem.app.res.Res
import com.aitrackingsystem.app.res.eye_bad
import com.aitrackingsystem.app.res.eye_closed
import com.aitrackingsystem.app.res.eye_half
import com.aitrackingsystem.app.res.eye_looking
import com.aitrackingsystem.app.res.eye_nothing
import com.aitrackingsystem.app.res.eye_you
import com.aitrackingsystem.app.res.progress_none
import com.aitrackingsystem.app.res.progress_says
import com.aitrackingsystem.app.res.project_no_board
import com.aitrackingsystem.shared.Progress
import com.aitrackingsystem.shared.RingArc
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.ringArcs
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.collectLatest
import org.jetbrains.compose.resources.pluralStringResource

enum class EyeMood {
    /** The manager is on, and waits for something to happen. */
    Watching,

    /** The manager looks at something now: everything moves faster. */
    Busy,

    /** Half closed: about to stop, or waiting to be let in. */
    Half,

    /** No connection, or the manager is off. */
    Closed,
}

/** Where the eye looks, in the drawing's units (the eye is 120 wide). */
enum class EyeGaze(internal val x: Float, internal val y: Float) {
    Ahead(0f, 0f), Down(0f, 6f), Left(-8f, 2f), Right(8f, 2f), Up(0f, -5f)
}

/**
 * The eye with the tasks around it, one part of the ring each. Made for 40 to 320 dp. It takes its colors
 * from the look it is in (LookTheme), holds still when the phone's animations are off, and tells a screen
 * reader what it shows; "spoken" is false where the words next to it say the same.
 */
@Composable
fun Eye(ring: List<RingPart>, mood: EyeMood, size: Dp, modifier: Modifier = Modifier, gaze: EyeGaze = EyeGaze.Ahead, spoken: Boolean = true) {
    val arcs = remember(ring) { ringArcs(ring) }
    Eye(mood, size, modifier, gaze, if (spoken) eyeWords(ring, mood) else null, runs = RingPart.Run in ring) { c, m -> ring(c, arcs, m) }
}

/** The eye of one project: the ring is a bar of how far it is. A screen reader hears that; null: no board has come yet. */
@Composable
fun ProjectEye(progress: Progress?, mood: EyeMood, size: Dp, modifier: Modifier = Modifier, gaze: EyeGaze = EyeGaze.Ahead) {
    val arcs = remember(progress) { progress?.arcs().orEmpty() }
    Eye(mood, size, modifier, gaze, progressWords(progress), runs = false) { c, _ -> bar(c, arcs) }
}

/** "85% done", or that there is nothing to do or to know. */
@Composable
fun progressWords(progress: Progress?): String = when {
    progress == null -> stringResource(Res.string.project_no_board)
    progress.total == 0 -> stringResource(Res.string.progress_none)
    else -> stringResource(Res.string.progress_says, progress.percent)
}

/** "runs": something in the ring moves, also around a closed eye. */
@Composable
private fun Eye(mood: EyeMood, size: Dp, modifier: Modifier, gaze: EyeGaze, words: String?, runs: Boolean, ring: DrawScope.(LookColors, EyeMotion) -> Unit) {
    val look = Look.current
    val open = mood == EyeMood.Watching || mood == EyeMood.Busy
    val motion = remember { EyeMotion() }
    // The closed eye of Ra has nothing that moves, unless a task runs.
    Moving(motion, on = open || !look.ra || runs, busy = mood == EyeMood.Busy)
    val to by animateOffsetAsState(Offset(gaze.x, gaze.y), tween(350, easing = Ease))
    Canvas(
        modifier.size(size).then(
            if (words == null) Modifier else Modifier.semantics {
                contentDescription = words
                role = Role.Image
            },
        ),
    ) {
        withTransform({
            translate((this@Canvas.size.width - this@Canvas.size.minDimension) / 2, (this@Canvas.size.height - this@Canvas.size.minDimension) / 2)
            scale(this@Canvas.size.minDimension / 120f, this@Canvas.size.minDimension / 120f, Offset.Zero)
        }) {
            val c = look.colors
            // The eye of Ra is the same on a light ground: white on its black disc.
            val e = if (look.ra) Look.Ra.colors else c
            if (look.ra) disc(e) else ticks(c, motion)
            ring(c, motion)
            when {
                mood == EyeMood.Half -> halfEye(e)
                mood == EyeMood.Closed -> closedEye(e)
                look.ra -> eyeOfRa(e, motion, to)
                else -> openEye(c, motion, to, busy = mood == EyeMood.Busy)
            }
        }
    }
}

/** "2 tasks wait for you": what the eye shows, in words. */
@Composable
fun eyeWords(ring: List<RingPart>, mood: EyeMood): String {
    val you = ring.count { it == RingPart.You }
    val bad = ring.count { it == RingPart.Bad }
    return listOfNotNull(
        when (mood) {
            EyeMood.Watching -> null
            EyeMood.Busy -> stringResource(Res.string.eye_looking)
            EyeMood.Half -> stringResource(Res.string.eye_half)
            EyeMood.Closed -> stringResource(Res.string.eye_closed)
        },
        if (you > 0) pluralStringResource(Res.plurals.eye_you, you, you) else null,
        if (bad > 0) pluralStringResource(Res.plurals.eye_bad, bad, bad) else null,
    ).joinToString(", ").ifEmpty { stringResource(Res.string.eye_nothing) }
}

// ---- Movement

private val Ease = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)
private val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)

/** Where each movement is in its round (0 to 1); at 0 the eye is at rest, open and looking ahead. */
@Stable
private class EyeMotion {
    var spin by mutableFloatStateOf(0f)
    var blink by mutableFloatStateOf(0f)
    var wander by mutableFloatStateOf(0f)
    var pulse by mutableFloatStateOf(0f)

    /** Goes on from where it is: the eye does not jump when it starts or stops being busy. */
    fun step(seconds: Float, busy: Boolean) {
        spin = (spin + seconds / if (busy) 4f else 16f) % 1f
        blink = (blink + seconds / 6.5f) % 1f
        wander = (wander + seconds / if (busy) 3.4f else 9f) % 1f
        pulse = (pulse + seconds / 1.6f) % 1f
    }

    fun rest() {
        spin = 0f
        blink = 0f
        wander = 0f
        pulse = 0f
    }

    /** How open the lids are: they close and open in the last 7% of the round. */
    val lids get() = keyframes(blink, 0f to 1f, 0.93f to 1f, 0.965f to 0.06f, 1f to 1f)

    /** A look around: to the right, to the left, and back. */
    val lookX get() = keyframes(wander, 0f to 0f, 0.28f to 0f, 0.34f to 4f, 0.56f to 4f, 0.62f to -4f, 0.84f to -4f, 0.9f to 0f, 1f to 0f)
    val lookY get() = keyframes(wander, 0f to 0f, 0.28f to 0f, 0.34f to 1f, 0.84f to 1f, 0.9f to 0f, 1f to 0f)

    val runAlpha get() = keyframes(pulse, 0f to 1f, 0.5f to 0.35f, 1f to 1f)
}

/** The value at "at", eased in and out between two frames, as CSS does it. */
private fun keyframes(at: Float, vararg frames: Pair<Float, Float>): Float {
    val next = frames.indexOfFirst { it.first > at }
    if (next <= 0) return frames.last().second
    val (t0, v0) = frames[next - 1]
    val (t1, v1) = frames[next]
    return if (v0 == v1) v0 else v0 + (v1 - v0) * EaseInOut.transform((at - t0) / (t1 - t0))
}

@Composable
private fun Moving(motion: EyeMotion, on: Boolean, busy: Boolean) {
    val fast by rememberUpdatedState(busy)
    LaunchedEffect(on) {
        if (!on) return@LaunchedEffect motion.rest()
        // The phone's own setting: 0 with "Remove animations". It can change while the app is open.
        val setting = currentCoroutineContext()[MotionDurationScale]
        // Read once out here: on Android the first read writes the value down, which snapshotFlow does not allow.
        setting?.scaleFactor
        snapshotFlow { setting?.scaleFactor ?: 1f }.collectLatest { slower ->
            if (slower == 0f) return@collectLatest motion.rest()
            var last = 0L
            while (true) withInfiniteAnimationFrameNanos { now ->
                if (last != 0L) motion.step((now - last) / 1e9f / slower, fast)
                last = now
            }
        }
    }
}

// ---- The drawing, in units of 120 by 120, as in the design

private fun path(d: String) = PathParser().parsePathString(d).toPath()

private val Middle = Offset(60f, 60f)
private val Lids by lazy { path("M14 60 Q60 10 106 60 Q60 110 14 60 Z") }
private val HalfFace by lazy { path("M14 60 Q60 60 106 60 Q60 104 14 60 Z") }
private val HalfIris by lazy { path("M41 61 A20 20 0 0 0 79 61 Z") }
private val HalfPupil by lazy { path("M51 61 A9 9 0 0 0 69 61 Z") }
private val HalfLid by lazy { path("M12 60 Q60 57 108 60") }
private val ClosedLid by lazy { path("M16 58 Q60 92 104 58") }
private val Lashes by lazy { path("M29 69 L24 77 M44 75.5 L41 84.5 M60 78 L60 87.5 M76 75.5 L79 84.5 M91 69 L96 77") }
private val RaBrow by lazy { path("M26 44 Q59 25 102 38 L102 43 Q60 32 27 48 Z") }
private val RaDrop by lazy { path("M48 69 L50.5 68 L51 92 Q51 98 46 98 Q41 98 42 93 Z") }
private val RaSpiral by lazy { path("M64 71 Q67 86 80 90 Q93 93 95 84 Q96 77 89 76 Q83 76 84 82") }
private val RaLids by lazy { path("M26 60 Q56 38 94 55 Q64 79 26 60 Z") }
private val RaCorner by lazy { path("M92 54 L108 54 L108 58.5 L92 59.5 Z") }

private val TickStroke = Stroke(2.4f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(1f, 6.54f)))
private val RayStroke = Stroke(7f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(0.9f, 1.9f)))
private val LidStroke = Stroke(2.2f, join = StrokeJoin.Round)

private fun DrawScope.ticks(c: LookColors, m: EyeMotion) = rotate(m.spin * 360f, Middle) {
    drawCircle(c.main, 48f, Middle, alpha = 0.4f, style = TickStroke)
}

private fun DrawScope.disc(c: LookColors) {
    drawCircle(c.disc, 49f, Middle)
    drawCircle(c.discEdge, 49f, Middle, style = Stroke(1f))
}

private fun DrawScope.ring(c: LookColors, arcs: List<RingArc>, m: EyeMotion) {
    // In the design's order: what waits for the person is over the rest.
    for (part in listOf(RingPart.Wait, RingPart.Done, RingPart.Run, RingPart.You, RingPart.Bad)) {
        val color = when (part) {
            RingPart.Wait -> c.ringWait
            RingPart.Done -> c.ringDone
            RingPart.Run -> c.ringRun
            RingPart.You -> c.ringYou
            RingPart.Bad -> c.bad
        }
        for (a in arcs) if (a.part == part) {
            drawArc(
                color, a.start - 90f, a.sweep, useCenter = false,
                topLeft = Offset(5f, 5f), size = Size(110f, 110f),
                alpha = if (part == RingPart.Run) m.runAlpha else 1f,
                style = Stroke(if (part.thick) 6.5f else 3f),
            )
        }
    }
}

private fun DrawScope.bar(c: LookColors, arcs: List<RingArc>) {
    val stroke = Stroke(7f)
    drawCircle(c.barLeft, 55f, Middle, style = stroke)
    for (a in arcs) drawArc(if (a.part == RingPart.Done) c.barDone else c.barRun, a.start - 90f, a.sweep, useCenter = false, topLeft = Offset(5f, 5f), size = Size(110f, 110f), style = stroke)
}

private fun DrawScope.openEye(c: LookColors, m: EyeMotion, gaze: Offset, busy: Boolean) = scale(1f, m.lids, Middle) {
    drawPath(Lids, c.face)
    drawPath(Lids, c.main, style = LidStroke)
    translate(gaze.x + m.lookX, gaze.y + m.lookY) {
        drawCircle(c.iris, 20f, Middle)
        drawCircle(c.deep, 16f, Middle, alpha = 0.55f, style = RayStroke)
        drawCircle(c.core, 20f, Middle, alpha = 0.7f, style = Stroke(1f))
        drawCircle(c.pupil, if (busy) 6.5f else 8.5f, Middle)
        drawCircle(c.glint, 2.8f, Offset(54f, 54f), alpha = 0.9f)
    }
}

private fun DrawScope.eyeOfRa(c: LookColors, m: EyeMotion, gaze: Offset) {
    drawPath(RaBrow, c.main)
    drawPath(RaDrop, c.main)
    drawPath(RaSpiral, c.main, style = Stroke(3.2f, cap = StrokeCap.Round))
    scale(1f, m.lids, Middle) {
        drawPath(RaLids, c.face)
        drawPath(RaLids, c.main, style = Stroke(3f, join = StrokeJoin.Round))
        translate(gaze.x + m.lookX, gaze.y + m.lookY) {
            drawCircle(c.iris, 10.5f, Offset(59f, 58f))
            drawCircle(c.pupil, 5.6f, Offset(59f, 58f))
            drawCircle(c.glint, 1.7f, Offset(56f, 55f))
        }
        drawPath(RaCorner, c.main)
    }
}

private fun DrawScope.halfEye(c: LookColors) {
    drawPath(HalfFace, c.face)
    drawPath(HalfFace, c.main, style = LidStroke)
    drawPath(HalfIris, c.iris)
    drawPath(HalfPupil, c.pupil)
    drawPath(HalfLid, c.main, style = Stroke(3.4f, cap = StrokeCap.Round))
}

private fun DrawScope.closedEye(c: LookColors) {
    drawPath(ClosedLid, c.main, style = Stroke(3f, cap = StrokeCap.Round))
    drawPath(Lashes, c.main, style = Stroke(2.4f, cap = StrokeCap.Round))
}
