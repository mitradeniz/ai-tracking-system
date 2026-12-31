package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Away
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.ringOf
import org.jetbrains.compose.resources.pluralStringResource

/** The tasks of every project, as the eye shows them. */
fun UiState.ring(): List<RingPart> = projects.flatMap { ringOf(it.board?.tasks.orEmpty(), it.board?.needsPerson.orEmpty()) }

/**
 * How much waits for the person: tasks, what chats ask for, and what is asked of the vault ("wanted"). Without the computer only the
 * vault's, that works without it: of the rest nobody knows whether it still waits.
 */
fun UiState.waits(wanted: Int): Int = wanted + if (away != null || link == Link.Connecting) 0 else ring().count { it == RingPart.You } + projects.sumOf { it.requests.size }

fun UiState.mood(): EyeMood = when {
    away != null -> EyeMood.Closed
    link == Link.Connecting -> EyeMood.Half
    projects.any { it.manager?.running == true } -> EyeMood.Busy
    else -> EyeMood.Watching
}

/**
 * The eye: whether something waits for the person, and what, or why nothing can be known now. The first question can be answered without
 * scrolling: the eye gives it room, then the card its own longer texts. The others are a line each, and below them stands how far the
 * projects are. When nothing waits the eye is large.
 */
@Composable
fun HomeScreen(state: UiState, desk: Desk, ask: @Composable () -> Unit = {}) {
    /** How high the screen is. Known when it is laid out, and read only then. */
    var height by remember { mutableIntStateOf(0) }
    val vault = desk.phone.vault
    val secrets = vault?.view?.collectAsState()?.value
    val asks = state.asks()
    // Without the computer nothing can be answered: then all of them are lines.
    val first = asks.firstOrNull()?.takeIf { state.away == null }
    val others = if (first == null) asks else asks.drop(1)
    // Somebody opened the vault with its kit: that comes before every question.
    val alarm = secrets?.kitUsed != null
    val wanted = secrets?.wanted?.size ?: 0
    val calm = asks.isEmpty() && wanted == 0 && !alarm
    val ring = state.ring()
    val you = ring.count { it == RingPart.You }
    val (title, line) = headline(state, ring, you, state.projects.sumOf { it.requests.size } + wanted)
    val seen = Modifier.layout { m, constraints ->
        height = constraints.maxHeight
        val p = m.measure(constraints)
        layout(p.width, p.height) { p.place(0, 0) }
    }
    Column(Modifier.fillMaxSize().then(seen).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = TOP, bottom = 14.dp), Arrangement.spacedBy(10.dp)) {
        FirstLook(
            { height - (TOP + 8.dp).roundToPx() }, large = calm,
            top = { TopRow(state, if (state.projects.any { state.reaches(it.id) }) ({ desk.stop(state.projects.map { it.id }) }) else null) { desk.go(Place.Computers) } },
            eye = {
                // It says the headline and not the ring's own words: those would say that nothing waits when that is not known.
                Eye(
                    ring.ifEmpty { listOf(RingPart.Wait) }, state.mood(), LARGE_EYE,
                    Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.project_talk)) { desk.go(Place.Chat) }.semantics { contentDescription = title },
                    gaze = if (you > 0) EyeGaze.Down else EyeGaze.Ahead, spoken = false,
                )
            },
            words = {
                Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
                    Title(title, if (wide) 24.sp else 20.sp, align = TextAlign.Center)
                    // In large type the question needs its room. What cannot be known, and why, is always said.
                    if (wide || first == null) Text(line, color = Look.current.colors.soft, fontSize = 14.sp, textAlign = TextAlign.Center)
                }
            },
        ) {
            state.away?.let { AwayPanel(it, state, desk) }
            if (alarm) vault.let { VaultNotice(it) { desk.go(Place.Vault) } }
            if (first != null) {
                if (first.view.stale(state)) BoardAge(first.view, state)
                key(first.view.id, first.id) {
                    when (first) {
                        is Ask.Request -> RequestCard(first.view, first.request, state, desk)
                        is Ask.Question -> FirstCard(first.view, first.waiting, state, desk)
                    }
                }
            }
        }
        if (!alarm) vault?.let { VaultNotice(it) { desk.go(Place.Vault) } }
        if (others.isNotEmpty()) AskLines(others, state, desk)
        ask()
        if (state.projects.isNotEmpty()) ProjectLines(state, desk, Modifier.padding(top = if (calm) 14.dp else 0.dp))
    }
}

private val TOP = 4.dp
private val LARGE_EYE = 232.dp

/**
 * What is seen before anything is moved: the row at the top, the eye, the headline, and what comes first below them. The eye is as large
 * as the others leave it room for, within what suits it; "first" is told how high it may get, and is higher only when it has to be.
 */
@Composable
private fun FirstLook(room: Density.() -> Int, large: Boolean, top: @Composable () -> Unit, eye: @Composable () -> Unit, words: @Composable () -> Unit, first: @Composable ColumnScope.() -> Unit) {
    val most = if (large) (if (wide) LARGE_EYE else 150.dp) else if (wide) 150.dp else 84.dp
    val least = if (large) 84.dp else if (wide) 72.dp else 60.dp
    Layout({
        top()
        eye()
        words()
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), content = first)
    }) { (topRow, eyes, headline, below), constraints ->
        val width = constraints.maxWidth
        val free = Constraints.fixedWidth(width)
        val gap = 10.dp.roundToPx()
        val air = if (large) 18.dp.roundToPx() else 0
        val (row, said) = topRow.measure(free) to headline.measure(free)
        val rest = room() - row.height - said.height - 2 * air
        val wants = below.maxIntrinsicHeight(width)
        val ends = if (wants > 0) gap else 0
        val size = (rest - wants - ends).coerceIn(least.roundToPx(), most.roundToPx())
        val seen = eyes.measure(Constraints.fixed(size, size))
        val card = below.measure(Constraints(width, width, 0, maxOf(rest - size - ends, below.minIntrinsicHeight(width))))
        layout(width, row.height + said.height + 2 * air + size + ends + card.height) {
            row.place(0, 0)
            var y = row.height + air
            seen.place((width - size) / 2, y)
            y += size + air
            said.place(0, y)
            card.place(0, y + said.height + ends)
        }
    }
}

/** How far each project is, a touch away from its page. */
@Composable
private fun ProjectLines(state: UiState, desk: Desk, modifier: Modifier) = Panel(modifier, padding = PaddingValues(0.dp), gap = 0) {
    val c = Look.current.colors
    state.projects.forEachIndexed { i, p ->
        if (i > 0) HorizontalDivider(color = c.line)
        val progress = p.progress()?.takeIf { it.total > 0 }
        val says = p.shortly()
        Column(
            Modifier.fillMaxWidth().clickable(role = Role.Button) {
                desk.phone.select(p.id)
                desk.go(Place.Project)
            }.semantics { stateDescription = says }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 10.dp),
            Arrangement.spacedBy(7.dp, Alignment.CenterVertically),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(p.shownName(), Modifier.weight(1f), color = c.strong, fontWeight = FontWeight.Medium)
                Small(if (progress == null) progressWords(p.progress()) else stringResource(Res.string.progress_percent, progress.percent))
            }
            ProgressBar(progress, 8.dp)
            if (p.stale(state) || p.board?.newer == true) BoardAge(p, state)
        }
    }
}

/** Which computer it is and how it is, and the button that stops all. In a line where both fit, else in one each. */
@Composable
internal fun TopRow(state: UiState, stop: (() -> Unit)?, computers: () -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    val c = Look.current.colors
    Box(Modifier.weight(1f)) {
        Row(
            Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = stringResource(Res.string.comp_open), onClick = computers).heightIn(min = 48.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Dot(if (state.away != null) c.bad else if (state.link == Link.Live) c.live else c.soft)
            val (name, how) = statusText(state)
            NameAndHow(name, how, Modifier.weight(1f, fill = false))
            Icon(Icons.Right, null, Modifier.size(14.dp), tint = c.soft)
        }
    }
    stop?.let { StopPill(it) }
}

@Composable
private fun NameAndHow(name: String?, how: String, modifier: Modifier) {
    val c = Look.current.colors
    val style = LocalTextStyle.current.copy(fontSize = 13.sp, lineHeight = 1.3.em)
    val measurer = rememberTextMeasurer()
    val (first, then) = listOf(name.orEmpty(), how).map { measurer.measure(it, style, maxLines = 1, softWrap = false).size.width }
    Layout({
        if (name != null) {
            Text(name, color = c.text, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box(Modifier.size(3.dp).background(c.soft, CircleShape))
        }
        // The time at its end is what it is read for: rather smaller than cut.
        Text(how, color = c.soft, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis, autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 13.sp))
    }, modifier) { all, constraints ->
        val free = Constraints(maxWidth = constraints.maxWidth)
        val live = all.last().measure(free)
        if (name == null) return@Layout layout(live.width, live.height) { live.place(0, 0) }
        val named = all[0].measure(free)
        val gap = 6.dp.roundToPx()
        if (first + then + 2 * gap + 3.dp.roundToPx() > constraints.maxWidth) return@Layout layout(maxOf(named.width, live.width), named.height + live.height) {
            named.place(0, 0)
            live.place(0, named.height)
        }
        val dot = all[1].measure(free)
        val high = maxOf(named.height, live.height)
        layout(named.width + dot.width + live.width + 2 * gap, high) {
            named.place(0, (high - named.height) / 2)
            dot.place(named.width + gap, (high - dot.height) / 2)
            live.place(named.width + dot.width + 2 * gap, (high - live.height) / 2)
        }
    }
}

/** It asks before it does it. As in the bar below, its word grows only a little with the phone's type: the computer's name needs the room. */
@Composable
private fun StopPill(onClick: () -> Unit) {
    val c = Look.current.colors
    val shape = RoundedCornerShape(22.dp)
    val density = LocalDensity.current
    val all = stringResource(Res.string.stop_yes)
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
        Box(Modifier.clip(shape).clickable(role = Role.Button, onClickLabel = all, onClick = onClick).heightIn(min = 48.dp), Alignment.Center) {
            Row(
                Modifier.border(1.dp, c.line, shape).heightIn(min = 40.dp).padding(horizontal = 14.dp, vertical = 4.dp),
                Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
            ) {
                Box(Modifier.size(9.dp).background(c.bad, RoundedCornerShape(2.dp)))
                Text(stringResource(Res.string.stop_short), color = c.strong, fontSize = 13.sp, maxLines = 1)
            }
        }
    }
}

@Composable
private fun headline(state: UiState, ring: List<RingPart>, you: Int, requests: Int): Pair<String, String> {
    val running = ring.count { it == RingPart.Run }
    val known = state.projects.any { it.board?.needsPerson != null }
    val watched = state.projects.any { it.manager?.enabled == true }
    val manager = stringResource(if (watched) Res.string.home_manager_on else Res.string.home_manager_off)
    return when {
        state.away == Away.Hub -> stringResource(Res.string.away_title) to stringResource(Res.string.away_hub)
        state.away == Away.Computer -> stringResource(Res.string.away_title) to stringResource(Res.string.away_computer)
        state.away == Away.Refused -> stringResource(Res.string.away_title) to stringResource(Res.string.away_refused)
        state.away == Away.Clock -> stringResource(Res.string.away_title) to stringResource(Res.string.away_clock)
        state.link == Link.Connecting -> stringResource(Res.string.home_connecting) to stringResource(Res.string.home_connecting_hint)
        state.projects.isEmpty() -> stringResource(Res.string.home_no_projects) to stringResource(Res.string.home_no_projects_hint)
        state.projects.all { it.board == null } -> stringResource(Res.string.home_no_board) to stringResource(Res.string.home_no_board_hint)
        you > 0 -> pluralStringResource(Res.plurals.eye_you, you, you) to when {
            requests > 0 -> pluralStringResource(Res.plurals.eye_requests, requests, requests)
            watched -> stringResource(Res.string.home_rest)
            else -> manager
        }
        requests > 0 -> pluralStringResource(Res.plurals.eye_requests, requests, requests) to stringResource(Res.string.home_requests)
        known -> stringResource(Res.string.eye_nothing) to if (running > 0 && watched) pluralStringResource(Res.plurals.home_running_rest, running, running) else manager
        else -> (if (running > 0) pluralStringResource(Res.plurals.home_running, running, running) else stringResource(Res.string.home_none_running)) to stringResource(Res.string.home_unknown)
    }
}

/** The computer's name and "Live", or when it was last seen. No name while it is not known which one answers. */
@Composable
internal fun statusText(state: UiState): Pair<String?, String> {
    val names = state.projects.mapNotNull { it.computerName }.distinct().ifEmpty { state.computers.take(1).map { it.name } }
    val name = names.joinToString(", ").ifEmpty { stringResource(Res.string.status_computer) }
    val seen = state.seen
    return when {
        state.away != null -> name to if (seen != null) stringResource(Res.string.status_seen, clockText(seen)) else stringResource(Res.string.status_never)
        state.link == Link.Connecting -> null to stringResource(Res.string.status_connecting)
        else -> name to stringResource(Res.string.status_live)
    }
}

@Composable
private fun AwayPanel(away: Away, state: UiState, desk: Desk) = Panel {
    val board = state.projects.any { it.board != null }
    val why = when (away) {
        Away.Hub -> Res.string.away_hub_text
        Away.Computer -> Res.string.away_computer_text
        Away.Refused -> Res.string.away_refused_text
        Away.Clock -> Res.string.away_clock_text
    }
    Text(listOfNotNull(stringResource(why), if (board) stringResource(Res.string.away_board) else null).joinToString(" "), color = Look.current.colors.strong)
    Text(stringResource(Res.string.away_not_sent), color = Look.current.colors.warn)
    if (board) LineButton(stringResource(Res.string.away_open_board), Modifier.fillMaxWidth()) { desk.go(if (state.projects.size == 1) Place.Project else Place.Projects) }
    if (away == Away.Refused) LineButton(stringResource(Res.string.set_remove), Modifier.fillMaxWidth()) { desk.go(Place.Settings) }
    if (away != Away.Computer) LineButton(stringResource(Res.string.away_retry), Modifier.fillMaxWidth()) { desk.phone.retry() }
}
