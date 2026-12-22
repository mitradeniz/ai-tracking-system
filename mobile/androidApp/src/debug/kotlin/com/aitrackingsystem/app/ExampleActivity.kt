package com.aitrackingsystem.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.Notice
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.busyKey
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.readBoard
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.time.Instant

/**
 * The whole app on the board of the contract's example (protocol/vectors/phone.json), without a hub: nothing
 * is sent, a command only looks as if a computer did it (mobile/README.md).
 * adb shell am start -S -n com.aitrackingsystem.app/.ExampleActivity --es look ra --es language tr --es board board
 */
class ExampleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val asked = { name: String -> intent.getStringExtra(name) }
        val settings = Settings(object : Prefs {
            override fun get(key: String) = if (key == "look") Look.entries.find { it.name.equals(asked("look"), ignoreCase = true) }?.name else asked(key)
            override fun set(key: String, value: String?) = Unit
        })
        val phone = ExamplePhone(assets.open("phone.json").bufferedReader().readText(), asked("board") ?: "board", asked("away"))
        setContent { App(phone, settings) }
    }
}

private class ExamplePhone(vectors: String, which: String, away: String?) : Phone {
    override val state: MutableStateFlow<UiState>

    init {
        val now = System.currentTimeMillis()
        // The example is of a day in the past: moved so that its last change was four minutes ago.
        val iso = Regex("\\d{4}-\\d\\d-\\d\\dT[0-9:.]+(Z|[+-]\\d\\d:\\d\\d)")
        val example = Json.parseToJsonElement(vectors).jsonObject.getValue(which)
        val written = readBoard(example)!!
        val last = (written.tasks.mapNotNull { t -> t.at?.let(::epochMs) } + written.waiting.orEmpty().map { it.since }).maxOrNull() ?: now
        val moved = iso.replace(example.toString()) { Instant.fromEpochMilliseconds(epochMs(it.value)!! - last + now - 4 * 60_000).toString() }
        val board = readBoard(Json.parseToJsonElement(moved))!!
        fun view(id: String, name: String, board: BoardDoc, busy: Boolean, computer: String) =
            ProjectView(id, name, board, ManagerDoc(enabled = true, running = busy), id, computer, now - if (away == null) 60_000 else 3 * 3_600_000, on = away != "computer")
        val calm = readBoard(Json.parseToJsonElement("""{"v":1,"waiting":[],"tasks":[{"id":"N-01","title":"Taslak","status":"done"},{"id":"N-02","title":"Kapak","status":"in_progress","agent":"claude-a","can":[]},{"id":"N-03","title":"Baskı","status":"waiting","can":[]}]}"""))!!
        val projects = listOf(view("landing-page", board.project?.name ?: "Landing page", board, false, "Mac mini"), view("notes", "Notlar", calm, true, "MacBook"))
        state = MutableStateFlow(
            UiState(UiState.Stage.Ready, "https://hub.example", "Pixel", "", if (which == "board") projects else projects.take(1), link = if (away == "hub") Link.Lost else Link.Live, seen = now - if (away == null) 0 else 7_200_000),
        )
    }

    private suspend fun play(key: String, say: Say?, then: (UiState) -> UiState = { it }): Boolean {
        state.update { it.copy(busy = it.busy + key) }
        delay(900)
        state.update { then(it.copy(busy = it.busy - key, notice = say?.let { s -> Notice(s) })) }
        return true
    }

    override suspend fun answer(project: String, waiting: Waiting, choice: Int?, text: String?): Boolean {
        play(waiting.id, null) { it.copy(answered = it.answered + waiting.id) }
        delay(1500)
        state.update { s -> s.copy(projects = s.projects.map { p -> p.copy(board = p.board?.let { b -> b.copy(waiting = b.waiting?.filter { it.id != waiting.id }, tasks = b.tasks.map { if (it.id == waiting.task) it.copy(status = "in_progress", shown = null, reason = null) else it }) }) }) }
        return true
    }

    override suspend fun act(project: String, task: String, action: String) = play(busyKey(project, task, action), Say.Done)
    override suspend fun reply(project: String, task: String, text: String) = play(busyKey(project, task, "task.reply"), Say.Sent)
    override suspend fun later(project: String, task: String, at: Long?) = play(busyKey(project, task, "task.later"), Say.Done)
    override suspend fun stopAll(projects: List<String>) = play("stop", Say.Done)
    override suspend fun write(project: String, text: String, attached: List<Attached>, editing: String?) = true
    override suspend fun leave(hereOnly: Boolean) = false
    override fun register(url: String, name: String, computerCode: String) = Unit
    override fun cancelPairing() = Unit
    override fun retry() = Unit
    override fun select(project: String?) = state.update { it.copy(selected = project) }
    override fun dismissNotice() = state.update { it.copy(notice = null) }
    override fun send(project: String, action: String, args: Map<String, String>) = Unit
    override fun stopLook(project: String, then: String) = Unit
}
