package com.aitrackingsystem.shared

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlin.concurrent.Volatile

/**
 * The person's vault on this phone (docs/cloud/vault.md): what the screens show of it and do with it. It works without a connection;
 * the hub gets what is closed and signed already, and nothing the hub says counts before VaultBook found it right.
 *
 * In clear there are only: the list keys and titles while it is unlocked, and one secret while it is shown. "lock" ends both at once.
 *
 * "day": the phone's everyday key, which brings things to the hub. "hubNow": the connection, null while the phone has none;
 * "hubUrl": what stands in the kit. "idle": how long it stays unlocked without a touch, "showing": how long a secret is shown,
 * "keeping": how long the words of a new kit stay without a touch, also behind the lock, "patience": how long the service has to answer (ms).
 */
class VaultModel(
    private val crypto: DeviceCrypto, private val day: Jwk, private val signer: VaultSigner, private val keys: VaultKeys, private val files: VaultFiles,
    private val hubNow: () -> Hub?, private val hubUrl: () -> String, private val dispatcher: CoroutineDispatcher = Dispatchers.Default,
    private val kits: VaultKits = VaultKits(crypto, Sealer(crypto, deviceId(day)), dispatcher), private val idle: Long = 120_000, private val showing: Long = 30_000, private val keeping: Long = 300_000, private val patience: Long = 20_000, private val clock: () -> Long = ::nowMillis,
    private val proofs: KeyProofs = KeyProofs(signers = keys.signers),
) {
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val sealer = Sealer(crypto, deviceId(day))
    private val reader = VaultReader(sealer)
    private val writer = VaultWriter(sealer, crypto)
    private val json = Json { ignoreUnknownKeys = true }
    private val _view = MutableStateFlow(VaultView(able = keys.able(), soft = keys.soft))
    val view: StateFlow<VaultView> = _view

    /** What follows is changed only by who has the turn; a question to the person is part of it. */
    private val turn = Mutex()
    private var book = VaultBook(reader)
    private var note = VaultNote()
    private val bodies = mutableMapOf<String, VaultItem>()

    /** The lists from before two were joined, as they stand in the note. */
    private var asides = listOf<VaultBook>()

    /** The hub's list, while it is another one than this phone's, and what the hub had when it was read. */
    private var other: Pair<VaultNews, VaultBook>? = null
    @Volatile private var guest: VaultJoin? = null
    private var askedUntil: Long? = null

    /** How long each of them is, for [full]. */
    private val sizes = mutableMapOf<String, Int>()
    private var hubSays = VaultHub.Unreached
    /** Something waits that was closed for others than who is in now. */
    private var stale = false
    @Volatile private var opened: OpenedVault? = null
    private var ended = false

    /** Something could not be written: what is in memory may say more than the disk, which counts. */
    private var torn = false

    /** The list keys by their id, and the titles they opened. Each unlocking is another object: what was begun before a lock does not go on after it. */
    private class Unlocked(val keys: Map<String, VaultKey>) {
        val texts = mutableMapOf<String, VaultText>()

        /** What was used last, once it was read. */
        var used: List<String>? = null
    }
    @Volatile private var unlocked: Unlocked? = null

    /** How often it was locked from outside: what the person was asked before that does not open it after. */
    @Volatile private var locks = 0
    @Volatile private var touchedAt = 0L
    private var watch: Job? = null
    private var hide: Job? = null
    private var fade: Job? = null
    private val wake = Channel<Unit>(Channel.CONFLATED)

    /** What came for the vault, in its order. */
    private val incoming = Channel<Envelope>(64, BufferOverflow.DROP_OLDEST)
    private var asks = listOf<VaultQuestion>()
    private var browser = listOf<BrowserAsk>()

    /** The offer that the person opened, in clear: until it is kept or refused, runs out, or the vault is locked. */
    @Volatile private var offered: Pair<String, Login>? = null
    private var settled = listOf<String>()

    /** When something came last from a device that is not the service. */
    private var strange = 0L
    private var expiry: Job? = null

    /** The look at the hub that goes on. Each of its steps is kept as it is done, so it can be broken off at any place. */
    @Volatile private var syncing: Job? = null
    private var again: Job? = null

    /** A vault that was read with the kit, before this phone is in. "read": the hub took note of the kit just now. */
    private class OpenedVault(val kit: OpenedKit, val book: VaultBook, val texts: Map<String, String>, val read: Boolean) {
        /** The new kit of a roster that was sent: it may have arrived though no answer came. */
        var fresh: VaultKit? = null
    }

    init {
        scope.launch {
            turn.withLock {
                load()
                show()
            }
            launch { for (e in incoming) turn.withLock { if (taken(e)) show() } }
            var tries = 0
            for (x in wake) {
                scope.launch {
                    turn.withLock {
                        try {
                            sync()
                        } finally {
                            mended()
                        }
                        show()
                    }
                }.also { syncing = it }.join()
                // A hub that is there but did not answer this once is asked again by itself, more and more seldom.
                again?.cancel()
                if (hubSays != VaultHub.Unreached || hubNow() == null) tries = 0
                else again = scope.launch {
                    delay(2_000L shl tries++.coerceAtMost(7))
                    wake.trySend(Unit)
                }
            }
        }
    }

    // --- on the disk ----------------------------------------------------------------------------

    private fun line(e: Envelope) = json.encodeToString(Envelope.serializer(), e)

    /** Half a line is what a crash left: it was never told to anybody as kept. */
    private fun lines(name: String): List<Envelope> = files.read(name).orEmpty().split('\n').mapNotNull { l -> runCatching { json.decodeFromString(Envelope.serializer(), l) }.getOrNull() }

    private fun load() {
        note = files.read(NOTE)?.let { runCatching { json.decodeFromString(VaultNote.serializer(), it) }.getOrNull() } ?: VaultNote()
        book = read(lines(rosterFile(note.turn)), lines(changeFile(note.turn)) + note.waits)
        asides = note.aside.map { a -> read(lines(rosterFile(a.turn)), lines(changeFile(a.turn)) + a.waits) }
        book.broken = book.broken || note.broken
        bodies.clear()
        sizes.clear()
    }

    private fun read(rosters: List<Envelope>, changes: List<Envelope>): VaultBook = VaultBook(reader).also { b ->
        val now = clock()
        for (r in rosters) if (b.take(r, now) != null) b.broken = true
        if (!b.empty) for (c in changes) if (b.change(c, now).let { it != null && it != VaultProblem.LATE }) b.broken = true
    }

    private fun kept(work: () -> Unit) = try {
        work()
    } catch (e: Exception) {
        torn = true
        throw NoticeException(Say.VaultNotKept)
    }

    /** After something was not written: back to what the disk has. What the hub has more is fetched again. */
    private fun mended() {
        if (!torn) return
        load()
        torn = false
    }

    private fun noted(n: VaultNote) {
        if (n == note) return
        kept { files.write(NOTE, json.encodeToString(VaultNote.serializer(), n)) }
        note = n
    }

    /** Appended after what a crash may have left of a line. */
    private fun add(name: String, e: Envelope) = kept { files.add(name, line(e)) }
    private fun rosterFile(turn: Int) = if (turn == 0) ROSTERS else "$ROSTERS-$turn"
    private fun changeFile(turn: Int) = if (turn == 0) CHANGES else "$CHANGES-$turn"

    /** A body as it was read, checked when it came. */
    private fun body(ver: String, on: VaultBook = book): VaultItem? = bodies[ver] ?: files.read(BODY + ver)?.let { text ->
        // Somebody may have named it for another item too: it is of the one that stands in it.
        on.items.asSequence().flatMap { on.open(it) }.filter { it.ver == ver }.firstNotNullOfOrNull { v -> rosterOf(v, on)?.let { reader.item(text, ver, v.item, it).value } }?.also { bodies[ver] = it; sizes[ver] = text.length }
    }

    private fun rosterOf(v: VaultVersion, on: VaultBook = book): VaultRoster? = on.changes.find { it.hash == v.change }?.let { c -> on.rosters.find { it.hash == c.body.roster } }

    // --- what the screens see -------------------------------------------------------------------

    private val me: String? get() = signer.vaultJwk?.let(::deviceId)

    /** This phone in the newest roster, with the keys it has now; null: it is out. */
    private fun own(): VaultMember? {
        val open = keys.openX963() ?: return null
        return (if (book.empty) null else book.newest.member(me ?: return null))?.takeIf { it.role == "phone" && it.open.key == jwkOf(open) && it.day == day }
    }

    /** This phone is in, with the keys it has now. */
    private fun here(b: VaultBook): Boolean = me?.let { b.newest.member(it) }?.let { it.open.key == keys.openX963()?.let(::jwkOf) } == true

    /** Its key that signs was in it before, or is still named there beside keys that ended. */
    private fun used(b: VaultBook): Boolean = me.let { id -> id != null && !here(b) && (b.newest.member(id) != null || b.newest.body.gone.any { it.kid == id }) }

    /** A recovery was sent, this phone does not know that it is in, and its keys are still there. Keys without a vault are from one too: when setting one up fails they are forgotten. */
    private fun unfinished(): Boolean = own() == null && note.asked == null && (note.sent != null || book.empty) && keys.openX963() != null

    private fun kitNow(): VaultMember? = book.newest.body.members.find { it.role == "kit" }

    private fun stage(): VaultView.Stage = when {
        book.empty -> VaultView.Stage.None
        own() == null -> VaultView.Stage.Out
        note.split -> VaultView.Stage.Split
        kitNow()?.tried == null -> VaultView.Stage.Setup
        book.broken || book.missing().isNotEmpty() -> VaultView.Stage.Behind
        else -> VaultView.Stage.Ready
    }

    private fun side(v: VaultVersion, u: Unlocked): VaultSide? {
        val b = body(v.ver) ?: return null
        val text = u.texts.getOrPut(v.ver) { u.keys[b.list.key]?.let { reader.title(book.newest.vault, b, it) }?.let(VaultText::of) ?: return null }
        return VaultSide(v.ver, v.by, v.at, text, SecretKind.entries.mapNotNull { k -> b.parts.find { it.kind == k.word }?.let { k to it.id } }.toMap(), open = text.chats != null && cards(b).isNotEmpty())
    }

    /** Whether everybody who is in could open this part, and one of the sweep keys: those from before two lists were joined count no more. */
    private fun whole(p: VaultPart) = book.newest.body.members.all { m -> m.role == "service" || p.wraps.any { it.to == m.kid } } && p.wraps.any { it.to in book.newest.sweeps }

    /** All bodies that count and that somebody who is in cannot open. */
    private fun unclosed(): List<VaultVersion> = if (own() == null) emptyList() else book.items.flatMap { book.counting(it) }.filter { v -> body(v.ver)?.parts?.all(::whole) == false }

    private fun show() {
        if (ended) return
        val stage = stage()
        // A change goes on being there after a phone was let in or taken out; what it says about the vault is made here in one place.
        val u = unlocked
        val waits = note.waits.mapNotNull { hashOf(it) }.toSet()
        val counts = if (book.empty) emptyMap() else book.items.associateWith { book.counting(it) }.filterValues { it.isNotEmpty() }
        val entries = if (u == null) emptyList() else counts.mapNotNull { (item, all) ->
            val sides = all.mapNotNull { side(it, u) }
            if (sides.isEmpty()) null else VaultEntry(item, sides, all.any { it.change in waits }, book.deletedBy(item), book.history(item), item == note.trial)
        }.sortedBy { searchable(it.text.title) }
        val left = unclosed()
        val shut = left.filter { x -> body(x.ver)!!.parts.any { p -> !whole(p) && !opensHere(p) } }
        val outs = if (book.empty) emptyList() else book.newest.body.gone.map { it.kid }.filter { book.wasPhone(it) && it !in note.fine }
        val since = outs.mapNotNull { book.goneAt(it) }.maxOrNull()
        val last = book.changes.maxByOrNull { it.at }
        val apart = asides.indices.flatMap { n -> leftIn(n) }
        val stuck = apart.count { !it.opens }
        val again = stale && note.waits.isNotEmpty() || apart.size > stuck
        overdue()
        _view.update { v ->
            // Another phone made a newer page, or two lists were joined without this one: nobody is to keep a page that opens nothing.
            val over = v.fresh != null && (book.empty || book.newest.member(v.fresh.kid) == null)
            v.copy(
                fresh = v.fresh.takeIf { !over }, problem = if (over) Say.VaultOldKit else v.problem,
                service = service()?.let { m -> VaultService(m.kid, book.rosters.first { it.member(m.kid) != null }.at) }, code = if (book.empty) "" else reader.code(book.rosterRecords.first()),
                asks = asks.map { asked(it, u) }, browser = browser, offered = v.offered?.takeIf { it.req == offered?.first }, settled = settled.toSet(),
                stage = stage, able = keys.able(), signer = signer.vaultJwk != null, signerUsed = (opened?.book ?: book.takeIf { !it.empty })?.let(::used) == true, unsure = unfinished(), soft = keys.soft, open = u != null, items = entries, recent = if (u == null) emptyList() else usedIn(u).mapNotNull { id -> entries.find { it.item == id } }.take(SHOWN_USED), count = counts.size,
                phones = if (book.empty) emptyList() else phones(book), tried = if (book.empty) null else kitNow()?.tried,
                waiting = note.waits.size + apart.size - stuck, again = again, anew = if (again) toClose(outdated(), apart).count { !it.nothing } else 0, stuck = stuck, unsent = if (stage == VaultView.Stage.Out) note.waits.size + apart.size else 0,
                let = let(), asked = note.asked?.let { VaultAsked(reader.code(it), askedUntil) }, split = if (stage == VaultView.Stage.Split) splitNow() else null, unclosed = left.size - shut.size, needsKit = note.recovering && shut.isNotEmpty(), shut = entries.filter { e -> shut.any { it.item == e.item } },
                missing = if (book.empty) emptyList() else book.missing(), last = last?.let { VaultPast(it.by, it.at, false) }, hub = hubSays, kitUsed = note.kitNew,
                held = if (stage == VaultView.Stage.None || stage == VaultView.Stage.Out) emptyList() else heldNow(entries),
                lost = outs, toChange = if (since == null) emptyList() else entries.filter { e -> e.sides.any { it.parts.isNotEmpty() && it.text.changed < since } },
                shown = v.shown?.takeIf { u != null }, full = if (book.empty) null else full(counts.size),
            )
        }
        // Locked between the two: what was put there goes again.
        if (u != null && unlocked !== u) lock()
    }

    private fun let(): VaultLet? = if (book.empty) null else book.rosters.indices.drop(1).reversed().firstNotNullOfOrNull { n ->
        val r = book.rosters[n]
        if (r.by != me) null else r.body.members.find { m -> m.role == "phone" && book.rosters[n - 1].member(m.kid) == null && book.newest.member(m.kid) != null }?.let { VaultLet(it.kid, r.at, reader.code(book.rosterRecords[n])) }
    }

    /** Each record has some 400 characters beside what it says. */
    private fun full(items: Int): VaultFull? =
        fullOf(items, sizes.values.sumOf { it.toLong() }, book.rosters.size, book.changes.size, (book.rosterRecords + book.changeRecords).sumOf { it.payload.length + 400L })

    private fun phones(b: VaultBook) = b.newest.body.members.filter { it.role == "phone" }.map { m -> VaultPhone(m.kid, m.kid == me, m.proof == "hardware", b.rosters.first { it.member(m.kid) != null }.at) }
    private fun hashOf(e: Envelope) = reader.hash(e.payload)
    private fun opensHere(p: VaultPart): Boolean = sweepsHere().let { ids -> p.wraps.any { it.to == me || it.to in ids } }

    /** The sweep keys that this phone's ring has. */
    private fun sweepsHere(): Set<String> = (asides + book).flatMap { b ->
        // A kit does not hold the sweep keys: after a recovery nobody who came with it has those from before.
        val ids = mutableSetOf<String>()
        for ((n, r) in b.rosters.withIndex()) {
            if (n > 0 && b.rosters[n - 1].member(r.by)?.role == "kit") ids.clear()
            ids += r.body.sweep.id
        }
        ids
    }.toSet()

    /** Does it, one after the other, and says what went wrong. Null: it was not done. */
    private suspend fun <T : Any> doing(work: suspend () -> T?): T? {
        touched()
        _view.update { it.copy(problem = null, said = null) }
        // A slow hub does not make the person wait: it is looked at again afterwards.
        val broken = syncing?.takeIf { it.isActive }?.also { it.cancel() }
        if (broken != null) look()
        return turn.withLock {
            _view.update { it.copy(busy = true) }
            try {
                work()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _view.update { it.copy(problem = sayOf(e)) }
                null
            } finally {
                mended()
                show()
                _view.update { it.copy(busy = false) }
            }
        }
    }

    private fun sayOf(e: Exception): Say = when (e) {
        is KeyGone -> {
            // The one that opens ends together with the one that signs: a finger or a face was added.
            keys.forget()
            lock()
            Say.KeyGone
        }
        is NoticeException -> e.say
        is HubException -> if (e.status == 429 || e.status >= 500) Say.HubLater else Say.HubRefused
        else -> Say.Unreachable
    }

    fun dismissProblem() = _view.update { it.copy(problem = null) }

    /** What the phone can do, or its key that signs, may have changed; and what the hub has is looked at again. */
    fun look() {
        wake.trySend(Unit)
    }

    /** Ends its work without waiting for it (tests). */
    fun stop() {
        ended = true
        lock()
        scope.cancel()
    }

    /** Ends its work. "forget": nothing of the vault stays on this phone, its keys neither. */
    suspend fun close(forget: Boolean = false) {
        ended = true
        lock()
        scope.coroutineContext[Job]?.cancelAndJoin()
        if (forget) {
            files.clear()
            keys.forget()
        }
    }

    /** Takes the closed copy and the vault's keys off this phone. The vault stays where else it is. */
    suspend fun remove(): Boolean = doing {
        lock()
        files.clear()
        keys.forget()
        begins(VaultNote(), VaultBook(reader))
        hubSays = VaultHub.Unreached
        asks = emptyList()
        browser = emptyList()
        _view.update { it.copy(fresh = null) }
        true
    } ?: false

    /** Another vault, or none, takes the place of what was here. It is on the disk already. */
    private fun begins(n: VaultNote, b: VaultBook) {
        note = n
        book = b
        asides = emptyList()
        other = null
        askedUntil = null
        bodies.clear()
        sizes.clear()
        stale = false
    }

    // --- locked and unlocked -------------------------------------------------------------------

    /** At once, whatever goes on: nothing in clear is left, nor a kit that was opened. One that was not saved yet stays until it is. */
    fun lock() {
        locks++
        cleared()
    }

    private fun cleared() {
        unlocked = null
        opened = null
        offered = null
        guest = null
        hide?.cancel()
        watch?.cancel()
        // What is asked stays, without what the phone knows of the item.
        fun closed(a: VaultAsk) = VaultAsk(a.question, if (a.state == AskState.Closed || a.state == AskState.Changed) a.state else AskState.Locked)
        // That a question of the browser ended stays: it names only the address, which stood there while locked, too.
        _view.update { it.copy(open = false, items = emptyList(), recent = emptyList(), toChange = emptyList(), shown = null, found = null, guest = null, said = it.said?.takeIf { s -> s.what == VaultSaid.What.Ended }, offered = null, asks = it.asks.map(::closed), held = it.held.map { h -> h.copy(title = null) }) }
    }

    /** The person did something on its screens. */
    fun touched() {
        touchedAt = clock()
    }

    /** "since": how often it had been locked when this began. Locked since then, it stays so. */
    private fun unlockedWith(all: List<VaultKey>, since: Int = locks): Unlocked = Unlocked(all.associateBy { it.id }).also {
        unlocked = it
        overseen()
        notLocked(since)
    }

    /** After what it guards was put there: a lock comes from elsewhere at any moment, and would have found nothing to clear before. */
    private fun notLocked(since: Int) {
        if (locks == since) return
        cleared()
        throw NoticeException(Say.VaultLocked)
    }

    /** After a new list key: opens on with it, unless it was locked while the hub was asked. */
    private fun unlockedOn(u: Unlocked, list: List<VaultKey>) {
        val since = locks
        if (unlocked === u) unlockedWith(list, since)
    }

    /** Locked by itself when the person does nothing for a while. */
    private fun overseen() {
        touched()
        watch?.cancel()
        watch = scope.launch {
            while (true) {
                val left = touchedAt + idle - clock()
                if (left <= 0) break
                delay(left)
            }
            lock()
        }
    }

    private fun member(): VaultMember = own() ?: throw NoticeException(if (signer.vaultJwk == null) Say.VaultNoSigner else Say.VaultLocked)

    /** Opens a ring with this phone's own key: asks the person once. */
    private suspend fun ring(sweep: Boolean, what: Confirm, on: VaultBook = book): List<VaultKey> {
        val m = member()
        // The box is in the newest roster that gave this phone one: who stays while no key is new gets none again.
        val id = if (sweep) on.newest.body.sweep.id else on.newest.body.list.id
        val roster = on.rosters.last { r -> (if (sweep) r.body.sweep.id else r.body.list.id) == id && reader.boxOf(r, sweep, m.kid) != null }
        val shared = keys.agree(x963Of(reader.boxOf(roster, sweep, m.kid)!!.epk), what)
        return reader.ring(roster, sweep, m.kid) { shared } ?: throw NoticeException(Say.VaultBroken)
    }

    private suspend fun ensureOpen(): Unlocked = unlocked?.takeIf { book.newest.body.list.id in it.keys } ?: locks.let { since -> unlockedWith(ring(false, Confirm.Vault(VaultStep.Unlock)), since) }

    suspend fun unlock(): Boolean = doing {
        ensureOpen()
        true
    } ?: false

    /** The one that has to be there still: it was locked while the person was asked. */
    private fun still(u: Unlocked) {
        if (unlocked !== u) throw NoticeException(Say.VaultLocked)
    }

    private fun titleOf(ver: String, u: Unlocked, on: VaultBook = book): VaultText = body(ver, on)?.let { b -> u.texts[ver] ?: u.keys[b.list.key]?.let { reader.title(book.newest.vault, b, it) }?.let(VaultText::of) } ?: throw NoticeException(Say.VaultBroken)

    /** The key of one part, with this phone's own key. */
    private suspend fun partKey(item: String, p: VaultPart, what: Confirm): ByteArray {
        val m = member()
        val box = reader.boxOf(p, m.kid) ?: throw NoticeException(Say.VaultBroken)
        val shared = keys.agree(x963Of(box.epk), what)
        return reader.partKey(book.newest.vault, item, p, m.kid) { shared } ?: throw NoticeException(Say.VaultBroken)
    }

    private fun secret(item: String, p: VaultPart, key: ByteArray): VaultSecret = reader.part(book.newest.vault, item, p, key)?.let(VaultSecret::of) ?: throw NoticeException(Say.VaultBroken)

    /** Shows one secret for a while. */
    suspend fun reveal(item: String, ver: String, kind: SecretKind): Boolean = doing {
        val u = ensureOpen()
        val p = part(item, ver, kind)
        val key = partKey(item, p, Confirm.Vault(VaultStep.Show, titleOf(ver, u).title))
        still(u)
        val until = clock() + showing
        val shown = VaultShown(item, p.id, kind, secret(item, p, key), until)
        _view.update { it.copy(shown = shown) }
        hide?.cancel()
        hide = scope.launch {
            delay(showing)
            _view.update { if (it.shown === shown) it.copy(shown = null) else it }
        }
        // Locked between the two: then it was not cleared by that.
        if (unlocked !== u) hideShown()
        used(item, u)
        true
    } ?: false

    /**
     * One secret for the clipboard, after the person's yes: it stands in no view. Of a one-time code it is the code of the moment.
     * Null: nothing is to be copied. Only with the vault open, as the person has to see which item it is.
     */
    suspend fun copied(item: String, ver: String, kind: SecretKind): String? = doing {
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val p = part(item, ver, kind)
        val s = secret(item, p, partKey(item, p, Confirm.Vault(VaultStep.Copy, titleOf(ver, u).title)))
        still(u)
        val text = if (kind == SecretKind.Code) (Totp.of(s.secret, s.digits, s.period) ?: throw NoticeException(Say.VaultBroken)).code(clock()) else s.secret
        used(item, u)
        text
    }

    /**
     * What goes into a form at this place, after the person's yes: it stands in no view. Null: it is not for this place, was changed
     * meanwhile, or the person said no. Without "password" only the account is asked for, and opening the vault was the question.
     */
    suspend fun fill(item: String, ver: String, place: FillPlace, password: Boolean): Filled? = doing {
        val u = ensureOpen()
        val e = book.counting(item).singleOrNull()?.takeIf { it.ver == ver && item != note.trial } ?: throw NoticeException(Say.VaultChanged)
        val text = titleOf(e.ver, u)
        if (!text.isFor(place)) throw NoticeException(Say.VaultChanged)
        if (!password) return@doing Filled(text.account, null)
        val p = part(item, ver, SecretKind.Password)
        val key = partKey(item, p, Confirm.Vault(VaultStep.Fill, text.title, where = place.name))
        still(u)
        Filled(text.account, secret(item, p, key).secret).also { used(item, u) }
    }

    /**
     * Keeps what the person typed into a form of a page or an app: as a new item for that place, or as the new password of the item "over" (its id
     * and version), which has to be for that place. The one before it stays beside it. Null: nothing was written.
     */
    suspend fun keep(typed: Typed, account: String, title: String, over: Pair<String, String>? = null): KeptAs? = doing {
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val password = mapOf(SecretKind.Password to VaultSecret(typed.password))
        val place = typed.place
        if (over == null) {
            val sites = if (place is FillPlace.Site) listOf("https://${place.host}") else emptyList()
            write(VaultDraft(null, null, title.ifBlank { place.name }, account, sites, emptyList(), password, if (place is FillPlace.App) listOf(place.ids.last()) else emptyList()))
            KeptAs.New
        } else {
            val text = fitting(place, over.first, over.second, u).second
            if (write(VaultDraft(over.first, over.second, text.title, account.ifBlank { text.account }, text.sites, text.tags, password), unlessSame = true)) KeptAs.Changed else KeptAs.Same
        }
    }

    /** What was used last, out of its closed file. One that does not open is as good as none. */
    private fun usedIn(u: Unlocked): List<String> = u.used ?: if (book.empty) emptyList() else runCatching {
        files.read(USED)?.let { json.decodeFromString(VaultTitle.serializer(), it) }?.let { t -> u.keys[t.key]?.let { reader.used(book.newest.vault, t, it) } }
    }.getOrNull().orEmpty().also { u.used = it }

    /**
     * Notes that the person used this item: which ones they use says something of them. So it is kept closed with the key of the titles, opens
     * only together with them, and stays on this phone. Nothing depends on it: not written, it is only not shown the next time.
     */
    private fun used(item: String, u: Unlocked) {
        val all = (listOf(item) + usedIn(u)).distinct().take(MOST_USED)
        if (all == u.used) return
        u.used = all
        val key = u.keys[book.newest.body.list.id] ?: return
        runCatching { files.write(USED, json.encodeToString(VaultTitle.serializer(), writer.used(book.newest.vault, key, all))) }
    }

    fun hideShown() = _view.update { it.copy(shown = null) }

    private fun part(item: String, ver: String, kind: SecretKind): VaultPart =
        (if (book.counting(item).any { it.ver == ver }) body(ver)?.parts?.find { it.kind == kind.word } else null) ?: throw NoticeException(Say.VaultChanged)

    fun password(rule: PasswordRule): String = makePassword(rule, crypto::random)

    // --- writing -------------------------------------------------------------------------------

    /** What a change does, before it is signed. "text": of the new body; null: it is deleted. */
    private class Entry(val item: String, val over: List<String>, val ver: String?, val text: String?, val same: Boolean = false)

    private fun entry(item: String, over: List<String>, body: VaultItem, same: Boolean = false): Entry = writer.text(body).let { (ver, text) ->
        if (text.length > VaultLimits.TEXT_CHARS) throw NoticeException(Say.VaultTooLong)
        Entry(item, over, ver, text, same)
    }

    private fun mayWrite() {
        val s = stage()
        if (s != VaultView.Stage.Ready && s != VaultView.Stage.Behind) throw NoticeException(Say.VaultChanged)
    }

    /** Signs one change that goes on top of "on", and keeps its bodies. It counts nowhere yet. */
    private suspend fun signed(entries: List<Entry>, what: Confirm, on: VaultBook): Envelope {
        val m = member()
        val last = on.place(m.kid)
        val body = ChangeBody(
            1, on.newest.vault, on.newest.hash, (last?.n ?: 0) + 1, on.seen(m.kid),
            entries.map { VaultChangeItem(it.item, it.over, it.ver, gone = it.ver == null, same = it.same) }, last?.hash,
        )
        val record = signer.vaultRecord("vault.change", Json.encodeToJsonElement(ChangeBody.serializer(), body).jsonObject, clock(), what)
        // Read as any other phone will read it, before it counts.
        for (e in entries) if (e.text != null && reader.item(e.text, e.ver!!, e.item, on.newest).value == null) throw NoticeException(Say.VaultBroken)
        if (on.wrong(record, clock()) != null) throw NoticeException(Say.VaultBroken)
        for (e in entries) if (e.text != null) kept { files.write(BODY + e.ver!!, e.text) }
        return record
    }

    /** Signs one change and keeps it: from then on it counts on this phone, and goes to the hub as soon as there is one. */
    private suspend fun commit(entries: List<Entry>, what: Confirm) {
        val record = signed(entries, what, book)
        // On the disk first: what was not kept must not be what the next change builds on.
        noted(note.copy(waits = note.waits + record))
        if (book.change(record, clock()) != null) throw NoticeException(Say.VaultBroken)
        look()
    }

    /** The parts as they go into a new body: closed for nobody who is out. Opens nothing. */
    private fun carried(item: String, parts: List<VaultPart>) = parts.map { writer.fit(book.newest, item, it) }
    private fun title(item: String, u: Unlocked, text: VaultText) = writer.title(book.newest.vault, item, u.keys.getValue(book.newest.body.list.id), text.json())
    private fun cards(b: VaultItem) = b.card.filter { c -> book.newest.member(c.to)?.role == "service" }

    /** What a service learns of an item that is open to chats, as it is from now on. Null: there is nothing to ask for. */
    private fun card(item: String, to: VaultMember, text: VaultText, parts: List<VaultPart>): VaultCard? {
        val rules = text.chats ?: return null
        val part = parts.find { it.kind == SecretKind.Api.word } ?: return null
        val said = buildJsonObject {
            put("title", text.title)
            if (text.account.isNotEmpty()) put("account", text.account)
            put("part", part.id)
        }
        return writer.card(book.newest.vault, item, member().kid, to, JsonObject(said + rules.json()))
    }

    /** A chat asks by the title: it has to fit into a card, and no other item that is open has the same. */
    private fun askable(item: String, title: String, u: Unlocked) {
        if (!fitsCard(title)) throw NoticeException(Say.VaultTooLong)
        fun plain(t: String) = t.trim().lowercase()
        if (book.items.any { i -> i != item && book.counting(i).any { v -> side(v, u)?.let { it.open && plain(it.text.title) == plain(title) } == true } }) throw NoticeException(Say.VaultSameTitle)
    }

    /** Adds an item, or changes one. True: it is kept on this phone. */
    suspend fun save(draft: VaultDraft): Boolean = doing {
        write(draft)
        true
    } ?: false

    /** False: with "unlessSame", the item has this password and account already, and nothing was written. */
    private suspend fun write(draft: VaultDraft, unlessSame: Boolean = false): Boolean {
        mayWrite()
        val u = ensureOpen()
        val now = clock()
        val was = draft.item?.let { i -> book.counting(i).singleOrNull()?.takeIf { it.ver == draft.ver } ?: throw NoticeException(Say.VaultChanged) }
        val item = draft.item ?: writer.newId()
        val old = was?.let { body(it.ver) ?: throw NoticeException(Say.VaultBroken) }
        val m = member()
        val parts = carried(item, old?.parts.orEmpty().filter { p -> draft.secrets.keys.none { it.word == p.kind } }).toMutableList()
        for ((kind, secret) in draft.secrets) {
            if (secret == null) continue
            val before = old?.parts?.find { it.kind == kind.word }
            // The password it takes the place of is kept beside it: a site may not have taken the new one.
            val earlier = if (kind != SecretKind.Password || before == null) emptyList() else {
                val s = _view.value.shown?.takeIf { it.part == before.id }?.secret ?: secret(item, before, partKey(item, before, Confirm.Vault(VaultStep.Keep, titleOf(was.ver, u).title)))
                if (unlessSame && s.secret == secret.secret && titleOf(was.ver, u).account == draft.account.trim()) return false
                (listOf(OldSecret(s.secret, now)) + s.old).take(VaultSecret.OLD)
            }
            parts += writer.part(book.newest, item, m.kid, kind.word, secret.copy(at = now, old = earlier).json(kind.word))
        }
        still(u)
        val wrote = was?.let { titleOf(it.ver, u) }
        val changed = if (draft.secrets.isNotEmpty() || wrote == null) now else wrote.changed
        // It stays open to chats for whom it was, by the same rules, and only while it has a key for them.
        val services = old?.let(::cards).orEmpty().map { book.newest.member(it.to)!! }
        val chats = wrote?.chats?.takeIf { services.isNotEmpty() && parts.any { it.kind == SecretKind.Api.word } }
        val text = VaultText(draft.title.trim(), draft.account.trim(), draft.sites, draft.apps ?: wrote?.apps.orEmpty(), draft.tags, changed, chats)
        if (chats != null) askable(item, text.title, u)
        val body = VaultItem(1, item, title(item, u, text), SecretKind.entries.mapNotNull { k -> parts.find { it.kind == k.word } }, services.mapNotNull { card(item, it, text, parts) })
        commit(listOf(entry(item, if (draft.item == null) emptyList() else book.open(item).map { it.ver }, body)), Confirm.Vault(VaultStep.Save, text.title))
        return true
    }

    /**
     * Adds many new items, a hundred with each signature, so that the person is asked as seldom as can be. Those that were signed stay, also
     * when a later step does not come about: the number says how many. Personal, all of them.
     */
    suspend fun takeIn(drafts: List<VaultDraft>): TakenIn {
        var taken = 0
        val tooLong = mutableListOf<String>()
        doing {
            mayWrite()
            if (book.items.count { book.counting(it).isNotEmpty() } + drafts.size > MOST_ITEMS) throw NoticeException(Say.VaultNoRoom)
            for (some in drafts.chunked(AT_ONCE)) {
                val u = ensureOpen()
                touched()
                val now = clock()
                val m = member()
                val long = mutableListOf<String>()
                // Hundreds of boxes: not where the screen is drawn.
                val entries = withContext(dispatcher) {
                    some.mapNotNull { d ->
                        val item = writer.newId()
                        val parts = SecretKind.entries.mapNotNull { k -> d.secrets[k]?.let { writer.part(book.newest, item, m.kid, k.word, it.copy(at = now).json(k.word)) } }
                        val text = VaultText(d.title.trim(), d.account.trim(), d.sites, d.apps.orEmpty(), d.tags, now)
                        try {
                            entry(item, emptyList(), VaultItem(1, item, title(item, u, text), parts, emptyList()))
                        } catch (e: NoticeException) {
                            if (e.say != Say.VaultTooLong) throw e
                            long += text.title
                            null
                        }
                    }
                }
                still(u)
                if (entries.isNotEmpty()) commit(entries, Confirm.Vault(VaultStep.TakeIn, count = entries.size))
                taken += entries.size
                tooLong += long
            }
            true
        }
        return TakenIn(taken, tooLong)
    }

    /** Forgets the earlier ones of a password. */
    suspend fun forgetOld(item: String, ver: String): Boolean = doing {
        mayWrite()
        val u = ensureOpen()
        val p = part(item, ver, SecretKind.Password)
        val text = titleOf(ver, u)
        val s = secret(item, p, partKey(item, p, Confirm.Vault(VaultStep.Show, text.title)))
        still(u)
        val old = body(ver)!!
        val parts = old.parts.map { if (it.id == p.id) writer.part(book.newest, item, member().kid, p.kind, s.copy(old = emptyList()).json(p.kind)) else writer.fit(book.newest, item, it) }
        commit(listOf(entry(item, book.open(item).map { it.ver }, VaultItem(1, item, title(item, u, text), parts, cards(old)))), Confirm.Vault(VaultStep.Save, text.title))
        true
    } ?: false

    /** Deletes what this phone has seen of an item. What another one wrote without knowing of it stays. */
    suspend fun delete(item: String, vers: List<String>): Boolean = doing {
        mayWrite()
        val u = ensureOpen()
        if (book.counting(item).map { it.ver }.toSet() != vers.toSet()) throw NoticeException(Say.VaultChanged)
        commit(listOf(Entry(item, book.open(item).map { it.ver }, null, null)), Confirm.Vault(VaultStep.Delete, titleOf(vers.first(), u).title))
        true
    } ?: false

    /**
     * Of an item that two phones changed at once: "ver" counts from now on. "both": the others stay, each as an item of its own. If they
     * do not say the same of chats, it is closed to them: one phone may just have closed it, and opening has a page of its own.
     */
    suspend fun choose(item: String, ver: String, both: Boolean): Boolean = doing {
        mayWrite()
        val u = ensureOpen()
        val all = book.counting(item)
        if (all.size < 2 || all.none { it.ver == ver }) throw NoticeException(Say.VaultChanged)
        val others = if (both) all.filter { it.ver != ver } else emptyList()
        val open = openerOf(others.flatMap { body(it.ver)!!.parts }, others.size)
        val entries = others.map { o ->
            // A part is tied to its item: under another one it is closed anew.
            val id = writer.newId()
            val b = body(o.ver)!!
            val parts = b.parts.map { p -> writer.part(book.newest, id, member().kid, p.kind, secret(item, p, open(item, p) ?: throw NoticeException(Say.VaultBroken)).json(p.kind)) }
            // Another item, which nobody opened to chats.
            entry(id, emptyList(), VaultItem(1, id, title(id, u, titleOf(o.ver, u).copy(chats = null)), parts, emptyList()))
        }
        val b = body(ver)!!
        val same = all.map { titleOf(it.ver, u).chats }.distinct().size == 1
        val text = titleOf(ver, u).let { if (same) it else it.copy(chats = null) }
        val chosen = entry(item, book.open(item).map { it.ver }, VaultItem(1, item, title(item, u, text), carried(item, b.parts), if (same) cards(b) else emptyList()))
        still(u)
        commit(listOf(chosen) + entries, Confirm.Vault(VaultStep.Choose, titleOf(ver, u).title))
        true
    } ?: false

    /**
     * Opens the keys of these parts, all with one question, by the sweep keys ("known": opened just now). One that was closed for none of those this phone has (it
     * wrote it before somebody else recovered the vault) it opens with its own key, and asks for each. Null: it was not closed for this phone.
     */
    private suspend fun openerOf(parts: List<VaultPart>, count: Int, known: List<VaultKey>? = null): suspend (String, VaultPart) -> ByteArray? {
        val what = Confirm.Vault(VaultStep.OpenAll, count = count)
        val sweeps = known ?: if (sweepsHere().let { ids -> parts.any { p -> p.wraps.any { it.to in ids } } }) ring(true, what) else emptyList()
        return { item, p ->
            swept(item, p, sweeps) ?: if (reader.boxOf(p, member().kid) == null) null else try {
                partKey(item, p, what)
            } catch (e: NoticeException) {
                // Closed for this phone by its name only. A "no" of the person is another thing.
                if (e.say == Say.VaultBroken) null else throw e
            }
        }
    }

    private fun swept(item: String, p: VaultPart, sweeps: List<VaultKey>): ByteArray? =
        sweeps.firstNotNullOfOrNull { k -> reader.partKey(book.newest.vault, item, p, k.id) { peer -> crypto.looseAgree(k.key, peer) } }

    /**
     * Closes the parts of these bodies for everybody who is in, in as few changes as they take. "open": the key of a part, by the kit or a
     * sweep key. One that does not open (another phone sent it while the kit was exchanged) stays as it is, and the screen names it.
     */
    private suspend fun closeAll(open: suspend (String, VaultPart) -> ByteArray?) {
        var left = unclosed()
        val step = VaultStep.CloseAll
        val all = left.size
        while (left.isNotEmpty()) {
            val u = ensureOpen()
            // One change names an item once: the second of two that count is in the next.
            val now = left.distinctBy { it.item }.take(AT_ONCE)
            val entries = now.mapNotNull { v ->
                val b = body(v.ver)!!
                val opens = b.parts.filterNot(::whole).mapNotNull { p -> open(v.item, p)?.let { p.id to it } }.toMap()
                if (opens.isEmpty()) return@mapNotNull null
                val parts = b.parts.map { p -> writer.fit(book.newest, v.item, p, opens[p.id]) }
                val key = book.newest.body.list.id
                entry(v.item, listOf(v.ver), b.copy(list = if (b.list.key == key) b.list else title(v.item, u, titleOf(v.ver, u)), parts = parts, card = cards(b)), same = true)
            }
            if (entries.isNotEmpty()) commit(entries, Confirm.Vault(step, count = all))
            left = left - now.toSet()
        }
    }

    /** Goes on with what was broken off: closes for everybody who is in what some of them cannot open yet. */
    suspend fun closeRest(): Boolean = doing {
        closeLeft()
        true
    } ?: false

    private suspend fun closeLeft(sweeps: List<VaultKey>? = null) {
        ensureOpen()
        val left = unclosed()
        if (left.isNotEmpty()) closeAll(openerOf(left.flatMap { v -> body(v.ver)!!.parts.filterNot(::whole) }, left.size, sweeps))
    }

    /**
     * Something that is only in this phone's lists, to be made anew for those it is brought to. "all": it, and what it took the place of there.
     * "named": what it takes the place of where it comes. "was": what it is a new form of, named too: another phone that has the same list
     * from before sees by it that this was brought.
     */
    private class Left(val i: VaultChangeItem, val all: Set<VaultChangeItem>, val named: List<String>, val from: VaultBook, val was: List<String> = emptyList(), val opens: Boolean = true) {
        val over: List<String> get() = (named + was).distinct().take(VaultLimits.OVER)

        /** Deleted before anybody else ever had it. */
        val nothing: Boolean get() = i.ver == null && named.isEmpty()
    }

    /** What the later ones took the place of goes with them. Two that both count stay two: the person has not chosen. */
    private fun lastOf(items: List<VaultChangeItem>, from: VaultBook): List<Left> {
        val brought = items.mapNotNull { i -> i.ver?.let { (i.item to it) to i } }.toMap()
        val over = items.flatMap { i -> i.over.map { i.item to it } }.toSet()
        return items.filter { it.ver == null || (it.item to it.ver) !in over }.map { i ->
            val all = linkedSetOf<VaultChangeItem>()
            val next = ArrayDeque(listOf(i))
            while (next.isNotEmpty()) next.removeFirst().let { x -> if (all.add(x)) next += x.over.mapNotNull { brought[i.item to it] } }
            Left(i, all, all.flatMap { it.over }.filter { (i.item to it) !in brought }.distinct(), from)
        }
    }

    /**
     * Whose changes count when it is asked whether something of the list "from" is still there: those who are in since the two were joined.
     * Whoever went out with that may have written what it liked in the other list, together with a hub that kept it apart.
     */
    private fun trusted(from: VaultBook): Set<String> =
        book.rosters.drop(book.rosters.indexOfLast { it.body.also != null && from.rosters.none { r -> r.hash == it.hash } }.coerceAtLeast(0)).flatMap { it.body.members }.map { it.kid }.toSet()

    /**
     * What counts in the list "from" and is known in "into", but was changed or deleted there by phones only that are not in "trusted": with
     * it, what "into" knows of it. It is shown beside what those wrote, and the person chooses.
     */
    private fun undone(from: VaultBook, into: VaultBook, trusted: Set<String>): List<Pair<VaultVersion, String>> {
        val new = into.changes.zip(into.changeRecords).filter { !from.has(it.second) }.flatMap { (c, _) -> c.body.items.map { c.by to it } }
        if (new.all { it.first in trusted }) return emptyList()
        val after = new.flatMap { x -> x.second.over.map { it to x } }.groupBy({ it.first }, { it.second })
        fun holds(item: String, ver: String): Boolean =
            after[ver].orEmpty().filter { it.second.item == item }.let { next -> next.isEmpty() || next.any { (by, i) -> by in trusted && (i.ver == null || holds(item, i.ver)) } }
        return from.items.flatMap { item ->
            from.counting(item).mapNotNull { v ->
                // Closed for others only here: what it says is what it came from.
                var known = v
                while (!into.knows(item, known.ver) && known.same) known = known.over.firstNotNullOfOrNull { from.version(item, it) } ?: break
                (v to known.ver).takeIf { into.knows(item, known.ver) && !holds(item, known.ver) }
            }
        }
    }

    /** Bodies of lists from before that this phone tried to open, and could not. */
    private val sealed = mutableSetOf<String>()

    private fun opens(item: String, ver: String, from: VaultBook) = ver !in sealed && body(ver, from)?.takeIf { it.item == item }?.parts?.all(::opensHere) == true

    /** What was changed in a list from before two were joined, by whomever, and is not in the vault yet; and what is to come back there. */
    private fun leftIn(n: Int): List<Left> {
        val from = asides[n]
        val trusted = trusted(from)
        val here = book.changes.filter { it.by in trusted }.flatMap { it.body.items }
        val back = undone(from, book, trusted).map { (v, known) -> VaultChangeItem(v.item, v.over, v.ver).let { Left(it, setOf(it), listOf(known), from, listOf(v.ver), opens(v.item, v.ver, from)) } }
        return lastOf(from.changes.zip(from.changeRecords).filter { !book.has(it.second) }.flatMap { it.first.body.items }, from).filter { x ->
            // Brought already, by this phone or another one. Deleted before it was ever in the vault, or closed for others only: it says nothing new.
            if (x.i.ver == null) x.named.isNotEmpty() && here.none { it.gone && it.over.containsAll(x.i.over) }
            else here.none { it.item == x.i.item && x.i.ver in it.over } && !(x.named.isNotEmpty() && x.all.all { it.same } && x.named.all { book.knows(x.i.item, it) })
        }.map { x ->
            // Of what it came after, another phone may have brought an earlier form.
            val vers = x.all.mapNotNull { it.ver }
            val earlier = here.filter { h -> h.item == x.i.item && h.ver != null && h.over.any { it in vers } }.mapNotNull { it.ver }
            Left(x.i, x.all, x.named + earlier, from, if (x.i.ver == null) x.i.over else listOf(x.i.ver), x.i.ver == null || opens(x.i.item, x.i.ver, from))
        } + back
    }

    /** Closes what waits anew, for those who are in now, and brings over what is only in a list from before two were joined: asks once more. */
    suspend fun again(): Boolean = doing {
        anew()
        true
    } ?: false

    /** The changes of this phone that were closed for others than are in now, or come after such a one: they go together. */
    private fun outdated(): Set<String?> = if (stale) note.waits.map { hashOf(it) }.toSet() else emptySet()

    /** What "anew" looks at: the last form of each item that waits, and what is only in a list from before. */
    private fun toClose(waiting: Set<String?>, apart: List<Left>): List<Left> =
        // Two lists from before may have the same.
        lastOf(book.changes.filter { it.hash in waiting }.flatMap { it.body.items }, book) + apart.filter { it.opens }.distinctBy { it.i.ver?.let { v -> it.i.item to v } ?: it }

    private suspend fun anew(sweeps: List<VaultKey>? = null) {
        val waiting = outdated()
        val left = toClose(waiting, asides.indices.flatMap { leftIn(it) })
        if (left.isEmpty()) return
        val u = ensureOpen()
        // The vault without them; they never left this phone.
        val before = read(book.rosterRecords, book.changeRecords.filter { hashOf(it) !in waiting }).also { it.broken = it.broken || book.broken }
        // A key for all openings from before somebody was taken out: whoever that was has it.
        fun old(p: VaultPart) = p.wraps.any { it.to in book.newest.sweeps && it.to != book.newest.body.sweep.id }
        val open = openerOf(left.flatMap { x -> x.i.ver?.let { body(it, x.from)!!.parts }.orEmpty() }.filter { !whole(it) || old(it) }, left.size, sweeps)
        val entries = left.mapNotNull { x ->
            val i = x.i
            if (i.ver == null) return@mapNotNull if (x.nothing) null else Entry(i.item, x.over, null, null)
            try {
                val b = body(i.ver, x.from)!!
                val fit = b.parts.map { p -> writer.fit(book.newest, i.item, p, if (whole(p) && !old(p)) null else open(i.item, p) ?: if (x.from === book) null else throw NoticeException(Say.VaultBroken)) }
                // Only when nothing in between was more than that does it say the same as before.
                entry(i.item, x.over, b.copy(list = title(i.item, u, titleOf(i.ver, u, x.from)), parts = fit, card = cards(b)), same = x.named.isNotEmpty() && x.all.all { it.same })
            } catch (e: NoticeException) {
                // One that does not open does not keep the others back: it is counted, and the person is told.
                if (e.say != Say.VaultBroken || x.from === book) throw e
                sealed += i.ver
                null
            }
        }
        still(u)
        // All of them or none: broken off between two, those that wait stay as they were.
        val records = mutableListOf<Envelope>()
        var rest = entries
        while (rest.isNotEmpty()) {
            // One change names an item once.
            val some = rest.distinctBy { it.item }.take(AT_ONCE)
            val record = signed(some, Confirm.Vault(VaultStep.Again, count = entries.size), before)
            if (before.change(record, clock()) != null) throw NoticeException(Say.VaultBroken)
            records += record
            rest = rest - some.toSet()
        }
        noted(note.copy(waits = note.waits.filter { hashOf(it) !in waiting } + records))
        book = before
        stale = false
        tidy()
        look()
    }

    /** A list from before of which everything is in the vault goes. */
    private fun tidy() {
        val stay = asides.indices.filter { leftIn(it).isNotEmpty() }
        if (stay.size < asides.size) keepAsides(stay)
    }

    private fun keepAsides(stay: List<Int>) {
        val gone = note.aside.filterIndexed { n, _ -> n !in stay }
        noted(note.copy(aside = note.aside.filterIndexed { n, _ -> n in stay }))
        asides = asides.filterIndexed { n, _ -> n in stay }
        for (a in gone) kept {
            files.delete(rosterFile(a.turn))
            files.delete(changeFile(a.turn))
        }
    }

    /** The person gives up what this phone cannot open of the lists from before. What it can open has to be brought first. */
    suspend fun forgetStuck(): Boolean = doing {
        if (asides.indices.any { n -> leftIn(n).any { it.opens } }) throw NoticeException(Say.VaultChanged)
        keepAsides(emptyList())
        true
    } ?: false

    // --- chats ---------------------------------------------------------------------------------

    private fun service(): VaultMember? = if (book.empty || own() == null) null else book.newest.body.members.find { it.role == "service" }

    /** From now on chats may ask for requests with this item by these rules; "rules" null: not any more. Its secret is not opened for that. */
    suspend fun openToChats(item: String, ver: String, rules: ChatRules?): Boolean = doing {
        mayWrite()
        val u = ensureOpen()
        if (book.counting(item).singleOrNull()?.ver != ver) throw NoticeException(Say.VaultChanged)
        val b = body(ver) ?: throw NoticeException(Say.VaultBroken)
        val text = titleOf(ver, u).copy(chats = rules)
        val to = service()
        if (rules != null) {
            if (to == null || rules.wrong != null || item == note.trial || b.parts.none { it.kind == SecretKind.Api.word }) throw NoticeException(Say.VaultRules)
            askable(item, text.title, u)
        }
        val parts = carried(item, b.parts)
        val body = VaultItem(1, item, title(item, u, text), parts, listOfNotNull(to?.let { card(item, it, text, parts) }))
        commit(listOf(entry(item, book.open(item).map { it.ver }, body)), Confirm.Vault(if (rules == null) VaultStep.CloseToChats else VaultStep.OpenToChats, text.title, where = rules?.hosts?.joinToString(", ")))
        true
    } ?: false

    /** The next roster with other services in it. No key is new: a service has none of those. */
    private suspend fun publishService(members: List<VaultMember>, gone: List<VaultGone>, step: VaultStep, h: Hub?) {
        val b = book.newest.body
        val body = next(members, gone, b.list.copy(grants = emptyList()), b.sweep.copy(grants = emptyList()))
        publish(signer.vaultRecord("vault.roster", json(body), clock(), Confirm.Vault(step)), h)
        look()
    }

    /**
     * Lets the service in whose code the person read on their Mac. The code is made of all it says of itself, so the hub can put nobody in
     * its place. What it gets is told by the person, for each item: nothing yet.
     */
    suspend fun letServiceIn(code: String): Boolean = doing {
        mayWrite()
        val typed = parseDeviceCode(code) ?: throw NoticeException(Say.VaultNoJoin)
        val h = current() ?: throw NoticeException(Say.HubOld)
        if (service() != null) throw NoticeException(Say.VaultChanged)
        val join = h.vaultJoins().firstOrNull { reader.code(it) == typed }?.let { reader.join(it, clock()).value }?.takeIf { it.role == "service" } ?: throw NoticeException(Say.VaultNoJoin)
        val m = VaultMember(deviceId(join.jwk), "service", join.jwk, join.open)
        if (book.newest.body.gone.any { it.kid == m.kid }) throw NoticeException(Say.VaultServiceOut)
        publishService(book.newest.body.members + m, emptyList(), VaultStep.LetIn, h)
        true
    } ?: false

    /** From then on it learns nothing of the vault, and nothing it asks counts. */
    suspend fun takeServiceOut(): Boolean = doing {
        val h = current()
        val m = service() ?: throw NoticeException(Say.VaultChanged)
        publishService(book.newest.body.members - m, listOf(VaultGone(m.kid, 0)), VaultStep.ServiceOut, h)
        true
    } ?: false

    /** Something the hub brought for this phone: it counts only when the service of the newest roster signed it for the vault. */
    fun heard(command: Envelope) {
        incoming.trySend(command)
    }

    private fun taken(e: Envelope): Boolean {
        val from = service() ?: return false
        // It may have been let in by another phone just now: the service asks again after some minutes.
        val now = clock()
        if (from.kid != e.kid) {
            // Any device of the hub can send one: it makes this phone look once a minute, not each time.
            if (now - strange >= STRANGE_MS) { strange = now; look() }
            return false
        }
        val body = sealer.verify(e, { from.jwk }, sealer.kid, listOf("command"), now).payload?.get("body") as? JsonObject ?: return false
        val box = runCatching { json.decodeFromJsonElement<Box>(body.getValue("box")) }.getOrNull() ?: return false
        val c = sealer.unbox("command", e.kid, box) as? JsonObject ?: return false
        val args = c["args"] as? JsonObject
        if (args == null || c.keys != setOf("vault", "action", "args") || c.text("vault") != book.newest.vault) return false
        when (c.text("action")) {
            "vault.request" -> {
                val ask = args.text("ask") ?: return false
                BrowserAsk.form(ask, book.newest.vault, e.kid, now)?.let { return comes(it) }
                val q = VaultQuestion.of(ask, book.newest.vault, e.kid, now) ?: return false
                if (q.req in settled || asks.size >= MOST_ASKS || asks.any { it.req == q.req }) return false
                asks = (asks + q).sortedBy { it.at }
            }
            // A question of another use: a form in the person's browser. One reader does not know the other's.
            "vault.offer" -> {
                val sealed = runCatching { json.decodeFromJsonElement<Box>(args.getValue("box")) }.getOrNull() ?: return false
                if (args.keys != setOf("offer", "box")) return false
                return comes(BrowserAsk.offer(args.text("offer") ?: return false, sealed, book.newest.vault, e.kid, now))
            }
            "vault.settled" -> {
                val req = args.text("req")?.takeIf(::isHash) ?: return false
                // The person may be looking at it, and at the browser, which says why.
                browser.find { it.req == req }?.let(::ended)
                over(req)
                if (args.text("state") == "held") hold(req, args.text("item")?.takeIf(::isHex), now)
            }
            // Of a newer service, or not for a phone.
            else -> return false
        }
        return true
    }

    /** Noted on the disk first: the service says it every few minutes for hours, and the app may be closed in between. */
    private fun hold(req: String, item: String?, now: Long) {
        if (note.held.any { it.req == req }) return
        val still = note.held.filter { !it.seen || now - it.at < HELD_MS }
        // Those that were read go first.
        val stay = still.sortedWith(compareBy({ it.seen }, { -it.at })).take(MOST_HELD - 1).toSet()
        try {
            noted(note.copy(held = still.filter { it in stay } + HeldNote(req, item, now)))
        } catch (e: NoticeException) {
            // No room on the phone: told when the service says it again.
            mended()
        }
    }

    /** What goes along when this phone comes into the same vault anew. */
    private fun heldOf(vault: String) = if (!book.empty && book.newest.vault == vault) note.held else emptyList()

    private fun heldNow(entries: List<VaultEntry>): List<HeldBack> = note.held.groupBy { it.item }.mapNotNull { (item, all) ->
        val new = all.filter { !it.seen }.ifEmpty { return@mapNotNull null }
        val last = new.maxOf { it.at }
        HeldBack(item, entries.find { it.item == item }?.sides?.first()?.text?.title, all.count { last - it.at < HELD_MS }, last, new.map { it.req }.toSet())
    }.sortedByDescending { it.at }

    /** The person has read of these; one that came meanwhile stays. */
    suspend fun heldSeen(reqs: Set<String>): Boolean = doing {
        noted(note.copy(held = note.held.map { if (it.req in reqs) it.copy(seen = true) else it }))
        true
    } ?: false

    private fun comes(q: BrowserAsk?): Boolean {
        if (q == null || q.req in settled || browser.size >= MOST_BROWSER || browser.any { it.req == q.req }) return false
        browser = (browser + q).sortedBy { it.at }
        // What came of the one before is not to stand over this one.
        _view.update { it.copy(said = null) }
        return true
    }

    private fun ended(q: BrowserAsk) = _view.update { it.copy(said = VaultSaid(VaultSaid.What.Ended, q.host)) }

    /** It waits no more, and does not come back. */
    private fun over(req: String) {
        asks = asks.filter { it.req != req }
        browser = browser.filter { it.req != req }
        if (offered?.first == req) offered = null
        settled = (settled - req + req).takeLast(100)
    }

    /** The item is not any more what was asked for: it was changed, closed to chats, deleted, or is in conflict. Not when this phone has not read of it yet. */
    private fun replaced(q: VaultQuestion) = book.knows(q.item, q.ver) && book.counting(q.item).singleOrNull()?.ver != q.ver

    /**
     * Takes away what ran out, was asked by a service that is not in any more, or for an item as it is no more: the service ends those by
     * itself and tells nobody. Looks again when the next one runs out.
     */
    private fun overdue() {
        val now = clock()
        val from = service()?.kid
        for (q in asks) if (q.until <= now || q.from != from || replaced(q)) over(q.req)
        for (q in browser) if (q.until <= now || q.from != from) {
            if (q.from == from) ended(q)
            over(q.req)
        }
        expiry?.cancel()
        expiry = (asks.map { it.until } + browser.map { it.until }).minOrNull()?.let { until ->
            scope.launch {
                delay((until - now).coerceAtLeast(1))
                turn.withLock { show() }
            }
        }
    }

    /** A question held against this phone's own copy of the item, with the same rules as the service. */
    private fun asked(q: VaultQuestion, u: Unlocked?): VaultAsk {
        val all = book.counting(q.item)
        val b = all.singleOrNull()?.takeIf { it.ver == q.ver }?.let { body(it.ver) }
        val text = if (b == null || u == null) null else runCatching { titleOf(q.ver, u) }.getOrNull()
        fun says(state: AskState, single: Boolean = false) = VaultAsk(q, state, text?.title, text?.account, single)
        if (all.isEmpty()) return says(AskState.Closed)
        if (b == null) return says(AskState.Changed)
        if (b.card.none { it.to == q.from } || b.parts.none { it.id == q.part && it.kind == SecretKind.Api.word }) return says(AskState.Closed)
        if (u == null) return says(AskState.Locked)
        val rules = text?.chats ?: return says(AskState.Closed)
        val single = rules.oneByOne(q.target)
        return says(if (!rules.allows(q.target) || single && q.scope.count > 1) AskState.Outside else AskState.Fits, single)
    }

    /** Tells the service, with the everyday key, and waits for what it says. */
    private suspend fun tell(to: VaultMember, action: String, args: JsonObject = JsonObject(emptyMap())) {
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val jti = h.vaultCommand(to, book.newest.vault, action, args)
        var wait = 200L
        val said = withTimeoutOrNull(patience) {
            while (true) {
                delay(wait)
                wait = (wait * 3 / 2).coerceAtMost(2_000)
                val r = try {
                    h.result(jti)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    null
                } ?: continue
                val record = runCatching { json.decodeFromJsonElement<Envelope>(r.getValue("record")) }.getOrNull()
                sealer.openResult(record, to.jwk, jti, clock())?.let { return@withTimeoutOrNull it }
            }
            @Suppress("UNREACHABLE_CODE")
            null
        } ?: throw NoticeException(Say.VaultServiceSilent)
        if (!said.ok) throw NoticeException(if (codeOf(said) == "gone") Say.VaultAskGone else Say.VaultAskRefused)
    }

    private fun question(req: String): Pair<VaultQuestion, VaultMember> {
        val q = asks.find { it.req == req && it.until > clock() } ?: throw NoticeException(Say.VaultAskGone)
        return q to (service()?.takeIf { it.kid == q.from } ?: throw NoticeException(Say.VaultAskGone))
    }

    /** Tells the service what the person said to a request. Answered elsewhere, or run out: it goes from the screen too. */
    private suspend fun answer(req: String, host: String, to: VaultMember, action: String, args: JsonObject, what: VaultSaid.What) {
        try {
            tell(to, action, args)
        } catch (e: NoticeException) {
            if (e.say == Say.VaultAskGone) over(req)
            throw e
        }
        over(req)
        _view.update { it.copy(said = VaultSaid(what, host)) }
    }

    /**
     * Lets the secret go for this one request: "count" times at most, and never more than was asked for. One confirmation opens the secret's
     * key, closes it for the request and signs that. Only with the vault open: the person has seen which account it is.
     */
    suspend fun approve(req: String, count: Long): Boolean = doing {
        mayWrite()
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val (q, to) = question(req)
        val a = asked(q, u)
        if (a.state != AskState.Fits || count !in 1..q.scope.count) throw NoticeException(Say.VaultAskGone)
        val vault = book.newest.vault
        val part = body(q.ver)!!.parts.first { it.id == q.part }
        val signed = letGo(u, to, q.item, part, "vault.release", Confirm.Vault(VaultStep.Approve, a.title, count.toInt(), where = "${q.target.method} ${q.target.host}")) { from, key ->
            buildJsonObject {
                put("vault", vault)
                put("req", q.req)
                put("item", q.item)
                put("ver", q.ver)
                put("part", q.part)
                putJsonObject("scope") {
                    put("count", count)
                    put("seconds", q.scope.seconds)
                }
                put("box", json.encodeToJsonElement(Box.serializer(), writer.release(vault, q, from, key)))
            }
        }
        answer(q.req, q.target.host, to, "vault.answer", signed, VaultSaid.What.Approved)
        true
    } ?: false

    /** One confirmation opens the key of this one secret, and signs what "body" makes of it: for the service, as its answer. "from": this phone's id. */
    private suspend fun letGo(u: Unlocked, to: VaultMember, item: String, part: VaultPart, typ: String, what: Confirm, body: (from: String, key: ByteArray) -> JsonObject): JsonObject {
        val m = member()
        val vault = book.newest.vault
        val box = reader.boxOf(part, m.kid) ?: throw NoticeException(Say.VaultBroken)
        var payload = ""
        val sig = keys.release(x963Of(box.epk), what) { shared ->
            val key = reader.partKey(vault, item, part, m.kid) { shared } ?: throw NoticeException(Say.VaultBroken)
            val made = try {
                body(m.kid, key)
            } finally {
                key.fill(0)
            }
            payload = envelopePayload(crypto, typ, to.kid, made, clock(), 60_000)
            (Protocol.CONTEXT + payload).encodeToByteArray()
        }
        // Locked while the person was asked: what was signed goes nowhere.
        still(u)
        val release = m.release!!
        val signed = Envelope(kid = deviceId(release), payload = payload, sig = signatureText(sig))
        if (sealer.verify(signed, { release }, to.kid, listOf(typ), clock()).payload == null) throw NoticeException(Say.VaultBroken)
        return buildJsonObject { put("envelope", json.encodeToJsonElement(Envelope.serializer(), signed)) }
    }

    /** No finger for a no, and none to unlock the vault first. */
    suspend fun deny(req: String): Boolean = doing {
        val (host, to) = if (browser.any { it.req == req }) wanted<BrowserAsk>(req).let { (q, to) -> q.host to to } else question(req).let { (q, to) -> q.target.host to to }
        answer(req, host, to, "vault.deny", buildJsonObject { put("req", req) }, VaultSaid.What.Denied)
        true
    } ?: false

    // --- the person's browser ----------------------------------------------------------------------

    private inline fun <reified T : BrowserAsk> wanted(req: String): Pair<T, VaultMember> {
        val q = browser.find { it.req == req && it.until > clock() } as? T ?: throw NoticeException(Say.VaultAskGone)
        return q to (service()?.takeIf { it.kid == q.from } ?: throw NoticeException(Say.VaultAskGone))
    }

    /** The one body that counts of an item that is for this place (isFor); anything else is not filled in, nor written over from there. */
    private fun fitting(place: FillPlace, item: String, ver: String, u: Unlocked): Pair<VaultItem, VaultText> {
        val e = book.counting(item).singleOrNull()?.takeIf { it.ver == ver && item != note.trial } ?: throw NoticeException(Say.VaultChanged)
        val text = titleOf(e.ver, u)
        if (!text.isFor(place)) throw NoticeException(Say.VaultChanged)
        return (body(e.ver) ?: throw NoticeException(Say.VaultBroken)) to text
    }

    /**
     * Sends the account and password of an item into the one form that asked. Only of an item for its address, and only with the vault
     * open: the person has seen what goes. "code": the one-time code of the moment too, which takes a confirmation of its own; what makes the
     * codes stays here.
     */
    suspend fun fillForm(req: String, item: String, ver: String, code: Boolean): Boolean = doing {
        mayWrite()
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val (q, to) = wanted<BrowserAsk.Form>(req)
        val (b, text) = fitting(q.place, item, ver, u)
        fun part(kind: SecretKind) = b.parts.find { it.kind == kind.word } ?: throw NoticeException(Say.VaultChanged)
        val password = part(SecretKind.Password)
        val maker = if (!code) null else part(SecretKind.Code).let { p -> secret(item, p, partKey(item, p, Confirm.Vault(VaultStep.FillCode, text.title, where = q.host, code = q.code))) }?.let { Totp.of(it.secret, it.digits, it.period) ?: throw NoticeException(Say.VaultBroken) }
        still(u)
        val signed = letGo(u, to, item, password, "vault.fill", Confirm.Vault(VaultStep.FillBrowser, text.title, where = q.host, code = q.code)) { from, key ->
            // The person took longer than it waits: then nothing goes.
            if (q.until <= clock()) throw NoticeException(Say.VaultAskGone)
            val login = Login(text.account, secret(item, password, key).secret, maker?.code(clock()))
            if (!login.fits) throw NoticeException(Say.VaultNotForForm)
            buildJsonObject {
                put("vault", book.newest.vault)
                put("req", q.req)
                put("box", json.encodeToJsonElement(Box.serializer(), writer.fill(book.newest.vault, q, from, login)))
            }
        }
        answer(req, q.host, to, "vault.answer", signed, VaultSaid.What.Filled)
        used(item, u)
        true
    } ?: false

    /** Opens a new password that the browser offers, and shows for which account it is. */
    suspend fun openOffer(req: String): Boolean = doing {
        mayWrite()
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val (q, _) = wanted<BrowserAsk.Offer>(req)
        val m = member()
        val shared = keys.agree(x963Of(q.box.epk), Confirm.Vault(VaultStep.OpenOffer, where = q.host, code = q.code))
        val login = reader.offer(book.newest.vault, q, m.kid) { shared } ?: throw NoticeException(Say.VaultBroken)
        still(u)
        offered = req to login
        _view.update { it.copy(offered = OpenOffer(req, login.account)) }
        // Locked between the two: then it was not cleared by that.
        if (unlocked !== u) {
            offered = null
            _view.update { it.copy(offered = null) }
        }
        true
    } ?: false

    /**
     * Keeps the offer that was opened: as a new item with this title, or as the new password of the item "over" (its id and version), which
     * has to be for this address. The one before it stays beside it. Then the service hears that it is done.
     */
    suspend fun keepOffer(req: String, title: String, over: Pair<String, String>? = null): Boolean = doing {
        val u = unlocked ?: throw NoticeException(Say.VaultLocked)
        val (q, to) = wanted<BrowserAsk.Offer>(req)
        val login = offered?.takeIf { it.first == req }?.second ?: throw NoticeException(Say.VaultAskGone)
        val password = mapOf(SecretKind.Password to VaultSecret(login.secret))
        write(
            if (over == null) VaultDraft(null, null, title.ifBlank { q.host }, login.account, listOf("https://${q.host}"), emptyList(), password)
            // The password belongs to the account that was typed with it.
            else fitting(q.place, over.first, over.second, u).second.let { VaultDraft(over.first, over.second, it.title, login.account.ifEmpty { it.account }, it.sites, it.tags, password) },
        )
        // From here on it is kept, whatever the service says: it is not asked for once more.
        over(req)
        _view.update { it.copy(said = VaultSaid(VaultSaid.What.Kept, q.host)) }
        show()
        try {
            tell(to, "vault.saved", buildJsonObject { put("req", req) })
        } catch (e: NoticeException) {
            if (e.say != Say.VaultAskGone) _view.update { it.copy(problem = e.say) }
        }
        true
    } ?: false

    /** Ends all that chats asked for or were allowed, and takes nothing new. Asks for no finger. */
    suspend fun lockService(): Boolean = doing {
        tell(service() ?: throw NoticeException(Say.VaultChanged), "vault.lock")
        _view.update { it.copy(said = VaultSaid(VaultSaid.What.Locked)) }
        true
    } ?: false

    suspend fun unlockService(): Boolean = doing {
        val to = service() ?: throw NoticeException(Say.VaultChanged)
        val env = signer.vaultEnvelope("vault.unlock", to.kid, buildJsonObject { put("vault", book.newest.vault) }, clock(), Confirm.Vault(VaultStep.ServiceOn))
        tell(to, "vault.unlock", buildJsonObject { put("envelope", json.encodeToJsonElement(Envelope.serializer(), env)) })
        _view.update { it.copy(said = VaultSaid(VaultSaid.What.Unlocked)) }
        true
    } ?: false

    // --- who is in -----------------------------------------------------------------------------

    /** The certificates of this phone's three keys; null: its maker does not vouch for all of them. */
    private fun ownProof(): VaultProof? {
        fun written(chain: List<ByteArray>?) = chain?.map(Base64Url::encode)
        return VaultProof(written(signer.vaultChain) ?: return null, written(keys.chain(ProvenKey.Release)) ?: return null, written(keys.chain(ProvenKey.Open)) ?: return null)
    }

    private fun ownMember(jwk: Jwk): VaultMember {
        val (open, release) = jwkOf(keys.openX963()!!) to jwkOf(keys.releaseX963()!!)
        val proven = ownProof()?.let { proofs.wrong(it, jwk, open, release) == null } == true
        return VaultMember(deviceId(jwk), "phone", jwk, VaultOpenKey("p256", open), day, release, proof = if (proven) "hardware" else "word")
    }

    private suspend fun made(): Jwk {
        val jwk = signer.vaultJwk ?: throw NoticeException(Say.VaultNoSigner)
        if (keys.able() != VaultAble.Ready) throw NoticeException(Say.KeyFailed)
        spare()
        keys.make(deviceId(jwk))
        return jwk
    }

    /**
     * Before the keys are made anew, which ends the ones there are: those may be the only ones that open a vault. That is so after a recovery
     * that the hub took and whose answer got lost: here nothing says that this phone is in. So the hub is asked, and what it shows is checked
     * as always. Its word can only keep the person from a new vault, never take the keys.
     */
    private suspend fun spare() {
        if (keys.openX963() == null) return
        // Keys without a vault are from such a recovery too: when setting one up fails they are forgotten.
        val unsure = note.sent != null || note.asked != null || book.empty
        val there = try {
            hubNow()?.let { h -> h.vaults()?.any { v -> here(VaultBook(reader).also { chain(h, v.vault, it) }) } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
        if (there == true) throw NoticeException(if (note.asked != null) Say.VaultIsIn else Say.VaultThere)
        if (there == null && unsure) throw NoticeException(if (note.asked != null) Say.Unreachable else Say.VaultUnsure)
        if (note.sent != null || note.asked != null) noted(note.copy(sent = null, asked = null))
    }

    private fun json(b: RosterBody): JsonObject = Json.encodeToJsonElement(RosterBody.serializer(), b).jsonObject

    /** What a roster gives out: a new key to all who may have it, else only to who came with it. */
    private fun ringFor(sweep: Boolean, keys: List<VaultKey>, by: String, members: List<VaultMember>) = members.filter { it.role == "phone" || (!sweep && it.role == "kit") }.map { writer.ring(sweep, keys, by, it) }

    /** Makes a vault with this phone and a kit in it, unless that would end the keys to another one: asks once. The kit then waits in "fresh" to be saved. */
    suspend fun setUp(): Boolean = doing {
        if (!book.empty && stage() != VaultView.Stage.Out) throw NoticeException(Say.VaultChanged)
        val jwk = made()
        try {
            val kit = kits.make()
            val list = writer.newListKey()
            val (sweep, sweepJwk) = writer.newSweepKey()
            val by = deviceId(jwk)
            val members = listOf(ownMember(jwk), kit.member())
            val body = RosterBody(1, 1, members, emptyList(), VaultList(list.id, ringFor(false, listOf(list), by, members)), VaultSweep(sweep.id, sweepJwk, ringFor(true, listOf(sweep), by, members)))
            val record = signer.vaultRecord("vault.roster", json(body), clock(), Confirm.Vault(VaultStep.Make))
            val first = VaultBook(reader)
            if (first.take(record, clock()) != null) throw NoticeException(Say.VaultBroken)
            kept {
                files.clear()
                files.write(NOTE, json.encodeToString(VaultNote.serializer(), VaultNote()))
                files.add(ROSTERS, line(record))
            }
            begins(VaultNote(), first)
            hubSays = VaultHub.Unreached
            unlockedWith(listOf(list))
            freshen(page(kit))
        } catch (e: Exception) {
            if (book.empty) keys.forget()
            throw e
        }
        look()
        true
    } ?: false

    /** Closes a kit with new words. */
    private suspend fun page(kit: VaultKit): FreshKit {
        val words = kits.words()
        val seen = book.newest.body.members.filter { it.role == "phone" }.mapNotNull { m -> book.place(m.kid)?.let { VaultSeen(m.kid, it.n, it.hash) } }
        val text = kits.close(kit, words, book.newest.vault, hubUrl(), book.newest, seen, clock())
        return FreshKit(words, text, kit.kid)
    }

    /** Shows it, to be saved. */
    private fun freshen(fresh: FreshKit) {
        touched()
        _view.update { it.copy(fresh = fresh) }
        fade?.cancel()
        fade = scope.launch {
            // By the clock, looked at often: a phone that sleeps does not count what it waits.
            while (clock() - touchedAt < keeping) delay(minOf(keeping, 1000))
            _view.update { if (it.fresh === fresh) it.copy(fresh = null, problem = Say.VaultWordsGone) else it }
        }
    }

    /** The person says that both are saved: from now on the app does not know the kit any more. */
    fun kitSaved() = _view.update { it.copy(fresh = null) }

    /** Before a roster is signed: what the hub has is read, as the next one goes on top of the newest. */
    private suspend fun current(): Hub? {
        sync()
        return when (hubSays) {
            VaultHub.Same, VaultHub.Full -> hubNow()
            // It has no vaults: what is decided here holds here.
            VaultHub.Old -> null
            VaultHub.Refused -> throw NoticeException(Say.HubRefused)
            VaultHub.Unreached -> throw NoticeException(Say.Unreachable)
        }.also { if (note.split) throw NoticeException(Say.VaultChanged) }
    }

    /** A roster counts when the hub has taken it: of two at once it takes the first. */
    private suspend fun publish(record: Envelope, h: Hub?, by: VaultBook = book) {
        val now = clock()
        reader.roster(record, by.newest, now).error?.let { throw NoticeException(Say.VaultBroken) }
        try {
            h?.putRosters(by.newest.vault, listOf(record))
        } catch (e: HubException) {
            throw if (e.status == 409) NoticeException(Say.VaultChanged) else e
        }
        if (by === book) add(rosterFile(note.turn), record)
        if (by.take(record, now) != null) throw NoticeException(Say.VaultBroken)
    }

    private fun next(members: List<VaultMember>, gone: List<VaultGone>, list: VaultList, sweep: VaultSweep, on: VaultBook = book) =
        RosterBody(1, on.newest.body.n + 1, members, on.newest.body.gone + gone, list, sweep, on.newest.vault, on.newest.hash)

    /**
     * Tries the kit: opens an item with nothing but the page and the words, and compares. Only then the vault takes anything.
     * "title": what the item for it is called, if there is none yet.
     */
    suspend fun tryKit(text: String, words: List<String>, title: String): Boolean = doing {
        val opened = kits.open(text, words)
        val kit = opened.kit
        if (opened.vault != book.newest.vault || kitNow()?.copy(tried = null) != kit.member()) throw NoticeException(Say.VaultOldKit)
        var u = ensureOpen()
        val m = member()
        if (book.items.flatMap { book.counting(it) }.none { v -> body(v.ver)?.parts?.any { p -> p.wraps.any { it.to == kit.kid } } == true }) {
            val item = writer.newId()
            val made = VaultSecret(makePassword(PasswordRule(), crypto::random), at = clock())
            val body = VaultItem(1, item, title(item, u, VaultText(title, changed = clock())), listOf(writer.part(book.newest, item, m.kid, SecretKind.Password.word, made.json(SecretKind.Password.word))), emptyList())
            commit(listOf(entry(item, emptyList(), body)), Confirm.Vault(VaultStep.Trial, title))
            noted(note.copy(trial = item))
        }
        val (v, p) = book.items.flatMap { book.counting(it) }.sortedBy { it.item != note.trial }.firstNotNullOf { v -> body(v.ver)?.parts?.find { p -> p.wraps.any { it.to == kit.kid } }?.let { v to it } }
        val byKit = reader.partKey(book.newest.vault, v.item, p, kit.kid) { peer -> crypto.looseAgree(kit.open.half, peer) } ?: throw NoticeException(Say.VaultBroken)
        u = ensureOpen()
        val byPhone = partKey(v.item, p, Confirm.Vault(VaultStep.Show, titleOf(v.ver, u).title))
        if (secret(v.item, p, byKit).secret != secret(v.item, p, byPhone).secret) throw NoticeException(Say.VaultBroken)
        val h = current()
        val b = book.newest.body
        val members = b.members.map { if (it.role == "kit") it.copy(tried = maxOf(clock(), it.tried ?: 0)) else it }
        publish(signer.vaultRecord("vault.roster", json(next(members, emptyList(), b.list.copy(grants = emptyList()), b.sweep.copy(grants = emptyList()))), clock(), Confirm.Vault(VaultStep.Tried)), h)
        _view.update { it.copy(fresh = null) }
        // The change with the trial was signed for the roster before: it is the same for everybody who is in, so it is made anew when the hub wants that.
        look()
        true
    } ?: false

    /** Makes a new kit in place of the one there is, which then opens nothing that is written from now on. */
    suspend fun newKit(): Boolean = doing {
        // The hub first: with what it brings there may be another list key.
        val h = current()
        val u = ensureOpen()
        val m = member()
        val all = book.items.flatMap { book.counting(it) }
        val open = openerOf(all.flatMap { body(it.ver)?.parts.orEmpty() }, all.size)
        val kit = kits.make()
        val list = listOf(writer.newListKey()) + inOrder(u)
        val b = book.newest.body
        val members = b.members.filter { it.role != "kit" } + kit.member()
        val record = signer.vaultRecord("vault.roster", json(next(members, b.members.filter { it.role == "kit" }.map { VaultGone(it.kid, 0) }, VaultList(list.first().id, ringFor(false, list, m.kid, members)), b.sweep.copy(grants = emptyList()))), clock(), Confirm.Vault(VaultStep.NewKit))
        publish(record, h)
        unlockedOn(u, list)
        // The old one is out: the new one is there to be saved after all questions, also when closing is broken off.
        val fresh = page(kit)
        try {
            closeAll(open)
        } finally {
            freshen(fresh)
        }
        true
    } ?: false

    /** The newest first, as a ring is written: the order in which the rosters named them. */
    private fun inOrder(u: Unlocked): List<VaultKey> = book.rosters.map { it.body.list.id }.distinct().reversed().mapNotNull { u.keys[it] }.let { known -> known + u.keys.values.filter { k -> known.none { it.id == k.id } } }

    /** Takes another phone out: it gets nothing that is written from now on. */
    suspend fun takeOut(kid: String, name: String): Boolean = doing {
        val h = current()
        val u = ensureOpen()
        val m = member()
        if (kid == m.kid || book.newest.member(kid)?.role != "phone") throw NoticeException(Say.VaultChanged)
        val sweeps = ring(true, Confirm.Vault(VaultStep.OpenAll))
        val list = listOf(writer.newListKey()) + inOrder(u)
        val (half, public) = writer.newSweepKey()
        val members = book.newest.body.members.filter { it.kid != kid }
        val body = next(
            members, listOf(VaultGone(kid, book.place(kid)?.n ?: 0)), VaultList(list.first().id, ringFor(false, list, m.kid, members)),
            VaultSweep(half.id, public, ringFor(true, listOf(half) + sweeps, m.kid, members)),
        )
        publish(signer.vaultRecord("vault.roster", json(body), clock(), Confirm.Vault(VaultStep.TakeOut, names = listOf(name))), h)
        unlockedOn(u, list)
        look()
        true
    } ?: false

    // --- a second phone --------------------------------------------------------------------------

    /**
     * On the new phone: makes its keys and says for ten minutes that it wants in. The code of that is typed on a phone that is in. Again: the
     * same once more, as the other phone may have let it in already.
     */
    suspend fun askIn(): Boolean = doing {
        if (!book.empty && stage() != VaultView.Stage.Out) throw NoticeException(Say.VaultChanged)
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val now = signer.vaultJwk ?: throw NoticeException(Say.VaultNoSigner)
        val was = note.asked?.takeIf { e -> reader.join(e, clock()).value?.let { it.jwk == now && it.open.key == keys.openX963()?.let(::jwkOf) && it.release == keys.releaseX963()?.let(::jwkOf) } == true }
        val record = was ?: run {
            if (!book.empty) {
                if (used(book)) throw NoticeException(Say.VaultSignerUsed)
                // What it had not sent yet goes first.
                sync()
            }
            // Made before the app asked for that, or this phone could not at the time: another one is made in the settings.
            if (keys.proves && signer.vaultChain == null) throw NoticeException(Say.VaultNoProof)
            val jwk = made()
            try {
                val proof = ownProof()
                if (keys.proves && proof == null) throw NoticeException(Say.VaultNoProof)
                val m = ownMember(jwk)
                val body = Json.encodeToJsonElement(VaultJoin.serializer(), VaultJoin(1, "phone", jwk, m.open, day, m.release, proof)).jsonObject
                // On the disk before it is sent: these keys may be in a vault from then on.
                signer.vaultRecord("vault.join", body, clock(), Confirm.Vault(VaultStep.AskIn)).also { noted(note.copy(asked = it)) }
            } catch (e: Exception) {
                keys.forget()
                throw e
            }
        }
        try {
            h.putJoin(record)
        } catch (e: HubException) {
            throw if (e.status == 404) NoticeException(Say.HubOld) else e
        }
        askedUntil = clock() + JOIN_MS
        true
    } ?: false

    /** The new phone does not want in any more. Its keys go only when the hub says that they are in no vault. */
    suspend fun dropAsk(): Boolean = doing {
        if (note.asked != null) {
            spare()
            keys.forget()
            askedUntil = null
        }
        true
    } ?: false

    /**
     * On the new phone, after the other one has let it in: "code" is that of the roster with which it did, read on that phone. Through it the
     * whole list up to there is the one that the other phone has: nobody can lead this one into another vault, nor into a list of the same vault
     * that somebody who is out went on with. What it had of a vault before goes.
     */
    suspend fun comeIn(code: String): Boolean = doing {
        val typed = parseDeviceCode(code) ?: throw NoticeException(Say.VaultOtherVault)
        val asked = note.asked?.let { reader.join(it, clock()).value } ?: throw NoticeException(Say.VaultChanged)
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val kid = deviceId(asked.jwk)
        val mine = keysOf(asked)
        val into = (h.vaults() ?: throw NoticeException(Say.HubOld)).mapNotNull { v ->
            val all = VaultBook(reader)
            try {
                chain(h, v.vault, all)
            } catch (e: NoticeException) {
                return@mapNotNull null
            }
            all.takeIf { !it.empty && it.newest.member(kid)?.keys == mine }
        }
        if (into.isEmpty()) throw NoticeException(Say.VaultNotLetIn)
        val all = into.find { b -> reader.code(b.rosterRecords[b.rosters.indexOfFirst { it.member(kid) != null }]) == typed } ?: throw NoticeException(Say.VaultOtherVault)
        // That the kit was used before this phone came is no news for it.
        val n = VaultNote(kit = h.vaultRosters(all.newest.vault, all.newest.body.n).kit ?: 0, held = heldOf(all.newest.vault))
        kept {
            // The note last: until then it says that this phone waits, and the same code goes on with it.
            for (f in files.names()) if (f != NOTE) files.delete(f)
            for (e in all.rosterRecords) files.add(ROSTERS, line(e))
            files.write(NOTE, json.encodeToString(VaultNote.serializer(), n))
        }
        begins(n, all)
        cleared()
        sync()
        ensureOpen()
        look()
        true
    } ?: false

    /**
     * Finds the phone whose code the person read on its screen, and checks what its maker says of its keys. The code is made of all it says
     * of itself, so the hub can put nobody in its place. Changes nothing: "guest" says what there is, and the person decides.
     */
    suspend fun findPhone(code: String): Boolean = doing {
        guest = null
        _view.update { it.copy(guest = null) }
        mayWrite()
        val since = locks
        val typed = parseDeviceCode(code) ?: throw NoticeException(Say.VaultNoPhone)
        val h = current() ?: throw NoticeException(Say.HubOld)
        val record = h.vaultJoins().firstOrNull { reader.code(it) == typed } ?: throw NoticeException(Say.VaultNoPhone)
        val join = reader.join(record, clock()).value?.takeIf { it.role == "phone" } ?: throw NoticeException(Say.VaultNoPhone)
        mayCome(join)
        // Brought and wrong is never the person's to decide. That there is none, as on every iPhone, is.
        if (join.proof != null && proofs.wrong(join.proof, join.jwk, join.open.key, join.release!!) != null) throw NoticeException(Say.VaultProofBad)
        guest = join
        _view.update { it.copy(guest = VaultGuest(deviceId(join.jwk), typed, join.proof != null)) }
        overseen()
        notLocked(since)
        true
    } ?: false

    private fun keysOf(join: VaultJoin): List<Jwk> = listOfNotNull(join.jwk, join.open.key, join.day, join.release)

    private fun mayCome(join: VaultJoin) {
        val kid = deviceId(join.jwk)
        if (book.newest.member(kid)?.keys == keysOf(join)) throw NoticeException(Say.VaultPhoneThere)
        if (book.newest.member(kid) != null || book.newest.body.gone.any { it.kid == kid }) throw NoticeException(Say.VaultPhoneIn)
        if (book.newest.body.members.count { it.role == "phone" } >= VaultLimits.PHONES) throw NoticeException(Say.VaultPhonesFull)
    }

    fun dropPhone() {
        guest = null
        _view.update { it.copy(guest = null) }
    }

    /** Lets the phone in that was found, and closes everything for it too. No key is new, and the recovery page stays as it is. */
    suspend fun letPhoneIn(): Boolean = doing {
        mayWrite()
        val join = guest ?: throw NoticeException(Say.VaultNoPhone)
        val h = current() ?: throw NoticeException(Say.HubOld)
        // It arrived the last time, and only the answer got lost.
        if (book.newest.member(deviceId(join.jwk))?.keys == keysOf(join)) {
            dropPhone()
            closeLeft()
            look()
            return@doing true
        }
        mayWrite()
        mayCome(join)
        val u = ensureOpen()
        val m = member()
        val sweeps = ring(true, Confirm.Vault(VaultStep.OpenAll))
        val new = VaultMember(deviceId(join.jwk), "phone", join.jwk, join.open, join.day, join.release, proof = if (join.proof != null) "hardware" else "word")
        val b = book.newest.body
        val body = next(b.members + new, emptyList(), b.list.copy(grants = listOf(writer.ring(false, inOrder(u), m.kid, new))), b.sweep.copy(grants = listOf(writer.ring(true, sweeps, m.kid, new))))
        publish(signer.vaultRecord("vault.roster", json(body), clock(), Confirm.Vault(VaultStep.LetPhone)), h)
        dropPhone()
        closeLeft(sweeps)
        look()
        true
    } ?: false

    // --- two lists of who is in --------------------------------------------------------------------

    /** Who is out in either list, with the last change of theirs that counts. */
    private fun outOf(there: VaultBook, stay: Set<String>): List<VaultGone> {
        val (a, b) = book.newest.body to there.newest.body
        val said = (a.gone + b.gone).groupBy({ it.kid }, { it.last })
        return ((a.members + b.members).filter { it.kid !in stay }.map { it.kid } + said.keys).distinct().map { kid ->
            // The other phones have what the hub has; what only this one has of theirs is brought over by it.
            val has = there.place(kid)?.n ?: 0
            val least = said[kid]?.min()
            VaultGone(kid, if (least != null && (least <= has || kid in there.missing())) least else has)
        }
    }

    private fun splitNow(): VaultSplit {
        val there = other?.second ?: return VaultSplit(if (hubSays == VaultHub.Same) VaultSplit.Can.NotIn else VaultSplit.Can.Unknown)
        val (a, b) = book.newest to there.newest
        fun only(x: VaultRoster, y: VaultRoster, role: String) = x.body.members.filter { it.role == role && y.member(it.kid) == null }.map { it.kid }
        val stay = a.body.members.mapNotNull { m -> m.kid.takeIf { b.member(it) != null } }.toSet()
        val outs = outOf(there, stay)
        val undone = undone(book, there, stay)
        val can = when {
            me !in stay -> VaultSplit.Can.NotIn
            outs.size > VaultLimits.GONE || outs.any { (there.place(it.kid)?.n ?: 0) > it.last } -> VaultSplit.Can.Late
            else -> VaultSplit.Can.Yes
        }
        return VaultSplit(
            can, only(a, b, "phone"), only(b, a, "phone"), lastOf(book.changes.zip(book.changeRecords).filter { !there.has(it.second) }.flatMap { it.first.body.items }, book).count { x -> !x.all.all { it.same } },
            undone.map { it.first.item }.distinct().size,
            (only(a, b, "service") + only(b, a, "service")).isNotEmpty(), a.body.members.none { it.role == "kit" && it.kid in stay },
        )
    }

    /**
     * Joins this phone's list of who is in and the hub's: only those stay who are in both, and both keys are new. Then what was changed only
     * here is brought over; where the other side has changed the same, both stand there and the person chooses.
     */
    suspend fun joinLists(): Boolean = doing {
        val since = locks
        sync()
        if (hubSays != VaultHub.Same) throw NoticeException(Say.Unreachable)
        val there = other?.second?.takeIf { note.split } ?: throw NoticeException(Say.VaultChanged)
        if (splitNow().can != VaultSplit.Can.Yes) throw NoticeException(Say.VaultNotJoined)
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val m = member()
        val (a, b) = book.newest.body to there.newest.body
        val u = ensureOpen()
        val lists = inOrder(u) + if (b.list.id in u.keys) emptyList() else ring(false, Confirm.Vault(VaultStep.Unlock), there)
        val sweeps = ring(true, Confirm.Vault(VaultStep.OpenAll)) + if (b.sweep.id == a.sweep.id) emptyList() else ring(true, Confirm.Vault(VaultStep.OpenAll), there)
        val list = (listOf(writer.newListKey()) + lists).distinctBy { it.id }
        val (half, public) = writer.newSweepKey()
        val sweep = (listOf(half) + sweeps).distinctBy { it.id }
        val members = a.members.mapNotNull { x -> there.newest.member(x.kid)?.let { y -> x.copy(tried = listOfNotNull(x.tried, y.tried).maxOrNull()) } }
        val body = RosterBody(
            1, maxOf(a.n, b.n) + 1, members, outOf(there, members.map { it.kid }.toSet()), VaultList(list.first().id, ringFor(false, list, m.kid, members)),
            VaultSweep(half.id, public, ringFor(true, sweep, m.kid, members)), book.newest.vault, prev = there.newest.hash, also = book.newest.hash,
        )
        val record = signer.vaultRecord("vault.roster", json(body), clock(), Confirm.Vault(VaultStep.JoinLists))
        // It has to count for those who have this phone's list, too.
        if (reader.roster(record, book.newest, clock()).error != null) throw NoticeException(Say.VaultBroken)
        still(u)
        publish(record, h, there)
        // From here on as on every other phone that finds the two joined.
        other = null
        sync()
        if (note.split || book.newest.hash != hashOf(record)) throw NoticeException(Say.VaultChanged)
        unlockedWith(list, since)
        anew(sweep)
        closeLeft(sweep)
        look()
        true
    } ?: false

    /** These phones are out but were not lost: nothing has to be changed because of them. */
    suspend fun notLost(): Boolean = doing {
        noted(note.copy(fine = book.newest.body.gone.map { it.kid }))
        true
    } ?: false

    /** The person has read that somebody used the kit. */
    suspend fun kitUseSeen(): Boolean = doing {
        noted(note.copy(kit = note.kitNew ?: note.kit, kitNew = null))
        true
    } ?: false

    // --- recovery ------------------------------------------------------------------------------

    /** Reads a vault with nothing but the page and the words. Changes nothing: "found" says what there is, and the person decides. */
    suspend fun openKit(text: String, words: List<String>): Boolean = doing {
        val since = locks
        val opened = kits.open(text, words)
        if (!book.empty && stage() != VaultView.Stage.Out && book.newest.vault != opened.vault) throw NoticeException(Say.VaultOldKit)
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val now = clock()
        // On a phone whose keys ended: what it had not sent yet goes first.
        if (!book.empty) sync()
        val read = try {
            h.readWithKit(opened.vault) { typ, aud, body -> opened.kit.envelope(crypto, typ, aud, body, now) }
            true
        } catch (e: HubException) {
            // This phone is in already, and goes on with what was broken off; else the kit counts no more.
            if (e.status == 404 && h.vaults() == null) throw NoticeException(Say.HubOld)
            if (h.vaults().orEmpty().none { it.vault == opened.vault }) throw if (e.status in listOf(400, 403, 404)) NoticeException(Say.VaultOldKit) else e
            false
        }
        val all = VaultBook(reader)
        chain(h, opened.vault, all)
        if (all.empty || all.newest.vault != opened.vault) throw NoticeException(Say.VaultBroken)
        allChanges(h, opened.vault, all)
        // The kit says what there was on its day: a hub that shows less holds something back, or went back to an older copy.
        if (all.rosters.none { it.hash == opened.hash } || opened.seen.any { s -> all.changes.none { it.hash == s.hash } }) throw NoticeException(Say.VaultOldHistory)
        val inside = here(all)
        if (!inside && all.newest.member(opened.kit.kid)?.role != "kit") throw NoticeException(Say.VaultOldKit)
        val counts = all.items.flatMap { all.counting(it) }
        val texts = all.items.flatMap { all.open(it) }.mapNotNull { v -> h.vaultBody(opened.vault, v.ver)?.takeIf { reader.hash(it) == v.ver }?.let { v.ver to it } }.toMap()
        if (counts.any { it.ver !in texts }) all.broken = true
        this.opened = OpenedVault(opened, all, texts, read)
        val last = all.changes.maxByOrNull { it.at }
        _view.update { v -> v.copy(found = FoundVault(opened.vault, opened.at, counts.map { it.item }.distinct().size, last?.at, last?.by, phones(all), inside, if (!book.empty && book.newest.vault == opened.vault && !inside) unsent() else 0)) }
        overseen()
        notLocked(since)
        true
    } ?: false

    /** Reads the rosters that follow those in "all". */
    private suspend fun chain(h: Hub, vault: String, all: VaultBook) {
        while (true) {
            val r = h.vaultRosters(vault, if (all.empty) 0 else all.newest.body.n)
            if (r.rosters.isEmpty()) break
            for (e in r.rosters) if (all.take(e, clock()) != null) throw NoticeException(Say.VaultBroken)
        }
    }

    private suspend fun allChanges(h: Hub, vault: String, all: VaultBook) {
        var after = 0L
        while (true) {
            val (page, _) = h.vaultChanges(vault, after)
            if (page.isEmpty()) break
            for ((_, e) in page) if (all.change(e, clock()).let { it != null && it != VaultProblem.LATE }) all.broken = true
            after = page.last().first
        }
    }

    /** Changes that are nowhere but on this phone, as far as it knows. */
    private fun unsent(): Int = (other?.second?.let { there -> book.changeRecords.count { !there.has(it) } } ?: note.waits.size) + asides.indices.sumOf { leftIn(it).size }

    fun dropKit() {
        opened = null
        _view.update { it.copy(found = null) }
    }

    /**
     * Lets this phone into the vault that the kit opened, takes "gone" out, and makes a new kit. The kit's key signs that; then all is closed
     * for this phone, which asks once. Broken off after the first half, the same page and words go on with it.
     */
    suspend fun recover(gone: Set<String>): Boolean = doing {
        val o = opened ?: throw NoticeException(Say.VaultNoKit)
        val h = hubNow() ?: throw NoticeException(Say.Unreachable)
        val jwk = signer.vaultJwk ?: throw NoticeException(Say.VaultNoSigner)
        val kit = o.kit.kit
        val agree = { peer: ByteArray -> crypto.looseAgree(kit.open.half, peer) }
        // Sent once already: it may have arrived, and only the answer was lost.
        if (o.fresh != null && !here(o.book)) chain(h, o.kit.vault, o.book)
        if (!here(o.book)) {
            // An id that was in never comes back.
            if (used(o.book)) throw NoticeException(Say.VaultSignerUsed)
            if (o.book.newest.member(kit.kid)?.role != "kit") throw NoticeException(Say.VaultOldKit)
            val was = o.book.rosters.last { reader.boxOf(it, false, kit.kid) != null }
            val rings = reader.ring(was, false, kit.kid, agree) ?: throw NoticeException(Say.VaultBroken)
            // The same keys each time, whichever of the rosters arrives in the end: else nobody could open the vault any more.
            if (note.sent != o.kit.vault || keys.openX963() == null || keys.releaseX963() == null) {
                made()
                // On the disk before it is sent.
                noted(note.copy(sent = o.kit.vault))
            }
            val fresh = o.fresh ?: kits.make()
            val list = listOf(writer.newListKey()) + rings
            val (half, public) = writer.newSweepKey()
            val stay = o.book.newest.body.members.filter { it.kid != kit.kid && it.kid !in gone }
            val out = o.book.newest.body.members.filter { it.kid in gone && it.role == "phone" }.map { VaultGone(it.kid, o.book.place(it.kid)?.n ?: 0) } + VaultGone(kit.kid, 0)
            val members = stay + ownMember(jwk) + fresh.member()
            val body = next(members, out, VaultList(list.first().id, ringFor(false, list, kit.kid, members)), VaultSweep(half.id, public, ringFor(true, listOf(half), kit.kid, members)), o.book)
            o.fresh = fresh
            publish(kit.record(crypto, "vault.roster", json(body), clock()), h, o.book)
        }
        // Gone on with what was broken off, this phone has its own copy, and maybe something in it that waits.
        if (book.empty || book.newest.vault != o.kit.vault || !here(book)) {
            val n = VaultNote(kitMine = true, recovering = true, broken = o.book.broken, held = heldOf(o.kit.vault))
            kept {
                files.clear()
                for ((ver, text) in o.texts) files.write(BODY + ver, text)
                files.write(NOTE, json.encodeToString(VaultNote.serializer(), n))
                for (e in o.book.rosterRecords) files.add(ROSTERS, line(e))
                for (e in o.book.changeRecords) files.add(CHANGES, line(e))
            }
            begins(n, o.book)
        } else if (o.read) noted(note.copy(kitMine = true))
        if (note.sent != null) noted(note.copy(sent = null))
        hubSays = VaultHub.Same
        cleared()
        val fresh = o.fresh?.takeIf { f -> book.newest.member(f.kid) != null }?.let { page(it) }
        try {
            ensureOpen()
            closeAll { item, p -> reader.partKey(book.newest.vault, item, p, kit.kid, agree) }
            if (note.recovering) noted(note.copy(recovering = false))
        } finally {
            // Also when this was broken off: the page that opened the vault opens it no more for anybody else.
            fresh?.let { freshen(it) }
        }
        look()
        true
    } ?: false

    // --- with the hub --------------------------------------------------------------------------

    /** Brings the hub what it does not have, and takes from it what is new and right. Asks nobody, and tells no error but in "hub". */
    private suspend fun sync() {
        if (book.empty) return
        val h = hubNow()
        hubSays = if (h == null) VaultHub.Unreached else try {
            follow(h)
        } catch (e: CancellationException) {
            throw e
        } catch (e: HubException) {
            when (e.status) {
                507 -> VaultHub.Full
                // 410 says that a phone removed the vault. No app does that yet, and the hub's word alone ends nothing here.
                403, 404, 410 -> VaultHub.Refused
                else -> VaultHub.Unreached
            }
        } catch (e: Exception) {
            VaultHub.Unreached
        }
    }

    private suspend fun follow(h: Hub): VaultHub {
        val vault = book.newest.vault
        val all = h.vaults() ?: return VaultHub.Old
        val there = all.find { it.vault == vault }
        // Without the ones that wait: those go on their own, as new.
        val waiting = note.waits.map { hashOf(it) }.toSet()
        if (there == null || there.roster < book.newest.body.n) {
            // It lost the vault, or went back to an older copy, or never had it. It takes only what follows what it has.
            try {
                for ((n, some) in book.rosterRecords.chunked(100).withIndex()) h.putRosters(if (there == null && n == 0) null else vault, some)
            } catch (e: HubException) {
                if (e.status != 409 || e.why != VaultProblem.ORDER) throw e
                // Another list, and this phone is not in it: the hub shows it nothing of that.
                if (there != null) compare(h, there) else {
                    other = null
                    noted(note.copy(split = true))
                }
                if (note.split) return VaultHub.Same
            }
        }
        // Also when this phone's keys ended: what it had signed before that counts, and is not to be lost with them.
        // Before the changes: only this shows that the hub has another list under the same number, and then it takes none of them.
        val wrong = rosters(h, vault, there)
        // What stands in the other list goes nowhere before the two are joined.
        if (note.split) return VaultHub.Same
        if ( (there == null || there.seq < note.seq)) {
            for (c in book.changes.zip(book.changeRecords).filter { it.first.hash !in waiting }) try {
                h.putChange(vault, c.second, c.first.body.items.mapNotNull { i -> i.ver?.let { v -> files.read(BODY + v)?.let { v to it } } }.toMap(), again = true)
            } catch (e: HubException) {
                // This one it does not take any more; the others it may.
                if (e.status != 409) throw e
            }
            noted(note.copy(seq = 0))
        }
        changes(h, vault, wrong)
        tidy()
        val full = send(h, vault)
        bodies(h, vault)
        return if (full) VaultHub.Full else VaultHub.Same
    }

    /** True: one of them was not right. */
    private suspend fun rosters(h: Hub, vault: String, news: VaultNews?): Boolean {
        val outs = book.newest.body.gone.size
        var split = false
        var wrong = false
        while (true) {
            // With the newest that is here: under its number the hub has to have the same one.
            val r = h.vaultRosters(vault, book.newest.body.n - 1)
            if (r.kit != null && r.kit > note.kit) noted(if (note.kitMine) note.copy(kit = r.kit, kitMine = false) else note.copy(kitNew = r.kit))
            val before = book.newest.body.list.id
            for (e in r.rosters) if (!split && !book.has(e)) when (if (reader.joins(e)) VaultProblem.ORDER else book.take(e, clock())) {
                null -> add(rosterFile(note.turn), e)
                // There are two after the same, or it is on top of two, one of which may be this. It need not say ORDER: whoever signed the other
                // one may be out here. Read from its beginning it is right or not.
                else -> split = true
            }
            if (split) wrong = compare(h, news ?: throw NoticeException(Say.VaultChanged)) || wrong
            // Its titles are closed with a key that this phone has not opened yet.
            if (book.newest.body.list.id != before) cleared()
            if (split || r.rosters.isEmpty() || r.last <= book.newest.body.n || wrong) break
        }
        // Somebody was taken out: what they signed after that does not count, also when the hub brought it before it told of it.
        if (book.newest.body.gone.size > outs) read(book.rosterRecords, book.changeRecords).let { b ->
            if (b.changes.size < book.changes.size) {
                b.broken = b.broken || book.broken
                book = b
            }
        }
        if (!split) {
            other = null
            noted(note.copy(split = false))
        }
        stale = note.waits.any { w -> changeRoster(w) != book.newest.hash }
        return wrong
    }

    /**
     * The hub's list is not simply this phone's and more. Either this phone's is in it all the same, or somebody joined the two: then the hub's
     * counts, and what was changed only here is kept beside it until it is brought over. Else it is another one. True: something was not right.
     */
    private suspend fun compare(h: Hub, news: VaultNews): Boolean {
        val vault = book.newest.vault
        if (other?.first != news) {
            other = null
            val there = VaultBook(reader)
            try {
                chain(h, vault, there)
            } catch (e: NoticeException) {
                return true
            }
            if (there.empty || there.newest.vault != vault) return true
            if (there.has(book.rosterRecords.last())) {
                for (e in there.rosterRecords) if (!book.has(e) && book.take(e, clock()) == null) add(rosterFile(note.turn), e)
                noted(note.copy(split = false))
                return false
            }
            // Joined by somebody who may do that in this phone's list too.
            if (there.rosters.zip(there.rosterRecords).any { (r, e) -> r.body.also != null && reader.roster(e, book.newest, clock()).error == null }) {
                cross(there)
                return false
            }
            allChanges(h, vault, there)
            other = news to there
        }
        noted(note.copy(split = true))
        return false
    }

    /** On with the hub's list. This phone's stays in its own files; which ones count is in the note, so that a crash leaves one or the other. */
    private fun cross(there: VaultBook) {
        val turn = (note.aside.map { it.turn } + note.turn).max() + 1
        files.delete(rosterFile(turn))
        files.delete(changeFile(turn))
        for (e in there.rosterRecords) add(rosterFile(turn), e)
        val was = book
        noted(note.copy(turn = turn, aside = note.aside + VaultAside(note.turn, note.waits), waits = emptyList(), seq = 0, split = false, broken = false))
        asides = asides + was
        book = there
        other = null
        stale = false
        cleared()
    }

    private fun changeRoster(w: Envelope): String? = hashOf(w).let { h -> book.changes.find { it.hash == h }?.body?.roster }

    private suspend fun changes(h: Hub, vault: String, before: Boolean) {
        // What is missing is asked for again, from the first on.
        var after = if (book.broken || book.missing().isNotEmpty()) 0 else note.seq
        var wrong = before
        while (true) {
            val (page, last) = h.vaultChanges(vault, after)
            for ((_, e) in page) {
                if (book.has(e)) continue
                when (book.change(e, clock())) {
                    null -> add(changeFile(note.turn), e)
                    // Signed by a phone that is out, after what counts of it.
                    VaultProblem.LATE -> {}
                    else -> wrong = true
                }
            }
            if (page.isEmpty()) break
            after = page.last().first
            if (after >= last) break
        }
        book.broken = wrong
        noted(note.copy(seq = after, broken = wrong))
    }

    /** Sends what waits, in its order. True: the hub is full. */
    private suspend fun send(h: Hub, vault: String): Boolean {
        for (w in note.waits.toList()) {
            if (stale) return false
            val c = book.changes.find { it.hash == hashOf(w) } ?: return false
            try {
                h.putChange(vault, w, c.body.items.mapNotNull { i -> i.ver?.let { it to files.read(BODY + it)!! } }.toMap())
            } catch (e: HubException) {
                if (e.status == 409 && e.why == VaultProblem.ROSTER) stale = true
                if (e.status == 507) return true
                if (e.status in listOf(400, 409)) return false
                throw e
            }
            add(changeFile(note.turn), w)
            noted(note.copy(waits = note.waits - w))
        }
        return false
    }

    /** Fetches what counts and is not here, and deletes what does not count any more. */
    private suspend fun bodies(h: Hub, vault: String) {
        val open = book.items.flatMap { book.open(it) }
        for (v in open) if (files.read(BODY + v.ver) == null) {
            val text = h.vaultBody(vault, v.ver)
            if (text == null || rosterOf(v)?.let { reader.item(text, v.ver, v.item, it).value } == null) book.broken = true else kept { files.write(BODY + v.ver, text) }
        }
        noted(note.copy(broken = book.broken))
        val waits = note.waits.map { hashOf(it) }.toSet()
        val needed = (open + asides.flatMap { b -> b.items.flatMap { b.open(it) } }).map { it.ver }.toSet() + book.changes.filter { it.hash in waits }.flatMap { c -> c.body.items.mapNotNull { it.ver } }
        for (n in files.names()) if (n.startsWith(BODY) && n.removePrefix(BODY) !in needed) files.delete(n)
        bodies.keys.retainAll(needed)
        sizes.keys.retainAll(needed)
    }

    private companion object {
        const val ROSTERS = "rosters"
        const val CHANGES = "changes"
        const val NOTE = "note"
        const val BODY = "b-"
        const val USED = "used"

        /** Kept, and shown of these: some of them may be deleted meanwhile. */
        const val MOST_USED = 5
        const val SHOWN_USED = 3
        const val AT_ONCE = 100

        /** The hub takes no more (docs/cloud/vault.md). */
        const val MOST_ITEMS = 1_000

        /** The service itself lets chats have five open. */
        const val MOST_ASKS = 20
        const val MOST_BROWSER = 8
        const val STRANGE_MS = 60_000L

        /** Of answers that were held back: the service says each for up to 12 hours. */
        const val MOST_HELD = 200
        const val HELD_MS = 30 * 24 * 3_600_000L

        /** So long the hub keeps what a new phone says of itself. */
        const val JOIN_MS = 10 * 60_000L
    }
}
