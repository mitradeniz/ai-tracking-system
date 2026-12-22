package com.aitrackingsystem.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.RingPart.Bad
import com.aitrackingsystem.shared.RingPart.Done
import com.aitrackingsystem.shared.RingPart.Run
import com.aitrackingsystem.shared.RingPart.Wait
import com.aitrackingsystem.shared.RingPart.You

/**
 * The eye in every state, with example data, to look at next to the design (mobile/README.md):
 * adb shell am start -n com.aitrackingsystem.app/.EyeGalleryActivity --es look ra --es page rings
 */
class EyeGalleryActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val look = Look.entries.find { it.name.equals(intent.getStringExtra("look"), ignoreCase = true) } ?: Look.Holo
        val bars = if (look.colors.dark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0)
        enableEdgeToEdge(bars, bars)
        setContent {
            LookTheme(look) {
                Column(
                    Modifier.fillMaxSize().background(look.colors.bg).safeDrawingPadding().verticalScroll(rememberScrollState()).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    when (intent.getStringExtra("page")) {
                        "rings" -> Rings()
                        "sizes" -> Sizes()
                        else -> Moods()
                    }
                }
            }
        }
    }
}

/** The design's example plan. */
private val Example = listOf(Done, Done, Done, You, Run, You, Wait, Wait, Wait)

@Composable
private fun Moods() = Tiles {
    for (mood in EyeMood.entries) Tile(eyeWords(Example, mood)) { Eye(Example, mood, 160.dp) }
}

@Composable
private fun Sizes() = Tiles {
    Eye(Example, EyeMood.Watching, 320.dp)
    for (s in listOf(116, 84, 58, 40)) Eye(Example, EyeMood.Watching, s.dp)
}

@Composable
private fun Rings() = Tiles {
    fun ring(vararg p: RingPart) = p.toList()
    val rings = listOf(ring(You) to EyeGaze.Left, ring(Done, Run, Wait, You, Bad) to EyeGaze.Right, List(30) { if (it < 12) Done else if (it == 12) You else Wait } to EyeGaze.Up, List(200) { if (it < 90) Done else if (it == 95) You else if (it == 110) Bad else Wait } to EyeGaze.Down)
    for ((r, gaze) in rings) Tile(eyeWords(r, EyeMood.Watching)) { Eye(r, EyeMood.Watching, 160.dp, gaze = gaze) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Tiles(content: @Composable () -> Unit) = FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) { content() }

@Composable
private fun Tile(words: String, content: @Composable () -> Unit) = Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
    content()
    Text(words, Modifier.width(160.dp), color = Look.current.colors.strong, fontSize = 14.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
}
