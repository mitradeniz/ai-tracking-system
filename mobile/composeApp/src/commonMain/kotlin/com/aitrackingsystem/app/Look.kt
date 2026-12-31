package com.aitrackingsystem.app

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.app.res.Res
import com.aitrackingsystem.app.res.inter_bold
import com.aitrackingsystem.app.res.inter_medium
import com.aitrackingsystem.app.res.inter_regular
import com.aitrackingsystem.app.res.jetbrains_mono_bold
import com.aitrackingsystem.app.res.jetbrains_mono_medium
import com.aitrackingsystem.app.res.jetbrains_mono_regular
import org.jetbrains.compose.resources.Font

/** The three looks, as in the desktop app; Ra has a light one too. Everything they differ in is in this file. [LookChoice]: what the person chose. */
enum class Look(val colors: LookColors, val mono: Boolean, val radius: Dp, val buttonRadius: Dp) {
    /** Green on black. */
    Holo(
        LookColors(
            dark = true,
            bg = Color(0xFF020A04), panel = Color(0xFF05160A), panel2 = Color(0xFF071C0D), mine = Color(0xFF0A2A13), line = Color(0xFF1C5A2D),
            text = Color(0xFFC8FFD2), strong = Color(0xFFEAFFEF), soft = Color(0xFF86C795),
            main = Color(0xFF00FF41), ink = Color(0xFF00210A), warn = Color(0xFFFFD166), onWarn = Color(0xFF1E1400), bad = Color(0xFFFF6B6B), onBad = Color(0xFF2B0000),
            veil = Color(0xFF000803).copy(alpha = 0.78f),
            core = Color(0xFFD8FFE0), deep = Color(0xFF003B12), iris = Color(0xFF12D64A), face = Color(0xFF010C04),
            live = Color(0xFF12B545), ringDone = Color(0xFF12B545), ringRun = Color(0xFFD8FFE0), ringYou = Color(0xFFFFD166), ringWait = Color(0xFF14401F),
            barDone = Color(0xFF00FF41), barRun = Color(0xFF0FA23A), barLeft = Color(0xFF14401F), barYou = Color(0xFFFFD166),
        ),
        mono = true, radius = 10.dp, buttonRadius = 8.dp,
    ),

    /** The eye of Ra: white on black. */
    Ra(
        LookColors(
            dark = true,
            bg = Color(0xFF000000), panel = Color(0xFF131315), panel2 = Color(0xFF1A1A1D), mine = Color(0xFF242428), line = Color(0xFF3A3A3F),
            text = Color(0xFFD1D1D6), strong = Color(0xFFFFFFFF), soft = Color(0xFFA1A1A8),
            main = Color(0xFFFFFFFF), ink = Color(0xFF000000), warn = Color(0xFFFFD166), onWarn = Color(0xFF1E1400), bad = Color(0xFFFF6A61), onBad = Color(0xFF260000),
            veil = Color(0xFF000000).copy(alpha = 0.72f),
            core = Color(0xFFFFFFFF), deep = Color(0xFF8E8E93), iris = Color(0xFFFFFFFF), face = Color(0xFF000000),
            live = Color(0xFFFFFFFF), ringDone = Color(0xFF77777E), ringRun = Color(0xFFFFFFFF), ringYou = Color(0xFFFFD166), ringWait = Color(0xFF2C2C30),
            barDone = Color(0xFFFFFFFF), barRun = Color(0xFF8E8E93), barLeft = Color(0xFF2C2C30), barYou = Color(0xFFFFD166),
        ),
        mono = false, radius = 18.dp, buttonRadius = 14.dp,
    ),

    /** The same on a light ground. Its eye is the one of [Ra], black disc and all: only the ring around it takes these colors. */
    RaLight(
        LookColors(
            dark = false,
            bg = Color(0xFFE8E9EF), panel = Color(0xFFF6F6F9), panel2 = Color(0xFFFBFBFD), mine = Color(0xFFFFFFFF), line = Color(0xFFC9CAD4),
            text = Color(0xFF3A3A3C), strong = Color(0xFF111111), soft = Color(0xFF595A63),
            main = Color(0xFF1C1C1E), ink = Color(0xFFFFFFFF), warn = Color(0xFFA35200), onWarn = Color(0xFFFFFFFF), bad = Color(0xFFC5000F), onBad = Color(0xFFFFFFFF),
            veil = Color(0xFF282A36).copy(alpha = 0.42f),
            core = Color(0xFFFFFFFF), deep = Color(0xFF8E8E93), iris = Color(0xFFFFFFFF), face = Color(0xFF000000),
            live = Color(0xFF1F8F4E), ringDone = Color(0xFF1F8F4E), ringRun = Color(0xFF111111), ringYou = Color(0xFFA35200), ringWait = Color(0xFFD3D4DC),
            barDone = Color(0xFF1C1C1E), barRun = Color(0xFF7E7F88), barLeft = Color(0xFFD3D4DC), barYou = Color(0xFFA35200),
        ),
        mono = false, radius = 18.dp, buttonRadius = 14.dp,
    ),

    /** Liquid glass: light. */
    Liquid(
        LookColors(
            dark = false,
            bg = Color(0xFFE8E9EF), panel = Color(0xFFF6F6F9), panel2 = Color(0xFFFBFBFD), mine = Color(0xFFFFFFFF), line = Color(0xFFC9CAD4),
            text = Color(0xFF3A3A3C), strong = Color(0xFF111111), soft = Color(0xFF595A63),
            main = Color(0xFF1C1C1E), ink = Color(0xFFFFFFFF), warn = Color(0xFFA35200), onWarn = Color(0xFFFFFFFF), bad = Color(0xFFC5000F), onBad = Color(0xFFFFFFFF),
            veil = Color(0xFF282A36).copy(alpha = 0.42f),
            core = Color(0xFF8E8F98), deep = Color(0xFF1C1C1E), iris = Color(0xFF6B6C76), face = Color(0xFFFFFFFF),
            live = Color(0xFF1F8F4E), ringDone = Color(0xFF1F8F4E), ringRun = Color(0xFF1C1C1E), ringYou = Color(0xFFD97A00), ringWait = Color(0xFFC3C4CE),
            barDone = Color(0xFF1C1C1E), barRun = Color(0xFF7E7F88), barLeft = Color(0xFFD3D4DC), barYou = Color(0xFFA35200),
        ),
        mono = false, radius = 22.dp, buttonRadius = 16.dp,
    );

    /** Whether its eye is the one of Ra. */
    val ra: Boolean get() = this == Ra || this == RaLight

    companion object {
        /** The look in use here. */
        val current: Look
            @Composable @ReadOnlyComposable get() = LocalLook.current
    }
}

/** What the person can choose. "look": the one it always is; null: Ra, light or dark as the phone is. */
enum class LookChoice(val look: Look?) {
    Phone(null), Light(Look.RaLight), Dark(Look.Ra), Holo(Look.Holo), Liquid(Look.Liquid);

    /** What is kept for it: the look's own name, as before there was a choice between light and dark. */
    val saved: String get() = look?.name ?: name

    /** The look it is now; another one when the phone turns dark or light. */
    @Composable @ReadOnlyComposable
    fun now(): Look = look ?: if (isSystemInDarkTheme()) Look.Ra else Look.RaLight
}

@Immutable
data class LookColors(
    val dark: Boolean,
    val bg: Color,
    val panel: Color,
    /** Sheets over a screen. */
    val panel2: Color,
    /** The person's own messages. */
    val mine: Color,
    val line: Color,
    val text: Color,
    val strong: Color,
    val soft: Color,
    val main: Color,
    /** Text on "main". */
    val ink: Color,
    /** What waits for the person: borders and words. */
    val warn: Color,
    /** Text on "warn". */
    val onWarn: Color,
    val bad: Color,
    val onBad: Color,
    val veil: Color,
    // The eye: the rim and the rays of its iris, the iris, and the white of the eye.
    val core: Color,
    val deep: Color,
    val iris: Color,
    val face: Color,
    /** The dot of what is connected now. */
    val live: Color,
    // The ring; blocked parts take "bad".
    val ringDone: Color,
    val ringRun: Color,
    val ringYou: Color,
    val ringWait: Color,
    // How far a project is, as a ring and as a bar: what is done stands out, what runs is paler, what is left is close to the ground.
    val barDone: Color,
    val barRun: Color,
    val barLeft: Color,
    /** What waits for the person there: not the colour of what is done, in no look. */
    val barYou: Color,
    /** The same in every look. */
    val pupil: Color = Color(0xFF000000),
    val glint: Color = Color(0xFFFFFFFF),
    /** The disc behind the eye of Ra, and its edge. */
    val disc: Color = Color(0xFF050505),
    val discEdge: Color = Color(0xFFFFFFFF).copy(alpha = 0.5f),
)

private val LocalLook = staticCompositionLocalOf { Look.Ra }

/** JetBrains Mono: the green look's font, and the one of codes in every look. */
@Composable
fun monoFont() = FontFamily(
    Font(Res.font.jetbrains_mono_regular, FontWeight.Normal),
    Font(Res.font.jetbrains_mono_medium, FontWeight.Medium),
    Font(Res.font.jetbrains_mono_bold, FontWeight.Bold),
)

@Composable
private fun interFont() = FontFamily(
    Font(Res.font.inter_regular, FontWeight.Normal),
    Font(Res.font.inter_medium, FontWeight.Medium),
    Font(Res.font.inter_bold, FontWeight.Bold),
)

/** What is inside is in the look that the person chose, and the system's bars with it. */
@Composable
fun ChosenLook(settings: Settings, content: @Composable () -> Unit) = LookTheme(settings.look.now()) {
    SystemBars(Look.current.colors.dark, follows = settings.look == LookChoice.Phone)
    content()
}

/** Gives what is inside the colors, the font and the corners of a look, for Material's parts too. */
@Composable
fun LookTheme(look: Look, content: @Composable () -> Unit) {
    val font = if (look.mono) monoFont() else interFont()
    val type = remember(font) { typography(font) }
    val shapes = remember(look) {
        Shapes(small = RoundedCornerShape(look.buttonRadius), medium = RoundedCornerShape(look.radius), large = RoundedCornerShape(look.radius))
    }
    CompositionLocalProvider(LocalLook provides look) {
        MaterialTheme(colorScheme = remember(look) { scheme(look.colors) }, typography = type, shapes = shapes, content = content)
    }
}

private fun scheme(c: LookColors) = (if (c.dark) darkColorScheme() else lightColorScheme()).copy(
    primary = c.main, onPrimary = c.ink,
    secondaryContainer = c.mine, onSecondaryContainer = c.strong,
    background = c.bg, onBackground = c.text,
    surface = c.bg, onSurface = c.text, onSurfaceVariant = c.soft,
    surfaceContainerLowest = c.bg, surfaceContainerLow = c.panel, surfaceContainer = c.panel, surfaceContainerHigh = c.panel2, surfaceContainerHighest = c.panel,
    outline = c.line, outlineVariant = c.line,
    error = c.bad, onError = c.onBad,
    scrim = c.veil,
)

private fun typography(font: FontFamily): Typography {
    fun TextStyle.f() = copy(fontFamily = font)
    return Typography().run {
        Typography(
            displayLarge.f(), displayMedium.f(), displaySmall.f(),
            headlineLarge.f(), headlineMedium.f(), headlineSmall.f(),
            titleLarge.f(), titleMedium.f(), titleSmall.f(),
            bodyLarge.f(), bodyMedium.f(), bodySmall.f(),
            labelLarge.f(), labelMedium.f(), labelSmall.f(),
        )
    }
}
