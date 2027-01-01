package com.aitrackingsystem.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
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
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.mapSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.APPROVE
import com.aitrackingsystem.shared.Clock
import com.aitrackingsystem.shared.DECLINE
import com.aitrackingsystem.shared.Notice
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.REFRESH
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.RingPart
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.nowMillis
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Place { Home, Waiting, Project, Task, Info, Access, Chat, Settings, Alerts, Look, Language, Computers, Hub, Devices, Strong, Phone, Remove, Vault }

/**
 * The app: pairing with a computer, then the eye with the projects on one side and the manager on the other.
 * "drafts": what is being written to the managers; made with the model and kept as long. "onLeft": the phone was taken out (AppModel.leave); delete its keys and come back with a new model. Null: it
 * cannot do that here, and does not offer it. "alerts": the same for telling the person while it is closed.
 * "reader": what is read whole before it is signed. "keys": says where the phone's keys are; takes its time, not on the main thread.
 * "opening": what the person tapped a notification for; "opened": it was opened.
 */
@Composable
fun App(model: Phone, settings: Settings, drafts: Drafts, onLeft: (() -> Unit)? = null, alerts: Alerts? = null, reader: Reader? = null, keys: (() -> KeyPlaces)? = null, opening: Opening? = null, opened: () -> Unit = {}) =
    // Not the model itself: what the system keeps while the app is ended is found again by this key.
    key(drafts.number) { AppOf(model, settings, Way(drafts, onLeft, alerts, reader, keys, opening, opened)) }

private class Way(val drafts: Drafts, val onLeft: (() -> Unit)?, val alerts: Alerts?, val reader: Reader?, val keys: (() -> KeyPlaces)?, val opening: Opening?, val opened: () -> Unit)

@Composable
private fun AppOf(model: Phone, settings: Settings, given: Way) = InLanguage(settings.language) {
    ChosenLook(settings) {
        val c = Look.current.colors
        val state by model.state.collectAsState()
        var now by remember { mutableStateOf(nowMillis()) }
        LaunchedEffect(state) {
            while (true) {
                now = nowMillis()
                delay(15_000)
            }
        }
        val page = given.reader?.page?.collectAsState()?.value
        CompositionLocalProvider(LocalNow provides now, LocalContentColor provides c.text, LocalTextStyle provides LocalTextStyle.current.copy(fontSize = 15.sp, lineHeight = 1.4.em)) {
            Box(Modifier.fillMaxSize().background(c.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
                Column(Modifier.fillMaxSize()) {
                    if (state.clock != Clock.Right) ClockBar(state.clock)
                    for (n in state.notices) key(n) { NoticeBar(n) { model.dismissNotice(n) } }
                    Box(Modifier.weight(1f)) {
                        // What is under the page stays as it is, but is not read out.
                        Box(if (page == null) Modifier else Modifier.clearAndSetSemantics {}) { Stage(state, model, settings, given) }
                        page?.let { ReadScreen(it, given.reader) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Stage(state: UiState, model: Phone, settings: Settings, given: Way) {
    // The eye opens in front of the person when the pairing is done, before the app goes on.
    var pairing by remember { mutableStateOf(state.stage != UiState.Stage.Ready) }
    LaunchedEffect(state.stage) {
        if (state.stage != UiState.Stage.Ready) pairing = true else if (pairing) {
            delay(1400)
            pairing = false
        }
    }
    if (pairing) PairScreen(state, model, opened = state.stage == UiState.Stage.Ready, given.onLeft) else Places(state, model, settings, given)
}

@Composable
private fun Places(state: UiState, model: Phone, settings: Settings, given: Way) {
    val written = given.drafts
    /** The way here; the eye is always at its start. */
    var way by rememberSaveable(stateSaver = listSaver({ l -> l.map { it.name } }, { l -> l.mapNotNull { n -> Place.entries.find { it.name == n } }.ifEmpty { listOf(Place.Home) } })) { mutableStateOf(listOf(Place.Home)) }
    val here = way.last()
    /** What of all that waits was touched on the eye's screen, or the request that a notification was tapped for: its page goes to it when it is there. Whoever went elsewhere is not taken to it later. */
    var sought by rememberSaveable { mutableStateOf<String?>(null) }
    fun go(to: Place) {
        sought = null
        way = when (to) {
            Place.Home -> listOf(Place.Home)
            Place.Project -> listOf(Place.Home, Place.Project)
            // The way back is the one the person came: the eye, what waits, or the board.
            Place.Task -> (if (here == Place.Home || here == Place.Waiting) way else listOf(Place.Home, Place.Project)) + Place.Task
            else -> way.filter { it != to } + to
        }
    }
    /** From the bar: a place of its own, from its start. Back from it is the eye, however many of them the person looked at. */
    fun turn(to: Place) {
        sought = null
        way = if (to == Place.Home) listOf(Place.Home) else listOf(Place.Home, to)
    }
    fun back() {
        sought = null
        way = way.dropLast(1).ifEmpty { listOf(Place.Home) }
    }
    var task by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(given.opening) {
        given.opening?.let {
            if (it == Opening.Vault) {
                sought = null
                // What the person was writing there stays; the vault says on that page, too, that something waits.
                if (!written.vault.holds) written.vault.clear()
                way = listOf(Place.Home, Place.Vault)
                given.opened()
                return@let
            }
            model.select(it.project)
            sought = it.request
            task = it.task.orEmpty()
            way = if (it.task != null) listOf(Place.Home, Place.Task) else listOf(Place.Home, Place.Project)
            given.opened()
        }
    }
    var stopping by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val drafts = rememberSaveable(saver = mapSaver({ it.toMap() }, { saved -> mutableStateMapOf<String, String>().apply { saved.forEach { (k, v) -> put(k, v as String) } } })) { mutableStateMapOf<String, String>() }
    val talk = rememberSaveable(written, saver = written.saver) { written }
    // Also from other pages of the app: the words of a kit and a half written password do not wait for the person for ever. By the clock.
    LaunchedEffect(written.vault.holds) {
        while (written.vault.holds) {
            delay(1000)
            written.vault.aged(nowMillis())
        }
    }
    val scope = rememberCoroutineScope()
    val desk = Desk(model, drafts, scope, ::go, open = { p, t -> model.select(p); task = t; go(Place.Task) }, stop = { stopping = ArrayList(it) }, seek = {
        go(Place.Waiting)
        sought = it
    })
    if (stopping.isNotEmpty()) StopSheet(state, stopping, { stopping = emptyList() }) { scope.launch { model.stopAll(it) } }
    SystemBack(way.size > 1) { back() }
    // The one that was opened last, else the first: the manager's screen is always some project's.
    // Kept when the system ends the app: what was half written is found again where it was.
    var last by rememberSaveable { mutableStateOf<String?>(null) }
    val project = state.projects.find { it.id == (state.selected ?: last) } ?: state.projects.firstOrNull()
    LaunchedEffect(state.selected) { state.selected?.let { last = it } }
    // Whoever writes stays with that project, also when the hub names another one first the next time.
    LaunchedEffect(here, project?.id) { if (here == Place.Chat && state.selected == null) project?.let { if (last == null || last == it.id) model.select(it.id) } }
    // A project's page stays as it was while something of it is open, or another one is looked at, and is new for whoever comes from elsewhere.
    val pages = rememberSaveableStateHolder()
    LaunchedEffect(Place.Project in way) { if (Place.Project !in way) state.projects.forEach { pages.removeState(it.id) } }
    @Composable
    fun page(p: ProjectView) = pages.SaveableStateProvider(p.id) { ProjectScreen(p, state, desk, sought) { sought = null } }
    // Only for whoever came from a page: from the bar there is nothing to go back to but the eye, which is in the bar.
    val before = if (way.size > 2) ::back else null
    /** Straight to the page and the words, unless the vault has to say first what is missing for it. */
    fun toVault() {
        if (model.vault?.view?.value?.let { it.unsure && it.signer && !it.signerUsed } == true) written.vault.page = VaultPages.Page.Kit
        go(Place.Vault)
    }
    // Whoever comes back from one of its pages finds the settings where they were.
    val kept = rememberSaveableStateHolder()
    LaunchedEffect(Place.Settings in way) { if (Place.Settings !in way) kept.removeState(Place.Settings.name) }
    val main = @Composable { kept.SaveableStateProvider(Place.Settings.name) { SettingsScreen(state, model, settings, given.onLeft, given.alerts, given.keys, ::go, ::toVault, before) } }
    val from = stringResource(if (way.getOrNull(way.size - 2) == Place.Settings) Res.string.settings else Res.string.back)
    Column(Modifier.fillMaxSize()) {
        // The vault works without the computer, and says itself how it stands with the hub.
        if (state.away != null && here != Place.Home && here != Place.Vault) AwayLine(state)
        Box(Modifier.weight(1f)) {
            when (here) {
                Place.Home -> HomeScreen(state, desk) { given.alerts?.let { a -> AskAlerts(a, settings) { go(Place.Settings); go(Place.Alerts) } } }
                Place.Waiting -> WaitingScreen(state, desk, sought) { sought = null }
                // One that was opened and is gone does not leave its place to another project.
                Place.Project -> if (project != null && (state.selected == null || project.id == state.selected)) page(project) else NoProject(state, desk)
                // A task that is no longer on the board leaves its place to the board.
                Place.Task -> project?.board?.tasks?.find { it.id == task }.let { t ->
                    if (project == null) NoProject(state, desk) else if (t == null) page(project) else key(t.id) { TaskScreen(project, t, state, desk) }
                }
                Place.Info -> if (project != null) InfoScreen(project, state, desk) else NoProject(state, desk)
                Place.Access -> if (project != null) AccessScreen(project, state, desk) else NoProject(state, desk)
                Place.Chat -> ChatScreen(project, state, model, talk, desk.seek)
                Place.Alerts -> given.alerts?.let { AlertsScreen(it, settings, from, ::back) } ?: main()
                Place.Look -> LookScreen(settings, from, ::back)
                Place.Language -> LanguageScreen(settings, from, ::back)
                Place.Computers -> ComputersScreen(state, model, from, ::back)
                Place.Hub -> HubScreen(state, from, ::back)
                Place.Devices -> DevicesScreen(state, model, from, ::back)
                Place.Strong -> state.strong?.let { StrongScreen(it, state, model, from, ::back) } ?: main()
                Place.Phone -> PhoneScreen(state, given.keys, from, ::back)
                Place.Remove -> given.onLeft?.let { RemoveScreen(state, model, ::toVault, it, from, ::back) } ?: main()
                Place.Settings -> main()
                Place.Vault -> model.vault?.let { VaultScreen(it, written.vault, state, { go(Place.Settings); go(Place.Strong) }, back = before) } ?: HomeScreen(state, desk)
            }
        }
        // The keyboard takes the bar's place.
        if (WindowInsets.ime.getBottom(LocalDensity.current) == 0) Dock(state, here, model.vault != null, model.vault?.view?.collectAsState()?.value?.wanted?.size ?: 0, ::turn)
    }
}

@Composable
private fun AwayLine(state: UiState) = Row(Modifier.fillMaxWidth().background(Look.current.colors.panel2).padding(horizontal = 20.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    Dot(Look.current.colors.bad)
    val seen = state.seen
    Small(if (seen == null) stringResource(Res.string.away_line_never) else stringResource(Res.string.away_line, clockText(seen)), color = Look.current.colors.strong)
}

/** The screens that belong to the eye, to the projects, and to the settings: their place in the bar is the chosen one there too. */
private val OF_EYE = setOf(Place.Home, Place.Waiting)
private val OF_PROJECTS = setOf(Place.Project, Place.Task, Place.Info, Place.Access)
private val OF_SETTINGS = setOf(Place.Settings, Place.Alerts, Place.Look, Place.Language, Place.Computers, Place.Hub, Place.Devices, Place.Strong, Place.Phone, Place.Remove)

/**
 * The five places: projects, the vault, the eye with how much waits for the person, the manager, the settings. Its words grow with the
 * phone's type size only a little, as bars do; they are short. "vault": whether this phone has one; "wanted": how many ask for something in it.
 */
@Composable
internal fun Dock(state: UiState, here: Place, vault: Boolean, wanted: Int, go: (Place) -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.3f))) {
        HorizontalDivider(color = Look.current.colors.line)
        Row(Modifier.fillMaxWidth().selectableGroup().padding(horizontal = 6.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
            Tab(Icons.Projects, stringResource(Res.string.nav_projects), here in OF_PROJECTS) { go(Place.Project) }
            if (vault) Tab(Icons.Key, stringResource(Res.string.vault), here == Place.Vault) { go(Place.Vault) }
            val waits = state.waits(wanted)
            val says = if (waits == 0) stringResource(Res.string.nav_eye) else stringResource(Res.string.nav_eye_waits, waits)
            Box(Modifier.width(72.dp), Alignment.Center) {
                Box(Modifier.clip(CircleShape).selectable(here in OF_EYE, role = Role.Tab) { go(Place.Home) }.semantics { contentDescription = says }) {
                    val gaze = when (here) {
                        in OF_PROJECTS, Place.Vault -> EyeGaze.Left
                        in OF_EYE -> EyeGaze.Up
                        else -> EyeGaze.Right
                    }
                    Eye(state.ring().ifEmpty { listOf(RingPart.Wait) }, state.mood(), 60.dp, gaze = gaze, spoken = false)
                }
                // Beside the eye's own words, that have the number: not read a second time.
                if (waits > 0) Count(waits, Modifier.align(Alignment.TopEnd).clearAndSetSemantics {})
            }
            Tab(Icons.Chat, stringResource(Res.string.nav_manager), here == Place.Chat) { go(Place.Chat) }
            Tab(Icons.Settings, stringResource(Res.string.settings), here in OF_SETTINGS) { go(Place.Settings) }
        }
    }
}

/** How much waits, on the eye's edge. */
@Composable
private fun Count(n: Int, modifier: Modifier) {
    val c = Look.current.colors
    Box(modifier.border(2.dp, c.bg, CircleShape).padding(1.dp).background(c.warn, CircleShape).defaultMinSize(20.dp, 20.dp).padding(horizontal = 5.dp), Alignment.Center) {
        Text(if (n > 99) stringResource(Res.string.nav_many) else "$n", color = c.onWarn, fontSize = 12.sp, lineHeight = 1.2.em, fontWeight = FontWeight.Bold, maxLines = 1)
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
        // Smaller rather than cut, on a phone narrower than most.
        Text(text, color = color, fontSize = 12.sp, lineHeight = 1.3.em, letterSpacing = 0.sp, fontWeight = FontWeight.Medium, maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 12.sp, stepSize = 0.5.sp))
    }
}

/** On every screen until the clock is right; it goes by itself. */
@Composable
private fun ClockBar(clock: Clock) {
    val c = Look.current.colors
    Panel(Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, edge = c.warn, gap = 4) {
        Text(stringResource(if (clock == Clock.Ahead) Res.string.clock_ahead else Res.string.clock_behind), color = c.strong, fontWeight = FontWeight.Medium)
        Small(stringResource(Res.string.clock_text), color = c.text)
    }
}

/** What the app has to say; good news goes by itself. */
@Composable
private fun NoticeBar(notice: Notice, dismiss: () -> Unit) {
    // A late one stays: nobody was looking for it.
    if (notice.good && !notice.late) LaunchedEffect(notice) {
        delay(4000)
        dismiss()
    }
    val c = Look.current.colors
    Panel(Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.clickable(onClickLabel = stringResource(Res.string.say_close), onClick = dismiss), edge = if (notice.good) c.line else c.bad, gap = 4) {
        notice.of?.let {
            if (notice.late) Small(stringResource(Res.string.say_late, clockText(it.at)), color = c.text)
            Small(listOfNotNull(stringResource(askedText(it.action)), it.task, it.project.ifEmpty { null }).joinToString(" · "), color = c.text)
        }
        Text(stringResource(noticeText(notice.say)), color = c.strong)
        notice.detail?.let { Small(it, color = c.text) }
    }
}

/** What the person asked for, as its button says it. */
private fun askedText(action: String) = when (action) {
    "stop.all" -> Res.string.stop_yes
    "task.run" -> Res.string.task_run
    "task.handBack" -> Res.string.task_hand_back
    "task.later" -> Res.string.task_later
    "task.show" -> Res.string.task_show
    "task.stop" -> Res.string.task_stop
    "task.answer" -> Res.string.asked_answer
    "task.reply" -> Res.string.asked_reply
    "access.set" -> Res.string.access_title
    APPROVE -> Res.string.request_approve
    DECLINE -> Res.string.request_decline
    REFRESH -> Res.string.asked_refresh
    "manager.message", "manager.edit" -> Res.string.asked_message
    "manager.unsend" -> Res.string.asked_unsend
    "manager.stop" -> Res.string.asked_stop_look
    "device.find", "device.in" -> Res.string.device_add
    "device.out" -> Res.string.asked_device_out
    "project.out" -> Res.string.project_remove
    "key.make" -> Res.string.strong_make
    "key.off" -> Res.string.strong_turn_off
    else -> Res.string.asked_other
}

internal fun noticeText(say: Say) = when (say) {
    Say.HttpsOnly -> Res.string.say_https
    Say.NotACode -> Res.string.say_not_a_code
    Say.OwnCode -> Res.string.say_own_code
    Say.UnknownComputer -> Res.string.say_unknown_computer
    Say.Revoked -> Res.string.say_revoked
    Say.Unreachable -> Res.string.say_unreachable
    Say.HubBusy -> Res.string.say_hub_busy
    Say.HubRefused -> Res.string.say_hub_refused
    Say.HubLater -> Res.string.say_hub_later
    Say.NotTaken -> Res.string.say_not_taken
    Say.DevicesUnsure -> Res.string.say_devices_unsure
    Say.NobodyLeft -> Res.string.say_nobody_left
    Say.ClockWrong -> Res.string.say_clock
    Say.NotSent -> Res.string.say_not_sent
    Say.NoComputer -> Res.string.say_no_computer
    Say.NotReady -> Res.string.say_not_ready
    Say.TooLong -> Res.string.say_too_long
    Say.Expired -> Res.string.say_expired
    Say.TooManyImages -> Res.string.say_too_many_images
    Say.NotAnImage -> Res.string.say_not_an_image
    Say.MessageUnknown -> Res.string.say_message_unknown
    Say.ImageTooLarge -> Res.string.say_image_too_large
    Say.OtherComputer -> Res.string.say_other_computer
    Say.Sent -> Res.string.say_sent
    Say.NoAnswer -> Res.string.say_no_answer
    Say.Shown -> Res.string.say_shown
    Say.Done -> Res.string.say_done
    Say.InfoDone -> Res.string.say_info_done
    Say.InfoBusy -> Res.string.say_info_busy
    Say.InfoElsewhere -> Res.string.say_info_elsewhere
    Say.InfoNoFolder -> Res.string.say_info_no_folder
    Say.InfoTooWide -> Res.string.say_info_too_wide
    Say.InfoSlow -> Res.string.say_info_slow
    Say.InfoFailed -> Res.string.say_info_failed
    Say.InfoNoAnswer -> Res.string.say_info_no_answer
    Say.AccessSet -> Res.string.say_access_set
    Say.ChatGone -> Res.string.say_chat_gone
    Say.RequestApproved -> Res.string.say_request_approved
    Say.RequestDeclined -> Res.string.say_request_declined
    Say.RequestGone -> Res.string.say_request_gone
    Say.Gone -> Res.string.say_gone
    Say.Busy -> Res.string.say_busy
    Say.Elsewhere -> Res.string.say_elsewhere
    Say.Refused -> Res.string.say_refused
    Say.Strong -> Res.string.say_strong
    Say.MacAsks -> Res.string.say_mac_asks
    Say.MacRefused -> Res.string.say_mac_refused
    Say.NotConfirmed -> Res.string.say_not_confirmed
    Say.NoFingerKey -> Res.string.say_no_finger_key
    Say.TooSlow -> Res.string.say_too_slow
    Say.FingerLocked -> Res.string.say_finger_locked
    Say.KeyGone -> Res.string.say_key_gone
    Say.KeyFailed -> Res.string.say_key_failed
    Say.KeyTakenOut -> Res.string.say_key_taken_out
    Say.NoSuchDevice -> Res.string.say_no_such_device
    Say.DeviceIn -> Res.string.say_device_in
    Say.DeviceOut -> Res.string.say_device_out
    Say.ProjectOut -> Res.string.say_project_out
    Say.ProjectShared -> Res.string.say_project_shared
    Say.HubOld -> Res.string.say_hub_old
    Say.Invalid -> Res.string.say_invalid
    Say.VaultSoftKey -> Res.string.say_vault_soft_key
    Say.VaultLocked -> Res.string.say_vault_locked
    Say.VaultNoSigner -> Res.string.say_vault_no_signer
    Say.VaultSignerUsed -> Res.string.say_vault_signer_used
    Say.VaultChanged -> Res.string.say_vault_changed
    Say.VaultBroken -> Res.string.say_vault_broken
    Say.VaultNotKept -> Res.string.say_vault_not_kept
    Say.VaultWordsGone -> Res.string.say_vault_words_gone
    Say.VaultThere -> Res.string.say_vault_there
    Say.VaultUnsure -> Res.string.say_vault_unsure
    Say.VaultTooLong -> Res.string.say_vault_too_long
    Say.VaultNoRoom -> Res.string.say_vault_no_room
    Say.VaultNoKit -> Res.string.say_vault_no_kit
    Say.VaultWrongWords -> Res.string.say_vault_wrong_words
    Say.VaultOldKit -> Res.string.say_vault_old_kit
    Say.VaultOldHistory -> Res.string.say_vault_old_history
    Say.VaultNoMemory -> Res.string.say_vault_no_memory
    Say.VaultNoPhone -> Res.string.say_vault_no_phone
    Say.VaultPhoneIn -> Res.string.say_vault_phone_in
    Say.VaultPhoneThere -> Res.string.say_vault_phone_there
    Say.VaultPhonesFull -> Res.string.say_vault_phones_full
    Say.VaultProofBad -> Res.string.say_vault_proof_bad
    Say.VaultNoProof -> Res.string.say_vault_no_proof
    Say.VaultNotLetIn -> Res.string.say_vault_not_let_in
    Say.VaultOtherVault -> Res.string.say_vault_other_vault
    Say.VaultNotJoined -> Res.string.say_vault_not_joined
    Say.VaultIsIn -> Res.string.say_vault_is_in
    Say.VaultNoJoin -> Res.string.say_vault_no_join
    Say.VaultServiceOut -> Res.string.say_vault_service_out
    Say.VaultRules -> Res.string.say_vault_rules
    Say.VaultSameTitle -> Res.string.say_vault_same_title
    Say.VaultAskGone -> Res.string.say_vault_ask_gone
    Say.VaultNotForForm -> Res.string.say_vault_not_for_form
    Say.VaultAskRefused -> Res.string.say_vault_ask_refused
    Say.VaultServiceSilent -> Res.string.say_vault_service_silent
    Say.Failed -> Res.string.say_failed
}
