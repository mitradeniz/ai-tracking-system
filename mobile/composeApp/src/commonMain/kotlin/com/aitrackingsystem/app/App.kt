package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.Notice
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.stringResource

enum class Place { Home, Projects, Project, Chat, Settings }

/**
 * The app: pairing with a computer, then the eye with the projects on one side and the manager on the other.
 * "onLeft": the phone was taken out (AppModel.leave); delete its keys and come back with a new model. Null: it
 * cannot do that here, and does not offer it.
 */
@Composable
fun App(model: AppModel, settings: Settings, onLeft: (() -> Unit)? = null) = key(model) { AppOf(model, settings, onLeft) }

@Composable
private fun AppOf(model: AppModel, settings: Settings, onLeft: (() -> Unit)?) = InLanguage(settings.language) {
    LookTheme(settings.look) {
        val c = Look.current.colors
        SystemBars(c.dark)
        val state by model.state.collectAsState()
        CompositionLocalProvider(LocalContentColor provides c.text, LocalTextStyle provides LocalTextStyle.current.copy(fontSize = 15.sp, lineHeight = 1.4.em)) {
            Box(Modifier.fillMaxSize().background(c.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
                Column(Modifier.fillMaxSize()) {
                    state.notice?.let { NoticeBar(it) { model.dismissNotice() } }
                    Box(Modifier.weight(1f)) { Stage(state, model, settings, onLeft) }
                }
            }
        }
    }
}

@Composable
private fun Stage(state: UiState, model: AppModel, settings: Settings, onLeft: (() -> Unit)?) {
    // The eye opens in front of the person when the pairing is done, before the app goes on.
    var pairing by remember { mutableStateOf(state.stage != UiState.Stage.Ready) }
    LaunchedEffect(state.stage) {
        if (state.stage != UiState.Stage.Ready) pairing = true else if (pairing) {
            delay(1400)
            pairing = false
        }
    }
    if (pairing) PairScreen(state, model, opened = state.stage == UiState.Stage.Ready, onLeft) else Places(state, model, settings, onLeft)
}

@Composable
private fun Places(state: UiState, model: AppModel, settings: Settings, onLeft: (() -> Unit)?) {
    /** The way here; the eye is always at its start. */
    var way by rememberSaveable(stateSaver = listSaver({ l -> l.map { it.name } }, { l -> l.map { Place.valueOf(it) } })) { mutableStateOf(listOf(Place.Home)) }
    val here = way.last()
    fun go(to: Place) {
        way = when (to) {
            Place.Home -> listOf(Place.Home)
            Place.Projects -> listOf(Place.Home, Place.Projects)
            Place.Project -> listOf(Place.Home, Place.Projects, Place.Project)
            else -> way.filter { it != to } + to
        }
    }
    fun back() {
        way = way.dropLast(1).ifEmpty { listOf(Place.Home) }
    }
    SystemBack(way.size > 1) { back() }
    // The one that was opened last, else the first: the manager's screen is always some project's.
    val project = state.projects.find { it.id == state.selected } ?: state.projects.firstOrNull()
    Column(Modifier.fillMaxSize()) {
        if (state.away != null && here != Place.Home) AwayLine(state)
        Box(Modifier.weight(1f)) {
            when (here) {
                Place.Home -> HomeScreen(state, model, ::go)
                Place.Projects -> ProjectsScreen(state, model, ::go)
                Place.Project -> if (project != null) ProjectScreen(project, state, model, ::go) else ProjectsScreen(state, model, ::go)
                Place.Chat -> ChatScreen(project, state, model)
                Place.Settings -> SettingsScreen(state, model, settings, onLeft) { back() }
            }
        }
        // The keyboard takes the bar's place.
        if (WindowInsets.ime.getBottom(LocalDensity.current) == 0) Dock(state, here, ::go)
    }
}

@Composable
private fun AwayLine(state: UiState) = Row(Modifier.fillMaxWidth().background(Look.current.colors.panel2).padding(horizontal = 20.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    Dot(Look.current.colors.bad)
    val seen = state.seen
    Small(if (seen == null) stringResource(Res.string.away_line_never) else stringResource(Res.string.away_line, clockText(seen)), color = Look.current.colors.strong)
}

/** Projects, the eye, the manager. Its words grow with the phone's type size only a little, as bars do; they are short. */
@Composable
private fun Dock(state: UiState, here: Place, go: (Place) -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
        HorizontalDivider(color = Look.current.colors.line)
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Tab(Icons.Projects, stringResource(Res.string.nav_projects), here == Place.Projects || here == Place.Project) { go(Place.Projects) }
            Box(Modifier.weight(1f), Alignment.Center) {
                val says = stringResource(Res.string.nav_eye)
                Box(Modifier.clip(CircleShape).selectable(here == Place.Home, role = Role.Tab) { go(Place.Home) }.semantics { contentDescription = says }) {
                    val gaze = when (here) {
                        Place.Projects, Place.Project -> EyeGaze.Left
                        Place.Chat -> EyeGaze.Right
                        else -> EyeGaze.Up
                    }
                    Eye(state.ring().ifEmpty { listOf(RingPart.Wait) }, state.mood(), 58.dp, gaze = gaze, spoken = false)
                }
            }
            Tab(Icons.Chat, stringResource(Res.string.nav_manager), here == Place.Chat) { go(Place.Chat) }
        }
    }
}

@Composable
private fun RowScope.Tab(icon: ImageVector, text: String, chosen: Boolean, onClick: () -> Unit) {
    val color = if (chosen) Look.current.colors.strong else Look.current.colors.soft
    Column(
        Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).selectable(chosen, role = Role.Tab, onClick = onClick).heightIn(min = 56.dp),
        Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = color)
        Text(text, color = color, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

/** What the app has to say; good news goes by itself. */
@Composable
private fun NoticeBar(notice: Notice, dismiss: () -> Unit) {
    val good = notice.say == Say.Done
    if (good) LaunchedEffect(notice) {
        delay(4000)
        dismiss()
    }
    val c = Look.current.colors
    Panel(Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.clickable(onClickLabel = stringResource(Res.string.say_close), onClick = dismiss), edge = if (good) c.line else c.bad, gap = 4) {
        Text(stringResource(noticeText(notice.say)), color = c.strong)
        notice.detail?.let { Small(it, color = c.text) }
    }
}

private fun noticeText(say: Say) = when (say) {
    Say.HttpsOnly -> Res.string.say_https
    Say.NotACode -> Res.string.say_not_a_code
    Say.OwnCode -> Res.string.say_own_code
    Say.UnknownComputer -> Res.string.say_unknown_computer
    Say.Revoked -> Res.string.say_revoked
    Say.Unreachable -> Res.string.say_unreachable
    Say.HubRefused -> Res.string.say_hub_refused
    Say.NotSent -> Res.string.say_not_sent
    Say.NoComputer -> Res.string.say_no_computer
    Say.NotReady -> Res.string.say_not_ready
    Say.TooLong -> Res.string.say_too_long
    Say.ImageTooLarge -> Res.string.say_image_too_large
    Say.NoAnswer -> Res.string.say_no_answer
    Say.Done -> Res.string.say_done
    Say.Failed -> Res.string.say_failed
}
