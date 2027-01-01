package com.aitrackingsystem.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aitrackingsystem.shared.APPROVE
import com.aitrackingsystem.shared.Access
import com.aitrackingsystem.shared.Attached
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.BoardChat
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Choice
import com.aitrackingsystem.shared.Clock
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.DECLINE
import com.aitrackingsystem.shared.DeviceView
import com.aitrackingsystem.shared.Earlier
import com.aitrackingsystem.shared.InfoDoc
import com.aitrackingsystem.shared.Jwk
import com.aitrackingsystem.shared.KeyGone
import com.aitrackingsystem.shared.KeyPlace
import com.aitrackingsystem.shared.KeyPlaces
import com.aitrackingsystem.shared.KeystorePersonKey
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.ManagerDoc
import com.aitrackingsystem.shared.ManagerLiveDoc
import com.aitrackingsystem.shared.ManagerRunDoc
import com.aitrackingsystem.shared.Newcomer
import com.aitrackingsystem.shared.Notice
import com.aitrackingsystem.shared.NoticeException
import com.aitrackingsystem.shared.PersonKey
import com.aitrackingsystem.shared.PersonMessage
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Presence
import com.aitrackingsystem.shared.ProjectInfo
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.REFRESH
import com.aitrackingsystem.shared.Reader
import com.aitrackingsystem.shared.STRONG_KEY
import com.aitrackingsystem.shared.SaidVitals
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.Space
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.Unsaid
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VitalLimit
import com.aitrackingsystem.shared.Vitals
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.WaitingKind
import com.aitrackingsystem.shared.Watching
import com.aitrackingsystem.shared.WithPerson
import com.aitrackingsystem.shared.Writing
import com.aitrackingsystem.shared.about
import com.aitrackingsystem.shared.accessKey
import com.aitrackingsystem.shared.busyKey
import com.aitrackingsystem.shared.called
import com.aitrackingsystem.shared.confirm
import com.aitrackingsystem.shared.confirmRemoval
import com.aitrackingsystem.shared.epochMs
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.readBoard
import com.aitrackingsystem.shared.readInfo
import com.aitrackingsystem.shared.readRequests
import com.aitrackingsystem.shared.refreshKey
import com.aitrackingsystem.shared.seenText
import com.aitrackingsystem.shared.stopKey
import com.aitrackingsystem.shared.unsendKey
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.time.Instant

/**
 * The whole app on the board of the contract's example (protocol/vectors/phone.json), without a hub: nothing
 * is sent, a command only looks as if a computer did it (mobile/README.md).
 * adb shell am start -S -n com.aitrackingsystem.app/.ExampleActivity --es look dark --es language tr --es board board
 */
class ExampleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val asked = { name: String -> intent.getStringExtra(name) }
        val settings = Settings(object : Prefs {
            override fun get(key: String) = if (key == "look") (LookChoice.entries.find { it.name.equals(asked("look"), ignoreCase = true) } ?: LookChoice.Dark).saved else asked(key)
            override fun set(key: String, value: String?) = Unit
        })
        val reader = Reader()
        // The system's real dialog, with a key of the example's own that nobody trusts.
        val finger = KeystorePersonKey(this, reader, { wasRead(settings) }, "aitrack-example-person") { personWords(it, settings) }
        val phone = ExamplePhone(assets.open("phone.json").bufferedReader().readText(), asked("board") ?: "board", asked("away"), asked("strong"), asked("clock"), asked("long") != null, asked("access") != "off", finger, asked("info") ?: "doc", asked("refresh"), asked("projects") != null, asked("hub") == "old", asked("requests"), asked("yours"),
            // --es vault phone: the vault of the app itself, which is empty where nobody made one.
            if (asked("vault") == "phone") (application as TrackerApp).model.vault else null)
        val drafts = Drafts()
        // --es alerts all|missing: with the notifications' part, everything in place or not.
        val alerts = asked("alerts")?.let { ExampleAlerts(settings, it == "all") }
        // --es keys hardware|software|unknown, or two of them with a comma: the key that signs, the one that opens. "phone": where the app's own are.
        val keys = if (asked("keys") == "phone") (application as TrackerApp)::keyPlaces
        else asked("keys")?.split(',')?.map { n -> KeyPlace.entries.first { it.name.equals(n, ignoreCase = true) } }?.let { { KeyPlaces(it.first(), it.last()) } }
        setContent { App(phone, settings, drafts, alerts = alerts, reader = reader, keys = keys) }
    }
}

private const val LONG = "npm install --save-dev fake-clock@11.2.0 vite-tsconfig-paths@5.1.4 --registry https://registry.example --ignore-scripts --no-audit --no-fund && npm run build -- --mode staging && npm test -- --run --reporter=verbose tests/countdown && git push origin main --follow-tags"

private class ExampleAlerts(private val settings: Settings, all: Boolean) : Alerts {
    override var allowed by mutableStateOf(all)
    override var unrestricted by mutableStateOf(all)
    override val maker = !all
    override fun turn(on: Boolean) = settings.alerts(on)
    override fun allow() { allowed = true }
    override fun unrestrict() { unrestricted = true }
    override fun openMaker() = Unit
}

/**
 * "strong": none|notsetup|off|waiting|on|doubt|gone, the key that asks for a fingerprint. "clock": ahead|behind, the phone's is wrong.
 * "info": doc|empty|newer|broken|none, what came about what the project is made of. "refresh": why collecting it again fails (a name of Say).
 * "many": projects of every sort beside it: a large one, one without a task, one where all is done, one whose board has not come.
 * "oldHub" (--es hub old): the hub does not say which devices are connected.
 * "requests": on|off|newer, what chats prepared: one of each sort, none (as without it), or one of a later app.
 * "yours": on|over, tasks that are with the person and chats that wait for what they started; over: the time of that wait has passed.
 * "vault" (--es vault phone): the one of the app itself; null: a phone that cannot have one, and the bar has four places.
 * "access" false: the computer takes no change of a chat's access. "long": the permission is for a command, and the devices have names, that the system's dialog has no room for.
 */
private class ExamplePhone(vectors: String, which: String, away: String?, strong: String?, clock: String?, private val long: Boolean, access: Boolean, private val finger: PersonKey, info: String, private val refresh: String?, many: Boolean, private val oldHub: Boolean, requests: String?, yours: String?, override val vault: VaultModel?) : Phone {
    override val state: MutableStateFlow<UiState>

    init {
        val now = System.currentTimeMillis()
        // The example is of a day in the past: moved so that its last change was four minutes ago.
        val iso = Regex("\\d{4}-\\d\\d-\\d\\dT[0-9:.]+(Z|[+-]\\d\\d:\\d\\d)")
        val example = Json.parseToJsonElement(vectors).jsonObject.getValue(which).let { b -> if (long) Json.parseToJsonElement(b.toString().replace("npm install --save-dev fake-clock", LONG)) else b }
        val written = readBoard(example)!!
        val last = (written.tasks.mapNotNull { t -> t.at?.let(::epochMs) } + written.waiting.orEmpty().map { it.since }).maxOrNull() ?: now
        val moved = iso.replace(example.toString()) { Instant.fromEpochMilliseconds(epochMs(it.value)!! - last + now - 4 * 60_000).toString() }
        val board = readBoard(Json.parseToJsonElement(moved))!!.let { b -> if (access) b else b.copy(chats = b.chats.map { it.copy(changes = false) }) }
            // One chat writes with all that a chat's words may have in them.
            .let { b -> b.copy(tasks = b.tasks.map { if (it.id == "T-06") it.copy(last = LAST) else it }, waiting = b.waiting?.map { if (it.task == "T-06") it.copy(detail = DETAIL) else it }) }
            .let { b -> if (yours == null) b else b.copy(tasks = b.tasks.map { it.yours(now, if (yours == "over") -1 else 25) }) }
        val made = when (info) {
            "none" -> null
            "broken" -> InfoDoc(broken = true)
            else -> readInfo(Json.parseToJsonElement(vectors).jsonObject.getValue("info").jsonObject.getValue(info))
        }
        fun view(id: String, name: String, board: BoardDoc, busy: Boolean, computer: String) =
            ProjectView(id, name, board, if (id == "landing-page") talks(now) else ManagerDoc(enabled = true, running = busy), id, computer, now - if (away == null) 60_000 else 3 * 3_600_000, on = away != "computer", info = if (id == "landing-page") made else InfoDoc(), infoFrom = if (id == "landing-page") "Mac mini" else null)
        val prepared = if (requests == null || requests == "off") emptyList() else readRequests(Json.parseToJsonElement(vectors).jsonObject.getValue("requests").jsonObject.getValue(if (requests == "newer") "newer" else "doc"), "a", "Mac mini")
            .mapIndexed { i, r -> r.copy(since = now - (i + 2) * 60_000) }
        val calm = readBoard(Json.parseToJsonElement("""{"v":1,"waiting":[],"tasks":[{"id":"N-01","title":"Taslak","status":"done"},{"id":"N-02","title":"Kapak","status":"in_progress","agent":"claude-a","can":[]},{"id":"N-03","title":"Baskı","status":"waiting","can":[]}]}"""))!!
        val projects = listOf(view("landing-page", board.project?.name ?: "Landing page", board, false, "Mac mini").copy(requests = prepared), view("notes", "Notlar", calm, true, "MacBook"))
        state = MutableStateFlow(
            UiState(UiState.Stage.Ready, "https://hub.example", "Pixel", "", if (which != "board") projects.take(1) else if (many) projects + sorts(now) else projects, link = if (away == "hub") Link.Lost else Link.Live, clock = Clock.entries.find { it.name.equals(clock, ignoreCase = true) } ?: Clock.Right, seen = now - if (away == null) 0 else 7_200_000, strong = strong?.let(::strongOf), devices = others),
        )
    }

    private fun BoardTask.yours(now: Long, minutes: Int): BoardTask = when (id) {
        "T-12" -> copy(withPerson = WithPerson(agent!!, now - 50 * 60_000), watching = Watching("the preview build of the second pull request", now + minutes * 60_000L))
        "T-06" -> copy(withPerson = WithPerson(agent!!, now - 26 * 3_600_000, kept = true))
        else -> this
    }

    private fun sorts(now: Long): List<ProjectView> {
        fun at(minutes: Int) = Instant.fromEpochMilliseconds(now - minutes * 60_000L).toString()
        fun task(n: Int, status: String, title: String = "Örnek iş $n") = BoardTask("T-$n", title, status, agent = "claude-a", at = at((151 - n) * 47), can = emptySet())
        fun of(id: String, name: String, tasks: List<BoardTask>, waiting: List<Waiting> = emptyList()) =
            ProjectView(id, name, BoardDoc(chats = listOf(BoardChat("claude-a", "Arayüz")), tasks = tasks, waiting = waiting), ManagerDoc(enabled = true), id, "Mac mini", now - 120_000, on = true)
        val large = List(128) { task(it + 1, "done") } + listOf(
            task(129, "in_progress", "Fiyat kartlarını hizala"), task(130, "in_progress", "Kayıt formunu bağla"), task(133, "review", "Yazıları düzelt"),
            task(131, "blocked", "Fiyat sayfası").copy(can = setOf("task.answer", "task.reply", "task.handBack")), task(132, "blocked", "Alan adı kaydı").copy(reason = "Alan adı kaydı bekleniyor"),
        ) + List(17) { task(134 + it, if (it == 3) "ready" else "waiting") }
        return listOf(
            of("shop", "Örnek: mağaza", large, listOf(Waiting("aaaaaaaaaaaaaaaaaaaaaaaa", "T-131", WaitingKind.Decision, "claude-a", now - 600_000, "Fiyat sayfasında yıllık plan da görünsün mü?", choices = listOf(Choice("Evet", recommended = true), Choice("Hayır")), text = true))),
            of("empty", "Örnek: yeni proje", emptyList()),
            of("papers", "Örnek: belgeler", List(20) { task(it + 1, "done") }),
            ProjectView("later", "Örnek: henüz gelmedi", on = true),
        )
    }

    private fun of(action: String, project: String, task: String? = null) = Earlier(action, state.value.projects.find { it.id == project }?.name.orEmpty(), task, nowMillis())

    private suspend fun play(key: String, say: Say?, of: Earlier? = null, then: (UiState) -> UiState = { it }): Boolean {
        state.update { it.copy(busy = it.busy + key) }
        delay(900)
        state.update { then(it.copy(busy = it.busy - key, notices = listOfNotNull(say?.let { s -> Notice(s, of = of) }))) }
        return true
    }

    private suspend fun confirmed(what: Confirm): Boolean = try {
        if (finger.publicKeyX963() == null) finger.make()
        finger.show(what)
        finger.sign(byteArrayOf(1), what)
        true
    } catch (e: NoticeException) {
        state.update { it.copy(notices = listOf(Notice(e.say))) }
        false
    } catch (e: KeyGone) {
        finger.forget()
        false
    }

    override suspend fun answer(project: String, waiting: Waiting, choice: Int?, text: String?): Boolean {
        if (waiting.strong && choice != null && !confirmed(state.value.projects.first { it.id == project }.confirm(waiting, waiting.choices[choice]))) return false
        play(waiting.id, null) { it.copy(answered = it.answered + waiting.id) }
        delay(1500)
        state.update { s -> s.copy(projects = s.projects.map { p -> p.copy(board = p.board?.let { b -> b.copy(waiting = b.waiting?.filter { it.id != waiting.id }, tasks = b.tasks.map { if (it.id == waiting.task) it.copy(status = "in_progress", shown = null, reason = null) else it }) }) }) }
        return true
    }

    override suspend fun act(project: String, task: String, action: String) = play(busyKey(project, task, action), Say.Done, of(action, project, task))
    override suspend fun reply(project: String, task: String, text: String) = play(busyKey(project, task, "task.reply"), Say.Sent, of("task.reply", project, task))
    override suspend fun later(project: String, task: String, at: Long?) = play(busyKey(project, task, "task.later"), Say.Done, of("task.later", project, task))
    override suspend fun setAccess(project: String, chat: String, access: Access): Boolean {
        val view = state.value.projects.first { it.id == project }
        val now = view.board!!.chats.first { it.id == chat }
        if (!confirmed(view.confirm(now, now.access!!, access))) return false
        return play(accessKey(project, chat), Say.AccessSet, of("access.set", project, now.called())) { s ->
            s.copy(projects = s.projects.map { p -> if (p.id != project) p else p.copy(board = p.board!!.copy(chats = p.board!!.chats.map { if (it.id == chat) it.copy(access = access) else it })) })
        }
    }
    override suspend fun decide(project: String, request: ChatRequest, approve: Boolean): Boolean {
        val view = state.value.projects.first { it.id == project }
        val about = state.value.about(view, request)
        if (!confirmed(Confirm.Request(about, request, approve))) return false
        return play(request.id, if (approve) Say.RequestApproved else Say.RequestDeclined, Earlier(if (approve) APPROVE else DECLINE, about, null, nowMillis())) { s ->
            s.copy(projects = s.projects.map { p -> p.copy(requests = p.requests.filter { it.id != request.id }) })
        }
    }
    override suspend fun refreshInfo(project: String): Boolean {
        val said = refresh?.let { r -> Say.entries.first { it.name == r } } ?: Say.InfoDone
        delay(1500)
        return play(refreshKey(project), said, of(REFRESH, project)) { s ->
            if (said != Say.InfoDone) s else s.copy(projects = s.projects.map { p -> if (p.id != project) p else p.copy(info = InfoDoc((p.info?.info ?: ProjectInfo(0)).copy(at = nowMillis())), infoFrom = p.computerName) })
        }
    }
    override suspend fun stopAll(projects: List<String>) = play("stop", Say.Done, of("stop.all", projects.singleOrNull().orEmpty()))

    /** A conversation with one of each: answered, stopped, being read, waiting. */
    private fun talks(now: Long): ManagerDoc {
        fun at(minutes: Int) = Instant.fromEpochMilliseconds(now - minutes * 60_000L).toString()
        fun run(id: String, state: String, minutes: Int, m: PersonMessage, reply: String? = null) = ManagerRunDoc(id, state, at(minutes), m.text, listOf(m), reply)
        return ManagerDoc(
            enabled = true, running = true, live = ManagerLiveDoc(at(1)),
            queued = listOf(PersonMessage("m4", "Bir de fiyat tablosunu telefonda dener misin?", at(0), edited = true)),
            log = listOf(
                run("r3", "running", 1, PersonMessage("m3", "Yeni kapak görseli bu. Yazı üstünde okunuyor mu?", at(1), listOf("img-cover.png"))),
                run("r2", "stopped", 12, PersonMessage("m2", "Renkleri de gözden geçir.", at(12))),
                run("r1", "done", 30, PersonMessage("m1", "Bugün ne bitti?", at(30)), ANSWER),
            ),
        )
    }

    private fun manager(project: String, to: (ManagerDoc) -> ManagerDoc) =
        state.update { s -> s.copy(projects = s.projects.map { if (it.id == project) it.copy(manager = to(it.manager ?: ManagerDoc())) else it }) }

    private val images = java.util.concurrent.ConcurrentHashMap<String, ByteArray>()

    override suspend fun write(project: String, text: String, attached: List<Attached>, editing: String?, answerFirst: Boolean, finger: Boolean): Boolean {
        val new = attached.count { it is Attached.New }
        if (finger) {
            state.update { it.copy(writing = it.writing + (project to Writing(0, new, confirming = true))) }
            if (!confirmed(Confirm.Message(state.value.projects.first { it.id == project }.name, seenText(text), attached.size, change = editing != null))) {
                state.update { it.copy(writing = it.writing - project) }
                return false
            }
        }
        for (n in 0..new) {
            state.update { it.copy(writing = it.writing + (project to Writing(n, new, asked = n == new))) }
            delay(700)
        }
        val ids = attached.mapIndexed { i, a -> if (a is Attached.Kept) a.id else "img-${System.nanoTime()}-$i".also { images[it] = (a as Attached.New).bytes } }
        val m = PersonMessage(editing ?: "m${System.nanoTime()}", text, Instant.fromEpochMilliseconds(System.currentTimeMillis()).toString(), ids, edited = editing != null)
        manager(project) { d ->
            if (d.queued.any { it.id == editing }) d.copy(queued = d.queued.map { if (it.id == editing) m else it })
            else d.copy(queued = d.queued + m, log = if (editing == null) d.log else d.log.filter { r -> r.messages.none { it.id == editing } })
        }
        state.update { it.copy(writing = it.writing - project) }
        return true
    }

    override suspend fun unsend(project: String, id: String) = play(unsendKey(project, id), null).also { manager(project) { d -> d.copy(queued = d.queued.filter { it.id != id }) } }

    override suspend fun stopLook(project: String) = play(stopKey(project), null).also {
        manager(project) { d -> d.copy(running = false, live = null, log = d.log.map { if (it.state == "running") it.copy(state = "stopped") else it }) }
    }

    /** Drawn: the example has no files. */
    override suspend fun image(project: String, id: String): ByteArray? = images.getOrPut(id) {
        delay(600)
        val b = Bitmap.createBitmap(960, 640, Bitmap.Config.ARGB_8888)
        Canvas(b).apply {
            drawColor(0xff20404a.toInt())
            drawCircle(700f, 260f, 150f, Paint().apply { color = 0xffe8b04a.toInt() })
            drawRect(0f, 440f, 960f, 640f, Paint().apply { color = 0xff12262d.toInt() })
        }
        ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    /** The computer let all the others in, this phone too. */
    private val others get() = guests.let { listOf(DeviceView("a", "Mac mini", "7K2M-Q9TX-4HWD-R3VN", computer = true, strong = false, along = it + DeviceView("p", "Pixel", "", computer = false, strong = false, own = true), stranded = !long), DeviceView("e", "MacBook Air", "9TRC-05XN-W3ZE-H6PA", computer = true, strong = false), DeviceView("f", "iMac", "2BQF-7GMY-K8SD-41VJ", computer = true, strong = false)) + it }
    private val guests get() = listOf(DeviceView("b", if (long) "Tablet of the meeting room on the second floor" else "Tablet", "M4XE-81ZP-C6QF-2YKB", computer = false, strong = false), DeviceView("d", "", "PX5T-0VJ2-N8GA-KE4W", computer = false, strong = false, known = false))

    private fun strongOf(name: String) = StrongView(
        StrongView.Stage.entries.find { it.name.equals(name, ignoreCase = true) } ?: if (name == "doubt") StrongView.Stage.On else StrongView.Stage.Off,
        when (name) { "none" -> Biometry.None; "notsetup" -> Biometry.NotSetUp; else -> Biometry.Ready },
        if (name in setOf("on", "waiting", "doubt")) "3FHA-W7NC-90RT-XE5J" else "",
        doubt = name == "doubt",
    )

    override suspend fun setUpStrong(name: String) = play(STRONG_KEY, null) { it.copy(strong = strongOf("waiting")) }
    override suspend fun turnOffStrong(hereOnly: Boolean) = play(STRONG_KEY, null) { it.copy(strong = strongOf("off")) }
    override suspend fun findDevice(code: String): Newcomer? = Newcomer("c", "MacBook", if (code.startsWith("1") || code.startsWith("2")) "node" else "app", code.startsWith("2") || code.startsWith("3"), Jwk(x = "", y = ""), "9DQS-V2JK-7MXA-T8WE").also { play(STRONG_KEY, null) }
    override suspend fun letIn(device: Newcomer) = confirmed(device.confirm()) && play(STRONG_KEY, Say.DeviceIn, Earlier("device.in", device.name, null, nowMillis())) { it.copy(devices = it.devices + DeviceView(device.kid, device.name, device.code, device.computer, device.strong)) }
    override suspend fun takeOut(device: DeviceView) = confirmed(device.confirm()) && play(STRONG_KEY, Say.DeviceOut, Earlier("device.out", device.name, null, nowMillis())) { it.copy(devices = it.devices - device - device.along.toSet()) }

    override suspend fun watchPresence() {
        if (!oldHub) state.update { it.copy(presence = mapOf("a" to Presence(true), "b" to Presence(false, nowMillis() - 3 * 3_600_000), "d" to Presence(false), "e" to Presence(false, nowMillis() - 2 * 3_600_000), "f" to Presence(true)), presenceAt = nowMillis()) }
        // As a hub would, so that it does not grow old.
        while (true) {
            delay(30_000)
            state.update { it.copy(presenceAt = nowMillis()) }
        }
    }

    /** One that works, one that is off, and one with an app that says nothing. */
    override suspend fun watchVitals() {
        val gb = 1024L * 1024 * 1024
        val busy = Vitals("0.4.0", 37, Space(2_800_000_000, 16 * gb), Space(14_000_000_000, 494_384_795_648), 3, listOf(VitalLimit("Claude Code", nowMillis() + 5_400_000, true)))
        val off = Vitals("0.3.0", 4, Space(5 * gb, 8 * gb), Space(120_000_000_000, 245_107_195_904), 0, emptyList())
        state.update { if (oldHub) it.copy(untold = Unsaid.HubOld) else it.copy(told = mapOf("a" to SaidVitals(nowMillis(), busy), "e" to SaidVitals(nowMillis() - 2 * 3_600_000 - 90_000, off)), untold = null) }
        watchPresence()
    }

    override suspend fun removeProject(project: String) = confirmed(state.value.projects.first { it.id == project }.confirmRemoval()) && play(STRONG_KEY, Say.ProjectOut, of("project.out", project)) { s -> s.copy(projects = s.projects.filter { it.id != project }) }

    override suspend fun leave(hereOnly: Boolean) = false
    override fun register(url: String, name: String, computerCode: String) = Unit
    override fun cancelPairing() = Unit
    override fun retry() = Unit
    override fun select(project: String?) = state.update { it.copy(selected = project) }
    override fun dismissNotice(notice: Notice?) = state.update { it.copy(notices = if (notice == null) emptyList() else it.notices - notice) }
}

/** An answer with all that the manager's answers may have in them. */
private val ANSWER = """
## Bugün bitenler
**İki iş bitti**, fiyat tablosu *gözden geçiriliyor*:

1. **T-04 Başlık bölümü**: `Hero.tsx` yenilendi
   - telefonda iki satır
   - kapak görseli ~~eski~~ yeni
2. **T-06 İletişim formu**: denemek için

   ```sh
   npm ci
   npm run test -- --project landing-page --reporter verbose
   ```
3. Ayrıntısı [PR 12](https://example.com/pr/12) içinde

> Fiyatlar **aylık** mı görünsün, yıllık mı?
> - Bence aylık

| Görev | Durum | Kimde |
|---|---|---|
| T-07 Fiyat tablosu | gözden geçiriliyor, iki not yazıldı | Claude A |
| T-08 Alt bölüm | hazır | Codex A |

---
Çok uzun bir yol: `apps/web/src/components/pricing/PricingTableWithMonthlyAndYearlySwitch.tsx`
""".trim()

/** What a chat wrote last, cut as the computer cuts it. */
private val LAST = """
**Form sahte API ile çalışıyor.** Bu turda:

- `SignupForm.tsx` hata yazısını gösteriyor
- *Boş e-posta* uyarısı eklendi
  - iki dilde

```sh
npm run test -- --project landing-page --reporter verbose
```
Sırada: **mobil düzen ve gönder düğmesinin bekleme hâ…
""".trim()

private val DETAIL = "Tasarım değişkenlerinde **ikisi de** var:\n\n- `--color-warning` turuncu\n- `--color-danger` kırmızı\n\nDüğme turuncu olduğu için ben **kırmızıyı** öneriyorum."
